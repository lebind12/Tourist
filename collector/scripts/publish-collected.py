import json
import os
import stat
import sys
from datetime import timedelta
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

from tourist_collector.config import Settings
from tourist_collector.http import PublicApi, PublicApiError
from tourist_collector.load.cache import publish_cache
from tourist_collector.load.db import DbSettings
from tourist_collector.normalize.attractions import normalize_attractions
from tourist_collector.normalize.festivals import normalize_festivals
from tourist_collector.normalize.stations import normalize_stations
from tourist_collector.quota import QuotaPaused, seoul_today
from tourist_collector.sources.tago_bus import BUS_TIMES
from tourist_collector.sources.tago_rail import RAIL_TIMES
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


def collect_observed_services(database, data: Path, day) -> None:
    with database.connect("transport") as conn:
        pairs = conn.execute("""
            SELECT shape.kind, departure.source_id, arrival.source_id
            FROM transport.route_shape shape JOIN transport.station departure ON departure.id=shape.from_station_id
            JOIN transport.station arrival ON arrival.id=shape.to_station_id
            WHERE NOT shape.approximate AND NOT shape.suspicious
              AND departure.source IN ('tago_rail','tago_bus') AND arrival.source IN ('tago_rail','tago_bus')
            ORDER BY 1,2,3
        """).fetchall()
    service_date = (day, day + timedelta(days=1))
    with PublicApi(Settings.load(data)) as api:
        for kind, operation, first, last in (
            ("rail", RAIL_TIMES, "depPlaceId", "arrPlaceId"),
            ("bus", BUS_TIMES, "depTerminalId", "arrTerminalId"),
        ):
            jobs = [page_job(operation, **{first: origin, last: destination},
                             depPlandTime=when.strftime("%Y%m%d"))
                    for mode, origin, destination in pairs if mode == kind for when in service_date]
            try:
                collect_pages(api, f"tago_{kind}", f"publish tago-{kind} {day}", jobs, record_request=True)
            except (QuotaPaused, PublicApiError) as error:
                print(f"TAGO {kind}: {error}", flush=True)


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
            normalize_stations(raw, [coordinates], snapshot / "attractions.jsonl", snapshot)
        for name in ("lodgings.jsonl", "lodging_details.jsonl", "route_shapes.geojson", "crowd_forecast.jsonl"):
            source = data / "normalized" / name
            if source.is_file():
                copyfile(source, snapshot / name)
        collect_observed_services(database, data, day)
        print("Production cache publication", json.dumps(publish_cache(database, snapshot, raw, day)), flush=True)


if __name__ == "__main__":
    main(*(Path(argument) for argument in sys.argv[1:]))
