from collections import defaultdict
from collections.abc import Iterable, Iterator
from datetime import date, timedelta
from pathlib import Path

import yaml

from ..config import PROJECT
from ..http import PublicApi
from .tourapi import collect_pages, page_job, response_items, response_records

DEFAULT_ROUTES = PROJECT / "config/routes.yaml"
RAIL_CITIES = "GetCtyCodeList"
RAIL_STATIONS = "GetCtyAcctoTrainSttnList"
RAIL_TIMES = "GetStrtpntAlocFndTrainInfo"


def load_routes(path: Path = DEFAULT_ROUTES) -> dict:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not all(isinstance(data.get(kind), dict) for kind in ("rail", "bus")):
        raise ValueError("Routes YAML requires rail and bus mappings")
    for kind in ("rail", "bus"):
        for origin, destinations in data[kind].items():
            if not isinstance(origin, str) or not isinstance(destinations, list) or not all(
                isinstance(destination, str) for destination in destinations
            ):
                raise ValueError(f"Expected {kind} route origins and destination names")
    return data


def resolve_routes(routes: dict, kind: str, stations: Iterable[dict]) -> tuple[list[tuple[str, str]], list[str]]:
    aliases = routes.get("aliases", {}).get(kind, {})
    station_ids = routes.get("station_ids", {}).get(kind, {})
    names = defaultdict(set)
    ids = set()
    for station in stations:
        if not station["name"].startswith("제주"):
            names[station["name"].replace(" ", "").casefold()].add(station["source_id"])
            ids.add(station["source_id"])

    def resolve(name):
        if name in station_ids:
            source_id = station_ids[name]
            if source_id in ids:
                return source_id
            missing.add(name)
            return None
        for spelling in (name, *aliases.get(name, ())):
            if spelling in ids:
                return spelling
            candidates = names[spelling.replace(" ", "").casefold()]
            if len(candidates) == 1:
                return next(iter(candidates))
        missing.add(name)
        return None

    missing = set()
    pairs = set()
    for origin, destinations in routes[kind].items():
        start = resolve(origin)
        for destination in destinations:
            end = resolve(destination)
            if start and end and start != end:
                pairs.update(((start, end), (end, start)))
    return sorted(pairs), sorted(missing)


def rail_stations(raw: Path) -> Iterator[dict]:
    for params, page in response_records(raw, RAIL_STATIONS):
        for item in response_items(page):
            yield {"source": "tago_rail", "kind": "rail", "source_id": str(item["nodeid"]),
                   "name": str(item["nodename"]), "city_code": params.get("cityCode")}


def timetable_jobs(operation: str, start: date, pairs: list[tuple[str, str]],
                   endpoints: tuple[str, str]) -> list[dict]:
    return [
        page_job(operation, **{endpoints[0]: origin, endpoints[1]: destination,
                              "depPlandTime": (start + timedelta(days=offset)).strftime("%Y%m%d")})
        for origin, destination in pairs for offset in range(7)
    ]


def collect_rail(api: PublicApi, start: date, routes: dict, *, refresh: bool = False) -> list[str]:
    command = f"collect tago-rail {start.isoformat()}"

    def expand(job: dict, payload: dict) -> Iterator[dict]:
        if job["operation"] == RAIL_CITIES:
            for city in response_items(payload):
                if not str(city["cityname"]).startswith("제주"):
                    yield page_job(RAIL_STATIONS, cityCode=str(city["citycode"]))

    if api.ledger.checkpoint("tago", command) is None:
        collect_pages(api, "tago_rail", "collect tago-rail stations",
                      [{"operation": RAIL_CITIES, "params": {}}],
                      record_request=True, refresh=refresh, expand=expand)
    raw = api.settings.data_dir / "raw/tago_rail"
    pairs, missing = resolve_routes(routes, "rail", rail_stations(raw))
    jobs = timetable_jobs(RAIL_TIMES, start, pairs, ("depPlaceId", "arrPlaceId"))
    collect_pages(api, "tago_rail", command, jobs, record_request=True, refresh=refresh)
    return missing
