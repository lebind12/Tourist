from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

from ..sources.tago_bus import BUS_TIMES
from ..sources.tago_rail import RAIL_TIMES
from ..sources.tourapi import response_items, response_records
from .attractions import read_jsonl, text, write_jsonl

FIELDS = {
    "rail": (RAIL_TIMES, "depPlaceId", "arrPlaceId", "depplandtime", "arrplandtime",
             "trainno", "traingradename", "adultcharge"),
    "bus": (BUS_TIMES, "depTerminalId", "arrTerminalId", "depPlandTime", "arrPlandTime",
            "routeId", "gradeNm", "charge"),
}


def _timestamp(raw) -> datetime:
    value = str(raw)
    if len(value) == 12:
        return datetime.strptime(value, "%Y%m%d%H%M")
    if len(value) == 14:
        return datetime.strptime(value, "%Y%m%d%H%M%S")
    raise ValueError("Invalid TAGO timestamp length")


TIMETABLE_COLUMNS = (
    "kind", "train_or_bus_type", "number", "from_station", "to_station",
    "depart_time", "arrive_time", "base_fare",
)


def dated_timetables(raw: Path, available, start: date, stats: Counter):
    for kind, fields in FIELDS.items():
        operation, dep_id, arr_id, dep_time, arr_time, number, vehicle, fare = fields
        for params, payload in response_records(raw / f"tago_{kind}", operation):
            records = response_items(payload)
            try:
                service_day = date.fromisoformat(str(params["depPlandTime"]))
                source_id, destination_id = str(params[dep_id]), str(params[arr_id])
            except (KeyError, ValueError):
                stats["request_metadata"] += len(records)
                continue
            if not start <= service_day < start + timedelta(days=7):
                continue
            if (kind, source_id) not in available or (kind, destination_id) not in available:
                stats["missing_station"] += len(records)
                continue
            for record in records:
                try:
                    depart, arrive = _timestamp(record[dep_time]), _timestamp(record[arr_time])
                    code, vehicle_type = text(record[number]), text(record[vehicle])
                    base_fare = int(record[fare])
                    if (not code or not vehicle_type or base_fare < 0 or depart.date() != service_day
                            or not depart < arrive <= depart + timedelta(days=1)):
                        raise ValueError("Invalid timetable row")
                except (KeyError, TypeError, ValueError):
                    stats["invalid"] += 1
                    continue
                key = (kind, vehicle_type, code, source_id, destination_id,
                       depart.time().isoformat(), arrive.time().isoformat(), base_fare)
                yield {**dict(zip(TIMETABLE_COLUMNS, key, strict=True)), "service_date": service_day}


def normalize_timetables(raw: Path, stations: Path, output: Path, start: date) -> dict[str, int]:
    available = {(row["kind"], row["source_id"]) for row in read_jsonl(stations)}
    stats = Counter(written=0)
    patterns = defaultdict(set)
    for row in dated_timetables(raw, available, start, stats):
        day = row.pop("service_date")
        patterns[tuple(row[column] for column in TIMETABLE_COLUMNS)].add(day.isoweekday())
    rows = ({**dict(zip(TIMETABLE_COLUMNS, key, strict=True)), "operating_days": sorted(patterns[key])}
            for key in sorted(patterns))
    write_jsonl(output / "timetables.jsonl", rows)
    stats["written"] = len(patterns)
    return dict(stats)
