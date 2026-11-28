import csv
import re
from collections.abc import Iterator
from io import StringIO
from pathlib import Path

from pyproj import Transformer

from ..config import PROJECT
from ..http import PublicApi
from ..quota import atomic_write
from .tourapi import collect_pages, operation_rows, page_job

TO_WGS84 = Transformer.from_crs(5174, 4326, always_xy=True, allow_ballpark=False)
REQUIRED = (
    {"관리번호"}, {"사업장명"}, {"영업상태명", "영업상태코드"},
    {"좌표정보(X)", "좌표정보(X)(EPSG5174)"}, {"좌표정보(Y)", "좌표정보(Y)(EPSG5174)"},
)


LICENSE_OPERATION = "info"
LICENSE_API_FIELDS = {
    "MNG_NO": "관리번호",
    "BPLC_NM": "사업장명",
    "OPN_ATMY_GRP_CD": "개방자치단체코드",
    "SALS_STTS_CD": "영업상태코드",
    "SALS_STTS_NM": "영업상태명",
    "DTL_SALS_STTS_NM": "상세영업상태명",
    "ROAD_NM_ADDR": "도로명주소",
    "LOTNO_ADDR": "지번주소",
    "CRD_INFO_X": "좌표정보(X)",
    "CRD_INFO_Y": "좌표정보(Y)",
    "SNTTN_BZSTAT_NM": "위생업태명",
    "LAST_MDFCN_PNT": "최종수정일자",
}
LICENSE_CSV_FIELDS = set(LICENSE_API_FIELDS.values()) | {
    "소재지도로명주소", "소재지지번주소", "소재지전체주소",
    "좌표정보(X)(EPSG5174)", "좌표정보(Y)(EPSG5174)",
    "관광숙박업상세명", "문화체육업종명", "최종수정시점",
}
with (PROJECT / "config/license-regions.csv").open(encoding="utf-8", newline="") as region_file:
    LICENSE_REGIONS = {
        row["organization_code"]: (row["area_code"], row["sigungu_code"])
        for row in csv.DictReader(region_file)
    }


def collect_license(api: PublicApi, districts: list[str], *, refresh: bool = False) -> None:
    if not districts or any(not re.fullmatch(r"[0-9]{7}", district) for district in districts):
        raise ValueError("Provide seven-digit LOCALDATA organization codes")
    jobs = [page_job(LICENSE_OPERATION, **{"cond[OPN_ATMY_GRP_CD::EQ]": district})
            for district in sorted(set(districts))]
    collect_pages(api, "license", "collect license-api", jobs, refresh=refresh)


def archive_license_response(payload: dict) -> dict:
    envelope = payload.get("response", payload)
    body = envelope.get("body") or {}
    items = body.get("items")

    def keep_fields(row):
        return {field: row[field] for field in LICENSE_API_FIELDS if field in row}

    if isinstance(items, dict):
        rows = items.get("item")
        if isinstance(rows, list):
            items = {"item": [keep_fields(row) for row in rows]}
        elif isinstance(rows, dict):
            items = {"item": keep_fields(rows)}
        else:
            items = {"item": None}
    elif items != "":
        items = None

    header = envelope["header"]
    metadata = {name: body[name] for name in ("dataType", "numOfRows", "pageNo", "totalCount")
                if name in body}
    return {"response": {
        "header": {name: header[name] for name in ("resultCode", "resultMsg") if name in header},
        "body": {**metadata, "items": items},
    }}


def to_wgs84(x: float, y: float) -> tuple[float, float]:
    lng, lat = TO_WGS84.transform(x, y)
    return lat, lng


def _csv_reader(path: Path) -> csv.DictReader:
    raw = path.read_bytes()
    try:
        contents = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        contents = raw.decode("cp949")
    reader = csv.DictReader(StringIO(contents))
    columns = [name.strip() for name in (reader.fieldnames or [])]
    if any(not alternatives.intersection(columns) for alternatives in REQUIRED):
        raise ValueError(f"{path.name}: required LOCALDATA CSV columns are missing")
    reader.fieldnames = columns
    return reader


def import_csv(source: Path, destination: Path) -> Path:
    if source.suffix.lower() != ".csv":
        raise ValueError("Expected an extracted LOCALDATA CSV file")
    reader = _csv_reader(source)
    fields = [field for field in reader.fieldnames if field in LICENSE_CSV_FIELDS]
    output = StringIO(newline="")
    writer = csv.DictWriter(output, fields, extrasaction="ignore")
    writer.writeheader()
    writer.writerows(reader)
    data = output.getvalue().encode("utf-8")
    path = destination / source.name
    if not path.is_file() or path.read_bytes() != data:
        atomic_write(path, data)
    return path


def license_rows(directory: Path) -> Iterator[dict]:
    for path in sorted(directory.glob("*")):
        if path.is_file() and path.suffix.lower() == ".csv":
            yield from _csv_reader(path)
    for row in operation_rows(directory, LICENSE_OPERATION):
        yield {label: row.get(field) for field, label in LICENSE_API_FIELDS.items()}
