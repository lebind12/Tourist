from collections.abc import Iterator
from datetime import date
from pathlib import Path

from ..http import PublicApi
from .tago_rail import resolve_routes, timetable_jobs
from .tourapi import collect_pages, operation_rows, page_job

BUS_TERMINALS = "GetExpBusTrminlList"
BUS_TIMES = "GetStrtpntAlocFndExpbusInfo"


def bus_stations(raw: Path) -> Iterator[dict]:
    for item in operation_rows(raw, BUS_TERMINALS):
        yield {"source": "tago_bus", "kind": "bus", "source_id": str(item["terminalId"]),
               "name": str(item["terminalNm"]), "city_code": None}


def collect_bus(api: PublicApi, start: date, routes: dict, *, refresh: bool = False) -> list[str]:
    command = f"collect tago-bus {start.isoformat()}"
    if api.ledger.checkpoint("tago", command) is None:
        collect_pages(api, "tago_bus", "collect tago-bus terminals",
                      [page_job(BUS_TERMINALS)], refresh=refresh)
    raw = api.settings.data_dir / "raw/tago_bus"
    pairs, missing = resolve_routes(routes, "bus", bus_stations(raw))
    jobs = timetable_jobs(BUS_TIMES, start, pairs, ("depTerminalId", "arrTerminalId"))
    collect_pages(api, "tago_bus", command, jobs, record_request=True, refresh=refresh)
    return missing
