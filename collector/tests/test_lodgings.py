import csv
from datetime import date
from pathlib import Path

import httpx
import pytest
from typer.testing import CliRunner

from tourist_collector.cli import app
from tourist_collector.config import Settings
from tourist_collector.http import PublicApi
from tourist_collector.normalize.attractions import distance_m, read_jsonl
from tourist_collector.normalize.lodgings import normalize_lodgings
from tourist_collector.sources.license import to_wgs84
from tourist_collector.sources.tourapi import collect_tourapi

FIXTURES = Path(__file__).parent / "fixtures"


# Published WGS84 points projected independently with EPSG operation 5191 and Proj4js.
@pytest.mark.parametrize(("x", "y", "station"), [
    (197757.5702, 451256.9329, (37.563590, 126.975407)),
    (199203.5558, 451556.5499, (37.566292, 126.991773)),
    # Busan Metro Haeundae station. https://www.data.go.kr/data/15041166/fileData.do
    (396603.5650, 187060.0535, (35.163518, 129.158584)),
    # KMA Busan observation site WGS84.
    # https://data.kma.go.kr/resources/contents/main/201704_member_join_process.pdf
    (385196.3094, 180292.6454, (35.104722, 129.031944)),
])
def test_epsg5174_matches_published_reference_coordinates(x, y, station):
    assert distance_m(to_wgs84(x, y), station) < 10


def test_lodgings_enrich_tourapi_with_active_local_licenses(tmp_path):
    stats = normalize_lodgings(FIXTURES / "tourapi", FIXTURES / "license", tmp_path)
    assert stats == {"written": 5, "merged": 1, "jeju": 2, "closed": 1, "coordinates": 1, "type": 1}
    rows = {row["source_id"]: row for row in read_jsonl(tmp_path / "lodgings.jsonl")}
    assert rows["3001"] == {
        "source": "tourapi", "source_id": "3001", "name": "해운대 샘플호텔", "type": "호텔",
        "address": "부산광역시 해운대구 표본길 1", "lat": 35.158698, "lng": 129.160384,
        "image_url": "https://example.test/lodging/3001.jpg", "area_code": "26", "sigungu_code": "350",
    }
    assert rows["3002"]["type"] == "펜션"
    assert rows["fixture-license-2"]["type"] == "모텔"
    assert rows["fixture-license-6"]["name"] == "해운대 샘플 (호텔)"
    assert rows["fixture-tourist-1"]["type"] == "게스트하우스"


def test_national_license_uses_organization_codes_and_excludes_jeju_even_without_an_address(tmp_path):
    licenses = tmp_path / "license"
    licenses.mkdir()
    fields = ["개방자치단체코드", "관리번호", "사업장명", "영업상태코드", "좌표정보(X)", "좌표정보(Y)"]
    with (licenses / "lodgings.csv").open("w", encoding="cp949", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(fields)
        writer.writerow(["3000000", "seoul", "서울 테스트 호텔", "01", 197757.5702, 451256.9329])
        writer.writerow(["6510000", "jeju", "제주 테스트 호텔", "01", 197757.5702, 451256.9329])
    stats = normalize_lodgings(tmp_path / "no-tourapi", licenses, tmp_path)
    assert stats == {"written": 1, "merged": 0, "jeju": 1}
    [lodging] = read_jsonl(tmp_path / "lodgings.jsonl")
    assert (lodging["source_id"], lodging["area_code"], lodging["sigungu_code"]) == ("seoul", "11", "110")


def test_license_import_accepts_korean_encoded_csv(tmp_path):
    source = tmp_path / "출처.csv"
    lines = (FIXTURES / "license/lodgings.csv").read_text().splitlines()
    columns = [lines[0] + ",최종수정시점", *(line + ",2026-11-29 10:00:00" for line in lines[1:])]
    csv_text = "\n".join([columns[0] + ",대표자명,전화번호", *(
        line + ",홍길동,010-0000-0000" for line in columns[1:]
    )]) + "\n"
    source.write_bytes(csv_text.encode("cp949"))
    runner = CliRunner()
    for _ in range(2):
        result = runner.invoke(app, ["collect", "license", str(source), "--data-dir", str(tmp_path)])
        assert result.exit_code == 0, result.output
    files = list((tmp_path / "raw/license").glob("*.csv"))
    [archived] = files
    with archived.open(encoding="utf-8", newline="") as imported:
        assert list(csv.DictReader(imported)) == list(csv.DictReader(columns))
    assert "홍길동" not in archived.read_text()
    assert "010-0000-0000" not in archived.read_text()
    result = runner.invoke(app, [
        "normalize", "lodgings", "--data-dir", str(tmp_path), "--raw-dir", str(FIXTURES / "tourapi"),
    ])
    assert result.exit_code == 0, result.output
    assert "merged=1" in result.output


def test_collect_tourapi_lodgings_uses_content_type_32(tmp_path):
    calls = []

    def reply(request):
        operation = request.url.path.rsplit("/", 1)[1]
        params = request.url.params
        calls.append(operation)
        if operation == "ldongCode2":
            fixture = FIXTURES / "tourapi/ldongCode2/areas.json"
        else:
            assert operation == "areaBasedList2"
            assert params["lDongRegnCd"] == "26"
            assert params["contentTypeId"] == "32"
            fixture = FIXTURES / "tourapi/searchStay2/busan.json"
        return httpx.Response(200, content=fixture.read_bytes())

    with PublicApi(Settings(tmp_path, "fixture-key"), transport=httpx.MockTransport(reply)) as api:
        collect_tourapi(api, date(2026, 11, 29), lodgings_only=True)
    assert calls == ["ldongCode2", "areaBasedList2"]
