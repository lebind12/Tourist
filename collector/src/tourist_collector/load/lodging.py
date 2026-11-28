from pathlib import Path

from psycopg import sql

from ..normalize.attractions import read_jsonl
from .db import SOURCE_KEY, upsert

DETAIL_FIELDS = ["checkin_time", "checkout_time", "facilities", "parking", "overview", "room_info", "image_urls"]
LODGING_FIELDS = ["source", "source_id", "name", "type", "address", "lat", "lng", "image_url", "area_code", "sigungu_code"] + DETAIL_FIELDS


def load_lodging(conn, root: Path) -> dict[str, int]:
    count = 0
    for row in read_jsonl(root / "lodgings.jsonl"):
        upsert(conn, "lodging.lodging", {name: row[name] for name in LODGING_FIELDS if name in row}, SOURCE_KEY)
        count += 1
    details_path = root / "lodging_details.jsonl"
    details = 0
    if details_path.is_file():
        for row in read_jsonl(details_path):
            changes = {name: row[name] for name in DETAIL_FIELDS if name in row}
            if not changes:
                continue
            assignments = sql.SQL(", ").join(
                sql.SQL("{} = %s").format(sql.Identifier(name)) for name in changes
            )
            query = sql.SQL("UPDATE lodging.lodging SET {} WHERE source = %s AND source_id = %s").format(assignments)
            details += conn.execute(query, (*changes.values(), row["source"], row["source_id"])).rowcount
    return {"lodgings": count, "lodging_details": details}
