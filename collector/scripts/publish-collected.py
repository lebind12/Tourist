import json
import os
import stat
import sys
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

import httpx

from tourist_collector.config import PROJECT, Settings
from tourist_collector.http import PublicApi, PublicApiError
from tourist_collector.load.cache import publish_cache
from tourist_collector.load.db import DbSettings
from tourist_collector.normalize.attractions import normalize_attractions, read_jsonl
from tourist_collector.normalize.festivals import normalize_festivals
from tourist_collector.normalize.stations import load_coordinates, normalize_stations
from tourist_collector.normalize.timetables import dated_timetables
from tourist_collector.quota import QuotaPaused, seoul_today
from tourist_collector.shapes.bus import build_shapes
from tourist_collector.sources.osm import OSM_FILENAME
from tourist_collector.sources.osrm import OsrmClient
from tourist_collector.sources.tago_bus import BUS_TIMES, bus_stations
from tourist_collector.sources.tago_rail import DEFAULT_ROUTES, RAIL_TIMES, load_routes, rail_stations, resolve_routes
from tourist_collector.sources.tourapi import collect_pages, page_job


def database_environment(config: Path) -> None:
    if not config.is_file() or stat.S_IMODE(config.stat().st_mode) != 0o600:
        raise ValueError("The production environment file must have permissions 600")
    values = dict(line.partition("=")[::2] for line in config.read_text().splitlines())
    database_variables = ("TOURIST_PG_HOST", "TOURIST_PG_PORT", "TOURIST_PG_DATABASE",
                          "TOURIST_DB_ROLE_SUFFIX", "MEMBER_APP_PASSWORD", "LODGING_APP_PASSWORD",
                          "TRANSPORT_APP_PASSWORD", "PGSSLMODE", "PGSSLROOTCERT")
    if not all(values.get(key) for key in database_variables):
        raise ValueError("The production database configuration is incomplete")
    if values["PGSSLMODE"] != "verify-full" or not Path(values["PGSSLROOTCERT"]).is_file():
        raise ValueError("The production connection requires verify-full and a Supabase CA")
    if not values["TOURIST_PG_HOST"].endswith(".pooler.supabase.com") or values["TOURIST_PG_PORT"] != "5432":
        raise ValueError("The production connection must use the Supabase session pooler")
    os.environ.update((key, values[key]) for key in database_variables)


def collect_observed_services(data: Path, day: date) -> None:
    routes = load_routes()
    service_dates = (day, day + timedelta(days=1))
    with PublicApi(Settings.load(data)) as api:
        for kind, operation, read_stations, first, last in (
            ("rail", RAIL_TIMES, rail_stations, "depPlaceId", "arrPlaceId"),
            ("bus", BUS_TIMES, bus_stations, "depTerminalId", "arrTerminalId"),
        ):
            pairs, missing = resolve_routes(routes, kind, read_stations(data / "raw" / f"tago_{kind}"))
            if missing:
                print(f"TAGO {kind} unresolved stations: {', '.join(missing)}", flush=True)
            for origin, destination in pairs:
                jobs = [page_job(operation, **{first: origin, last: destination},
                                 depPlandTime=when.strftime("%Y%m%d")) for when in service_dates]
                try:
                    collect_pages(api, f"tago_{kind}", f"publish {kind} {origin}>{destination} {day}", jobs,
                                  record_request=True)
                except QuotaPaused as error:
                    print(f"TAGO {kind}: {error}", flush=True)
                    return
                except PublicApiError as error:
                    print(f"TAGO {kind} {origin}>{destination}: {error}", flush=True)


COORDINATE_OVERRIDES = PROJECT / "config/route-station-coordinates.csv"


def stage_shapes(data: Path, snapshot: Path, day: date) -> None:
    stations = snapshot / "stations.jsonl"
    osm = data / "raw/osm" / OSM_FILENAME
    if not stations.is_file() or not osm.is_file():
        return
    station_ids = {(row["kind"], row["source_id"]) for row in read_jsonl(stations)}
    receipts = dated_timetables(data / "raw", station_ids, day, Counter())
    directions = {(row["kind"], row["from_station"], row["to_station"]) for row in receipts}
    output = data / "state/publish-route-shapes.geojson"
    with httpx.Client(timeout=10) as client:
        stats = build_shapes(stations, DEFAULT_ROUTES, output, osm,
                             OsrmClient(client, cache_dir=data / "raw/osrm"), observed=directions, reuse=True)
    copyfile(output, snapshot / "route_shapes.geojson")
    print("Scheduled route shapes", json.dumps(stats, ensure_ascii=False), flush=True)


def main(data: Path, config: Path) -> None:
    database_environment(config)
    database = DbSettings.load()
    raw = data / "raw"
    day = seoul_today()
    with TemporaryDirectory(prefix="publish-", dir=data / "state") as directory:
        snapshot = Path(directory)
        if (raw / "tourapi/areaBasedList2").is_dir():
            normalize_attractions(raw / "tourapi", snapshot)
            normalize_festivals(raw / "tourapi", snapshot)
        coordinates = data / "inputs/stations.csv"
        if coordinates.is_file() and (snapshot / "attractions.jsonl").is_file():
            normalize_stations(raw, [coordinates], snapshot / "attractions.jsonl", snapshot, overrides=COORDINATE_OVERRIDES)
        for name in ("lodgings.jsonl", "lodging_details.jsonl", "route_shapes.geojson", "crowd_forecast.jsonl"):
            source = data / "normalized" / name
            if source.is_file():
                copyfile(source, snapshot / name)
        collect_observed_services(data, day)
        stage_shapes(data, snapshot, day)
        corrected = frozenset(load_coordinates([COORDINATE_OVERRIDES]))
        print("Production cache publication", json.dumps(publish_cache(database, snapshot, raw, day, corrected)),
              flush=True)


if __name__ == "__main__":
    main(*(Path(argument) for argument in sys.argv[1:]))
