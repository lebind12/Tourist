import csv
from collections.abc import Iterator
from io import StringIO
from pathlib import Path

from pyproj import Transformer

from ..quota import atomic_write

TO_WGS84 = Transformer.from_crs(5174, 4326, always_xy=True, allow_ballpark=False)
REQUIRED = (
    {"관리번호"}, {"사업장명"}, {"영업상태명", "영업상태코드"},
    {"좌표정보(X)", "좌표정보(X)(EPSG5174)"}, {"좌표정보(Y)", "좌표정보(Y)(EPSG5174)"},
)


def to_wgs84(x: float, y: float) -> tuple[float, float]:
    lng, lat = TO_WGS84.transform(x, y)
    return lat, lng


def _csv_rows(path: Path, raw: bytes) -> Iterator[dict]:
    try:
        contents = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        contents = raw.decode("cp949")
    reader = csv.DictReader(StringIO(contents))
    columns = [name.strip() for name in (reader.fieldnames or [])]
    if any(not alternatives.intersection(columns) for alternatives in REQUIRED):
        raise ValueError(f"{path.name}: required LOCALDATA CSV columns are missing")
    reader.fieldnames = columns
    yield from reader


def import_csv(source: Path, destination: Path) -> Path:
    if source.suffix.lower() != ".csv":
        raise ValueError("Expected an extracted LOCALDATA CSV file")
    data = source.read_bytes()
    rows = _csv_rows(source, data)
    next(rows, None)
    rows.close()
    path = destination / source.name
    if not path.is_file() or path.read_bytes() != data:
        atomic_write(path, data)
    return path


def license_rows(directory: Path) -> Iterator[dict]:
    for path in sorted(directory.glob("*")):
        if path.is_file() and path.suffix.lower() == ".csv":
            yield from _csv_rows(path, path.read_bytes())
