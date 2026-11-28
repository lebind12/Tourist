from pathlib import Path

from ..normalize.attractions import read_jsonl
from .db import SOURCE_KEY, fields, upsert

LODGING_FIELDS = """
    source source_id name type address lat lng image_url area_code sigungu_code
    checkin_time checkout_time facilities parking overview room_info image_urls
"""


def load_lodging(conn, root: Path) -> dict[str, int]:
    count = 0
    for row in read_jsonl(root / "lodgings.jsonl"):
        upsert(conn, "lodging.lodging", fields(row, LODGING_FIELDS), SOURCE_KEY)
        count += 1
    return {"lodgings": count}
