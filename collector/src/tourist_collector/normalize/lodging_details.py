import re
from collections import defaultdict
from html import unescape
from pathlib import Path
from urllib.parse import urlsplit

from ..sources.tourapi import operation_rows
from .attractions import read_jsonl, text, write_jsonl


def _plain(value) -> str | None:
    return text(" ".join(unescape(re.sub(r"<[^>]+>", " ", value or "")).split()))


def _time(value) -> str | None:
    match = re.search(r"(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)", value or "")
    return f"{int(match[1]):02d}:{match[2]}" if match else None


def _image(value) -> str | None:
    url = text(value)
    if url:
        parsed = urlsplit(url)
        if parsed.scheme in {"https", "http"} and parsed.hostname:
            return url
    return None


def normalize_lodging_details(raw: Path, output: Path) -> dict[str, int]:
    lodgings = {
        row["source_id"]: row for row in read_jsonl(output / "lodgings.jsonl") if row["source"] == "tourapi"
    }
    details = defaultdict(dict)
    rooms = defaultdict(dict)
    images = defaultdict(dict)
    for operation in ("detailIntro2", "detailInfo2", "detailImage2", "detailCommon2"):
        for row in operation_rows(raw, operation):
            identifier = str(row.get("contentid", ""))
            if identifier not in lodgings:
                continue
            if operation == "detailIntro2":
                intro = {
                    "checkin_time": _time(row.get("checkintime")),
                    "checkout_time": _time(row.get("checkouttime")),
                    "parking": _plain(row.get("parkinglodging")),
                    "facilities": list(filter(None, (_plain(row.get(key)) for key in ("subfacility", "foodplace")))),
                }
                details[identifier].update({key: value for key, value in intro.items() if value})
                for key, label in (("roomcount", "총 객실"), ("roomtype", "객실 유형")):
                    if value := _plain(row.get(key)):
                        rooms[identifier][key] = f"{label} {value}"
            elif operation == "detailInfo2":
                if title := _plain(row.get("roomtitle")):
                    limit = _plain(row.get("roommaxcount"))
                    rooms[identifier][row.get("roomcode") or title] = f"{title} (최대 {limit}명)" if limit else title
            elif operation == "detailImage2":
                if photo := _image(row.get("originimgurl") or row.get("smallimageurl")):
                    images[identifier][photo] = None
            else:
                if overview := _plain(row.get("overview")):
                    details[identifier]["overview"] = overview
                if photo := _image(row.get("firstimage")):
                    images[identifier][photo] = None

    for identifier, items in rooms.items():
        details[identifier]["room_info"] = list(dict.fromkeys(items.values()))
    for identifier, photos in images.items():
        main_photo = _image(lodgings[identifier].get("image_url"))
        details[identifier]["image_urls"] = list(dict.fromkeys([*([main_photo] if main_photo else []), *photos]))
    rows = [
        {"source": "tourapi", "source_id": identifier, **values}
        for identifier, values in sorted(details.items()) if values
    ]
    write_jsonl(output / "lodging_details.jsonl", rows)
    return {"written": len(rows)}
