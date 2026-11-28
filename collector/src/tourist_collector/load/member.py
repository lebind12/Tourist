from collections import Counter
from datetime import date
from pathlib import Path

from ..normalize.attractions import read_jsonl
from .db import SOURCE_KEY, fields, upsert

ATTRACTION_FIELDS = """
    source source_id content_type name area_code sigungu_code address lat lng image_url overview cat1 cat2 cat3
"""
FESTIVAL_FIELDS = """
    source source_id name area_code sigungu_code address lat lng image_url overview start_date end_date
"""


def attraction_ids(conn) -> dict[tuple[str, str], int]:
    return {(source, source_id): row_id for source, source_id, row_id in conn.execute(
        "SELECT source, source_id, id FROM member.attraction"
    )}


def load_festivals(conn, rows, ids, *, active_on: date | None = None) -> int:
    count = 0
    for row in rows:
        if active_on is not None and not (
            date.fromisoformat(row["start_date"]) <= active_on <= date.fromisoformat(row["end_date"])
        ):
            continue
        parent = row.get("attraction_source_id")
        data = fields(row, FESTIVAL_FIELDS)
        data["attraction_id"] = ids[(row.get("attraction_source", row["source"]), parent)] if parent else None
        upsert(conn, "member.festival", data, SOURCE_KEY)
        count += 1
    return count


def load_crowd(conn, rows, ids) -> int:
    count = 0
    for row in rows:
        row_id = ids[(row.get("attraction_source", row.get("source", "tourapi")), row["source_id"])]
        upsert(conn, "member.crowd_forecast", {"attraction_id": row_id, **fields(row, "date rate")},
               ("attraction_id", "date"))
        count += 1
    return count


def _load_regions(conn, rows: list[dict], path: Path) -> int:
    regions = {}
    for row in rows:
        area, district = row.get("area_code"), row.get("sigungu_code")
        if area is None:
            continue
        address = (row.get("address") or "").split()
        regions.setdefault((area, ""), address[0] if address else None)
        if district:
            name = address[1] if len(address) > 1 and address[1].endswith(("시", "군", "구")) else None
            regions.setdefault((area, district), name)
    if path.is_file():
        for row in read_jsonl(path):
            regions[(row["area_code"], row.get("sigungu_code") or "")] = row["name"]
    for (area, district), name in sorted(regions.items()):
        upsert(conn, "member.region_code", {"area_code": area, "sigungu_code": district, "name": name},
               ("area_code", "sigungu_code"))
    return len(regions)


def load_member(conn, root: Path, *, forecast_on: date | None = None) -> dict[str, int]:
    attractions = list(read_jsonl(root / "attractions.jsonl"))
    festivals = list(read_jsonl(root / "festivals.jsonl"))
    stats = Counter(attractions=len(attractions))
    for row in attractions:
        upsert(conn, "member.attraction", fields(row, ATTRACTION_FIELDS), SOURCE_KEY)
    ids = attraction_ids(conn)
    for row in attractions:
        identifier = ids[(row["source"], row["source_id"])]
        themes = sorted(set(row.get("themes", [])))
        conn.execute("DELETE FROM member.attraction_theme WHERE attraction_id = %s AND NOT (theme = ANY(%s))",
                     (identifier, themes))
        for theme in themes:
            upsert(conn, "member.attraction_theme", {"attraction_id": identifier, "theme": theme},
                   ("attraction_id", "theme"))
        stats["themes"] += len(themes)

    links = list(read_jsonl(root / "attraction_stations.jsonl"))
    station_path = root / "stations.jsonl"
    station_names = {
        (row["kind"], row["source_id"]): row["name"]
        for row in read_jsonl(station_path)
    } if station_path.is_file() else {}
    replaced = {ids[(row["source"], row["source_id"])] for row in attractions}
    conn.execute("DELETE FROM member.attraction_station WHERE attraction_id = ANY(%s)", (list(replaced),))
    for row in links:
        identifier = ids[(row.get("attraction_source", "tourapi"), row["attraction_source_id"])]
        upsert(conn, "member.attraction_station", {
            "attraction_id": identifier, **fields(row, "kind station_source_id distance_m"),
            "station_name": station_names.get((row["kind"], row["station_source_id"])),
        }, ("attraction_id", "kind", "station_source_id"))
    forecasts = list(read_jsonl(root / "crowd_forecast.jsonl"))
    if forecast_on and forecasts:
        recorded_start = min(date.fromisoformat(row["date"]) for row in forecasts)
        offset = forecast_on - recorded_start
        forecasts = [
            {**row, "date": (date.fromisoformat(row["date"]) + offset).isoformat()} for row in forecasts
        ]
    stats.update(
        links=len(links),
        festivals=load_festivals(conn, festivals, ids),
        forecasts=load_crowd(conn, forecasts, ids),
        regions=_load_regions(conn, attractions + festivals, root / "regions.jsonl"),
    )
    return dict(stats)
