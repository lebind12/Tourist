from datetime import UTC, datetime, time, timedelta
from decimal import Decimal
from uuid import NAMESPACE_URL, uuid5

from ..load.db import DbSettings
from .rooms import stable_seed

SEED = "lodging-review-v1"
FIRST_DATE = datetime(2026, 11, 1, tzinfo=UTC)
PUBLIC_FACILITIES = {"Wi-Fi", "주차장", "카페", "수영장", "놀이터", "엘리베이터"}
EXCLUDED_WORDS = ("청결", "직원", "소음", "서비스", "cleanliness", "staff", "noise", "service")


def _public_comments(address: str | None, lat: Decimal, lng: Decimal, check_in: time | None,
                     facilities: list[str | None] | None) -> tuple[str, ...]:
    coordinates = f"북위 {lat}°, 동경 {lng}°"
    public_address = " ".join((address or "").split())
    if 1 <= len(public_address) <= 200 and not any(word in public_address.casefold() for word in EXCLUDED_WORDS):
        location = f"공개 주소는 {public_address}입니다."
    else:
        location = f"공개 지도 좌표는 {coordinates}입니다."
    map_location = f"공개 지도에서 {coordinates}에 숙소가 표시됩니다."
    labels = {label.strip().removesuffix(" 등") for entry in facilities or [] if entry for label in entry.split("/")}
    check_in_text = f"공개된 체크인 시각은 {check_in:%H:%M}입니다." if check_in else ""
    public_labels = ", ".join(sorted(labels & PUBLIC_FACILITIES))
    facility_text = f"공개된 부대시설은 {public_labels}입니다." if public_labels else ""
    return (
        location,
        check_in_text or map_location,
        facility_text or f"숙소의 위도는 {lat}°, 경도는 {lng}°입니다.",
        f"{location} {check_in_text or facility_text or map_location}",
    )


def generate_reviews(settings: DbSettings) -> dict[str, int]:
    with settings.connect("lodging") as conn:
        properties = conn.execute("""
            SELECT id, source, source_id, address, lat, lng, checkin_time, facilities
            FROM lodging.lodging WHERE source <> 'tourist_demo' ORDER BY id
        """)
        rows = []
        for lodging_id, source, source_id, address, lat, lng, check_in, facilities in properties:
            count = stable_seed(SEED, source, source_id) % 5
            for index, comment in enumerate(_public_comments(address, lat, lng, check_in, facilities)[:count]):
                key = f"{SEED}:{source}:{source_id}:{index}"
                seed = stable_seed(key)
                rows.append((uuid5(NAMESPACE_URL, key), lodging_id, 4, comment,
                             FIRST_DATE + timedelta(days=seed % 28)))
        with conn.cursor() as cursor:
            cursor.executemany("""
                INSERT INTO lodging.review (id, lodging_id, rating, body, created_at, generated, author)
                VALUES (%s, %s, %s, %s, %s, true, 'Tourist 데모')
                ON CONFLICT (id) DO UPDATE SET body = EXCLUDED.body, rating = EXCLUDED.rating
                WHERE lodging.review.generated AND
                    (lodging.review.body, lodging.review.rating) IS DISTINCT FROM (EXCLUDED.body, EXCLUDED.rating)
            """, rows)
            return {"generated_reviews_changed": cursor.rowcount}
