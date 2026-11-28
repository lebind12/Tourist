from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

from ..sources.bigdata import FORECAST_OPERATION
from ..sources.tourapi import operation_rows
from .attractions import (
    distance_m,
    location_error,
    normalized_name,
    read_jsonl,
    write_jsonl,
)

PREDICTION_ALIASES = {
    ("26350", normalized_name("SEA LIFE 부산아쿠아리움")): normalized_name("씨라이프부산아쿠아리움"),
    ("26350", normalized_name("스파랜드 센텀시티")): normalized_name("센텀시티 스파랜드"),
}


def statutory_district(attraction: dict) -> str | None:
    area = str(attraction.get("area_code", ""))
    district = str(attraction.get("sigungu_code", ""))
    if len(area) == 2 and len(district) == 3 and (area + district).isdigit():
        return area + district
    return None


def _district_matches(attraction: dict, prediction: dict) -> bool:
    code = statutory_district(attraction)
    if code:
        return code == str(prediction.get("signguCd"))
    area = prediction.get("areaNm")
    district = prediction.get("signguNm")
    address = (attraction.get("address") or "").split()
    return bool(area and district and address[:2] == [area, district])


def _match(entries: list[dict], by_name: dict[str, list[dict]], prediction: dict,
           coordinates: tuple[float, float] | None) -> dict | None:
    name = normalized_name(str(prediction.get("tAtsNm") or ""))
    candidates = [row for row in by_name.get(name, []) if _district_matches(row, prediction)]
    if len(candidates) == 1:
        return candidates[0]
    alias = PREDICTION_ALIASES.get((str(prediction.get("signguCd")), name))
    if not candidates and alias:
        candidates = [row for row in by_name.get(alias, []) if _district_matches(row, prediction)]
        if len(candidates) == 1:
            return candidates[0]
    if coordinates is None or location_error(*coordinates):
        return None
    nearest = min(
        ((distance_m(coordinates, (row["lat"], row["lng"])), row["source_id"], row)
         for row in (candidates or entries)),
        default=None, key=lambda candidate: candidate[:2],
    )
    return nearest[2] if nearest is not None and nearest[0] <= 500 else None


def normalize_crowd(raw: Path, attractions: Path, output: Path, *,
                    locations: dict[tuple[str, str], tuple[float, float]] | None = None) -> dict[str, int]:
    entries = list(read_jsonl(attractions))
    by_name = defaultdict(list)
    for row in entries:
        by_name[normalized_name(row["name"])].append(row)
    match_cache = {}
    rows = {}
    unmatched = []
    stats = Counter(written=0, unmatched=0)
    for prediction in operation_rows(raw, FORECAST_OPERATION):
        try:
            day = date.fromisoformat(str(prediction["baseYmd"]))
            rate = float(prediction["cnctrRate"])
            if not 0 <= rate <= 100:
                raise ValueError("rate outside range")
        except (KeyError, TypeError, ValueError):
            stats["invalid"] += 1
            continue
        if str(prediction.get("areaCd")) == "50" or str(prediction.get("signguCd", "")).startswith("50"):
            stats["jeju"] += 1
            continue
        region = str(prediction.get("signguCd", ""))
        name = str(prediction.get("tAtsNm", ""))
        match_key = (region, name, prediction.get("areaNm"), prediction.get("signguNm"))
        if match_key not in match_cache:
            coordinates = (locations or {}).get((region, name))
            match_cache[match_key] = _match(entries, by_name, prediction, coordinates)
        matched = match_cache[match_key]
        if matched is None:
            unmatched.append(prediction)
            continue
        key = (matched["source_id"], day.isoformat())
        if key in rows:
            stats["duplicate"] += 1
            continue
        rows[key] = {"source_id": key[0], "date": key[1], "rate": rate}
    write_jsonl(output / "crowd_forecast.jsonl", (rows[key] for key in sorted(rows)))
    write_jsonl(output / "crowd_unmatched.jsonl", unmatched)
    stats.update(written=len(rows), unmatched=len(unmatched))
    return dict(stats)
