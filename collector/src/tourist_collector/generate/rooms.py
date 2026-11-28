import hashlib
import json
from dataclasses import dataclass

BASE_RATES = {
    "호텔": (130_000, 100_000, 90_000),
    "모텔": (65_000, 55_000, 45_000),
    "펜션": (110_000, 95_000, 85_000),
    "게스트하우스": (45_000, 35_000, 30_000),
    "기타": (80_000, 65_000, 55_000),
}
ROOMS = {
    "호텔": (("standard_double", "스탠더드 더블", 2), ("deluxe_twin", "디럭스 트윈", 2),
           ("view_double", "전망 더블", 2)),
    "모텔": (("standard", "일반실", 2), ("deluxe", "특실", 2)),
    "펜션": (("double", "커플룸", 2), ("family", "가족룸", 4)),
    "게스트하우스": (("dormitory", "도미토리", 1), ("private", "개인실", 2)),
    "기타": (("standard", "일반실", 2),),
}


@dataclass(frozen=True)
class RoomType:
    code: str
    name: str
    capacity: int
    base_rate: int


def stable_seed(*values: str) -> int:
    encoded = json.dumps(values, ensure_ascii=False).encode()
    return int.from_bytes(hashlib.sha256(encoded).digest()[:8])


def _region(area: str | None, district: str | None, address: str) -> int:
    if address.startswith(("서울", "인천", "경기")):
        return 0
    if address.startswith(("부산", "대구", "광주", "대전", "울산", "세종")):
        return 1
    if area == "31":
        return 0 if district and len(district) < 3 else 1
    if area in {"1", "2", "11", "28", "41"}:
        return 0
    if area in {"3", "4", "5", "6", "7", "8", "22", "26", "27", "29", "30", "36"}:
        return 1
    return 2


def room_types(source: str, source_id: str, kind: str, area: str | None, address: str | None, *,
               district: str | None = None) -> list[RoomType]:
    address = address or ""
    region = _region(area, district, address)
    baseline = BASE_RATES.get(kind, BASE_RATES["기타"])[region]
    specs = ROOMS.get(kind, ROOMS["기타"])
    result = []
    for code, name, capacity in specs:
        if code == "view_double":
            name = "오션뷰 더블" if "해운대" in address else "시티뷰 더블"
        percent = 8500 + stable_seed(source, source_id, code) % 3001
        result.append(RoomType(code, name, capacity, baseline * percent // 10_000))
    return result
