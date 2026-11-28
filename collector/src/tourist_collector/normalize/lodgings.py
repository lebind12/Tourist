import re
from collections import Counter, defaultdict
from pathlib import Path

from ..sources.license import LICENSE_REGIONS, license_rows, to_wgs84
from ..sources.tourapi import operation_rows
from .attractions import (
    distance_m,
    location_error,
    normalized_name,
    text,
    tourapi_location_error,
    tourapi_region,
    write_jsonl,
)

TYPE_KEYWORDS = {
    "게스트하우스": ("게스트하우스", "호스텔", "guesthouse", "hostel"),
    "펜션": ("펜션", "팬션", "pension"),
    "모텔": ("모텔", "여관", "motel"),
    "호텔": ("호텔", "hotel"),
}
STAY_CODES = {"AC010100": "호텔", "AC030100": "펜션", "AC040100": "모텔",
              "AC060100": "게스트하우스", "AC060200": "게스트하우스"}


def lodging_type(*values) -> str:
    for value in values:
        name = normalized_name(value or "")
        for kind, aliases in TYPE_KEYWORDS.items():
            if any(word in name for word in aliases):
                return kind
    return "기타"


def _tourapi_row(item: dict, stats: Counter) -> dict | None:
    source_id, name = text(item.get("contentid")), text(item.get("title"))
    if not source_id or not name:
        stats["required"] += 1
        return None
    area, district = tourapi_region(item)
    address = " ".join(filter(None, map(text, (item.get("addr1"), item.get("addr2"))))) or None
    lat, lng = item.get("mapy"), item.get("mapx")
    error = tourapi_location_error(item, area, address)
    if error:
        stats[error] += 1
        return None
    return {
        "source": "tourapi", "source_id": source_id, "name": name,
        "type": STAY_CODES.get(item.get("lclsSystm3")) or lodging_type(name),
        "address": address, "lat": round(float(lat), 6), "lng": round(float(lng), 6),
        "image_url": text(item.get("firstimage")), "area_code": area,
        "sigungu_code": district,
    }


def _license_row(item: dict, stats: Counter) -> dict | None:
    status = text(item.get("영업상태코드"))
    status_name = normalized_name(item.get("영업상태명") or "")
    detail = item.get("상세영업상태명") or ""
    active = status in {"01", "1"} if status else status_name in {"영업/정상", "영업", "정상"}
    if not active or any(word in detail for word in ("휴업", "폐업", "취소", "정지", "말소")):
        stats["closed"] += 1
        return None
    source_id, name = text(item.get("관리번호")), text(item.get("사업장명"))
    if not source_id or not name:
        stats["required"] += 1
        return None
    address = next((value for key in ("도로명주소", "소재지도로명주소", "지번주소", "소재지지번주소",
                                      "소재지전체주소") if (value := text(item.get(key)))), None)
    try:
        x = float(item.get("좌표정보(X)") or item.get("좌표정보(X)(EPSG5174)"))
        y = float(item.get("좌표정보(Y)") or item.get("좌표정보(Y)(EPSG5174)"))
        lat, lng = to_wgs84(x, y)
    except (TypeError, ValueError):
        lat = lng = None
    error = location_error(lat, lng, address=address)
    if error:
        stats[error] += 1
        return None
    area, district = LICENSE_REGIONS.get(text(item.get("개방자치단체코드")), (None, None))
    return {
        "source": "license", "source_id": source_id, "name": name,
        "type": lodging_type(item.get("관광숙박업상세명"), item.get("위생업태명"),
                             item.get("문화체육업종명"), name),
        "address": address, "lat": round(lat, 6), "lng": round(lng, 6),
        "image_url": None, "area_code": area, "sigungu_code": district,
    }


def _license_update_time(row: dict) -> str:
    return re.sub(r"\D", "", row.get("최종수정시점") or row.get("최종수정일자") or "")


def _merge_licenses(licenses: Path, lodgings: dict, by_name: dict, stats: Counter) -> None:
    current = {}
    for item in license_rows(licenses):
        source_id = text(item.get("관리번호"))
        if not source_id:
            stats["required"] += 1
            continue
        existing = current.get(source_id)
        if existing is not None:
            stats["duplicate"] += 1
        if existing is None or _license_update_time(item) > _license_update_time(existing):
            current[source_id] = item
    for source_id in sorted(current):
        row = _license_row(current[source_id], stats)
        if row is None:
            continue
        nearby = min(
            ((distance_m((row["lat"], row["lng"]), (other["lat"], other["lng"])), other["source_id"], other)
             for other in by_name[normalized_name(row["name"])]),
            default=None, key=lambda candidate: candidate[:2],
        )
        if nearby is not None and nearby[0] <= 100:
            target = nearby[2]
            for field in ("address", "image_url", "area_code", "sigungu_code"):
                if target[field] is None:
                    target[field] = row[field]
            if target["type"] == "기타":
                target["type"] = row["type"]
            stats["merged"] += 1
        elif row["type"] != "기타":
            lodgings[(row["source"], source_id)] = row
        else:
            stats["type"] += 1


def normalize_lodgings(raw: Path, licenses: Path, output: Path) -> dict[str, int]:
    lodgings = {}
    by_name = defaultdict(list)
    stats = Counter(written=0, merged=0)
    for operation in ("areaBasedList2", "searchStay2"):
        for item in operation_rows(raw, operation):
            if str(item.get("contenttypeid")) != "32":
                continue
            row = _tourapi_row(item, stats)
            if row is None:
                continue
            identity = (row["source"], row["source_id"])
            if identity in lodgings:
                stats["duplicate"] += 1
                continue
            lodgings[identity] = row
            by_name[normalized_name(row["name"])].append(row)
    _merge_licenses(licenses, lodgings, by_name, stats)
    write_jsonl(output / "lodgings.jsonl", (lodgings[key] for key in sorted(lodgings)))
    stats["written"] = len(lodgings)
    return dict(stats)
