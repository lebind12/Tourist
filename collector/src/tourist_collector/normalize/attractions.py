import json
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable, Iterator
from datetime import datetime
from html import unescape
from math import asin, cos, radians, sin, sqrt
from pathlib import Path

from ..quota import atomic_write
from ..sources.tourapi import ATTRACTION_TYPES, operation_rows
from .themes import DEFAULT_THEMES, load_themes, themes_for


def normalized_name(value: str) -> str:
    return re.sub(r"[\s()]", "", unicodedata.normalize("NFKC", value)).casefold()


def text(value) -> str | None:
    return (str(value).strip() or None) if value is not None else None


def plain_overview(value) -> str | None:
    if value is None:
        return None
    plain = re.sub(r"""<!--.*?-->|</?[A-Za-z](?:[^>"']|"[^"]*"|'[^']*')*>""",
                   " ", unescape(str(value)), flags=re.DOTALL)
    return " ".join(plain.split()) or None


def location_error(lat, lng, area=None, address=None) -> str | None:
    if str(area) in {"39", "50"} or (address and address.startswith("제주")):
        return "jeju"
    try:
        lat, lng = float(lat), float(lng)
    except (ValueError, TypeError):
        return "coordinates"
    if 33.0 <= lat <= 33.6:
        return "jeju"
    if not (33.0 <= lat <= 39.0 and 124.0 <= lng <= 132.0):
        return "coordinates"
    return None


def tourapi_region(item: dict) -> tuple[str | None, str | None]:
    statutory = (text(item.get("lDongRegnCd")), text(item.get("lDongSignguCd")))
    legacy = (text(item.get("areacode")), text(item.get("sigungucode")))
    return statutory if all(statutory) or (not all(legacy) and statutory[0]) else legacy


def tourapi_location_error(item: dict, area: str | None, address: str | None) -> str | None:
    if text(item.get("areacode")) == "39" or text(item.get("lDongRegnCd")) == "50":
        return "jeju"
    return location_error(item.get("mapy"), item.get("mapx"), area, address)


def distance_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lng1, lat2, lng2 = map(radians, (*a, *b))
    distance = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lng2 - lng1) / 2) ** 2
    return 12_742_000 * asin(min(1.0, sqrt(distance)))


def read_jsonl(path: Path) -> Iterator[dict]:
    with path.open(encoding="utf-8") as source:
        for line in source:
            if line.strip():
                yield json.loads(line)


def write_jsonl(path: Path, rows: Iterable[dict]) -> None:
    atomic_write(path, "".join(
        json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n" for row in rows
    ).encode())


def normalize_list(raw: Path, output: Path, *, operation: str, types: tuple[str, ...],
                   themes_path: Path) -> dict[str, int]:
    themes = load_themes(themes_path)
    details = {text(row.get("contentid")): row for row in operation_rows(raw, "detailCommon2")}
    stats = Counter(written=0)
    rows = {}
    for item in operation_rows(raw, operation):
        kind = text(item.get("contenttypeid"))
        if kind not in types:
            continue
        source_id, name = text(item.get("contentid")), text(item.get("title"))
        if not source_id or not name:
            stats["required"] += 1
            continue
        area, district = tourapi_region(item)
        address = " ".join(filter(None, map(text, (item.get("addr1"), item.get("addr2"))))) or None
        lat, lng = item.get("mapy"), item.get("mapx")
        error = tourapi_location_error(item, area, address)
        if error:
            stats[error] += 1
            continue
        if source_id in rows:
            stats["duplicate"] += 1
            continue
        row = {
            "source": "tourapi", "source_id": source_id, "content_type": kind,
            "name": name, "area_code": area, "sigungu_code": district,
            "address": address, "lat": round(float(lat), 6), "lng": round(float(lng), 6),
            "image_url": text(item.get("firstimage")),
            "overview": plain_overview(details.get(source_id, {}).get("overview")),
            **{f"cat{level}": text(item.get(f"lclsSystm{level}")) or text(item.get(f"cat{level}"))
               for level in (1, 2, 3)},
            "themes": themes_for(item, themes),
        }
        if kind == "15":
            try:
                dates = [datetime.strptime(str(item[key]), "%Y%m%d").date()
                         for key in ("eventstartdate", "eventenddate")]
                start, end = dates
                if end < start:
                    raise ValueError("festival end before start")
            except (KeyError, ValueError):
                stats["dates"] += 1
                continue
            row.update(start_date=start.isoformat(), end_date=end.isoformat())
        rows[source_id] = row
    stats["written"] = len(rows)
    write_jsonl(output, (rows[key] for key in sorted(rows)))
    return dict(stats)


def normalize_attractions(raw: Path, output: Path, themes: Path = DEFAULT_THEMES) -> dict[str, int]:
    return normalize_list(raw, output / "attractions.jsonl", operation="areaBasedList2",
                          types=ATTRACTION_TYPES, themes_path=themes)
