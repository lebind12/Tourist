import json
from datetime import date
from pathlib import Path

import httpx
import pytest
from typer.testing import CliRunner

from tourist_collector.cli import app
from tourist_collector.config import Settings
from tourist_collector.http import PublicApi
from tourist_collector.normalize.attractions import normalize_attractions
from tourist_collector.normalize.festivals import normalize_festivals
from tourist_collector.quota import QuotaLedger, QuotaPaused
from tourist_collector.sources.tourapi import collect_tourapi

FIXTURE = Path(__file__).parent / "fixtures/tourapi"


def test_normalize_attractions_and_festivals_preserves_source_ids_and_reports_exclusions(tmp_path):
    stats = normalize_attractions(FIXTURE, tmp_path)
    assert stats == {"written": 11, "duplicate": 1, "jeju": 2, "coordinates": 1}
    rows = {
        row["source_id"]: row
        for line in (tmp_path / "attractions.jsonl").read_text().splitlines()
        if (row := json.loads(line))
    }
    assert rows["1001"] == {
        "source": "tourapi", "source_id": "1001", "content_type": "12",
        "name": "해운대해수욕장", "area_code": "6", "sigungu_code": "16",
        "address": "부산광역시 해운대구", "lat": 35.158698, "lng": 129.160384,
        "image_url": None, "overview": "부산 해운대구에 있는 해변.",
        "cat1": "A01", "cat2": "A0101", "cat3": "A01011200",
        "themes": ["바다", "자연"],
    }
    assert rows["1002"]["overview"] is None
    assert rows["1003"]["themes"] == ["도심"]
    assert {row["content_type"] for row in rows.values()} == {"12", "14", "28"}
    assert {row["sigungu_code"] for row in rows.values()} == {"10", "16", "350"}

    assert normalize_festivals(FIXTURE, tmp_path) == {"written": 2, "jeju": 1}
    first = json.loads((tmp_path / "festivals.jsonl").read_text().splitlines()[0])
    assert (first["start_date"], first["end_date"], first["themes"]) == (
        "2026-11-29", "2026-12-04", ["축제"],
    )


def test_collect_resumes_across_days_without_repeating_festivals_or_collecting_jeju(tmp_path, caplog):
    calls = []
    day = date(2026, 11, 29)

    def reply(request):
        params = request.url.params
        op = request.url.path.rsplit("/", 1)[1]
        calls.append((op, dict(params)))
        assert params.get("areaCode") != "39"
        fixture = None
        if op == "areaCode2":
            fixture = "districts" if params.get("areaCode") else "areas"
        elif op == "areaBasedList2" and params["contentTypeId"] == "12":
            fixture = "busan"
        elif op == "searchFestival2":
            fixture = "festivals"
        elif op == "detailCommon2" and params["contentId"] in {"1001", "1002"}:
            fixture = params["contentId"]
        if fixture:
            body = json.loads((FIXTURE / op / f"{fixture}.json").read_bytes())
        else:
            body = {"response": {"header": {"resultCode": "0000"}, "body": {
                "items": "", "totalCount": 0,
            }}}
        return httpx.Response(200, json=body)

    ledger = QuotaLedger(tmp_path / "state/quota.json", {"tourapi": 10}, today=lambda: day)
    settings = Settings(tmp_path, "fixture-key")
    with PublicApi(settings, ledger=ledger, transport=httpx.MockTransport(reply)) as api:
        with pytest.raises(QuotaPaused):
            collect_tourapi(api, day, legacy_codes=True)
        assert len(calls) == 9
        day = date(2026, 11, 30)
        with pytest.raises(QuotaPaused):
            collect_tourapi(api, day, legacy_codes=True)
        day = date(2026, 12, 1)
        collect_tourapi(api, day, legacy_codes=True)
    assert len({(op, tuple(params.items())) for op, params in calls}) == len(calls)
    assert {params["contentTypeId"] for op, params in calls if op == "areaBasedList2"} == {
        "12", "14", "28",
    }
    assert sum(op == "detailCommon2" for op, _ in calls) == 13
    assert {params["eventStartDate"] for op, params in calls if op == "searchFestival2"} == {
        "20261129",
    }
    assert "inputs changed" not in caplog.text


@pytest.mark.parametrize("dataset", ["attractions", "festivals"])
def test_cli_normalizes_fixtures_without_an_api_key(tmp_path, dataset):
    result = CliRunner().invoke(app, [
        "normalize", dataset, "--data-dir", str(tmp_path), "--raw-dir", str(FIXTURE),
    ])
    assert result.exit_code == 0, result.output
    assert "jeju=" in result.output
    assert (tmp_path / "normalized" / f"{dataset}.jsonl").is_file()


def test_collect_uses_current_legal_district_filters(tmp_path):
    calls = []

    def reply(request):
        operation = request.url.path.rsplit("/", 1)[1]
        params = dict(request.url.params)
        calls.append((operation, params))
        if operation == "ldongCode2":
            name = "districts" if params.get("lDongRegnCd") else "areas"
            return httpx.Response(200, content=(FIXTURE / operation / f"{name}.json").read_bytes())
        assert params["lDongRegnCd"] == "26"
        assert "areaCode" not in params
        return httpx.Response(200, json={
            "response": {"header": {"resultCode": "0000"}, "body": {"items": "", "totalCount": 0}},
        })

    with PublicApi(Settings(tmp_path, "fixture-key"), transport=httpx.MockTransport(reply)) as api:
        collect_tourapi(api, date(2026, 11, 29))
    assert all(params.get("lDongRegnCd") != "50" for _, params in calls)
    assert len(calls) == 6


def test_collect_pins_first_day_even_when_region_pages_are_still_pending(tmp_path):
    day = date(2026, 11, 29)
    calls = []

    def reply(request):
        operation = request.url.path.rsplit("/", 1)[1]
        params = request.url.params
        calls.append((operation, dict(params)))
        body = {"items": "", "totalCount": 0}
        if operation == "ldongCode2" and "lDongRegnCd" not in params:
            code = "26" if params["pageNo"] == "1" else "27"
            body = {"items": {"item": [{"code": code}]}, "numOfRows": 1, "totalCount": 2}
        return httpx.Response(200, json={"response": {"header": {"resultCode": "0000"}, "body": body}})

    ledger = QuotaLedger(tmp_path / "state/quota.json", {"tourapi": 2}, today=lambda: day)
    settings = Settings(tmp_path, "fixture-key")
    with (
        PublicApi(settings, ledger=ledger, transport=httpx.MockTransport(reply)) as api,
        pytest.raises(QuotaPaused),
    ):
        collect_tourapi(api, day)
    day = date(2026, 11, 30)
    ledger = QuotaLedger(ledger.path, {"tourapi": 30}, today=lambda: day)
    with PublicApi(settings, ledger=ledger, transport=httpx.MockTransport(reply)) as api:
        collect_tourapi(api, day)
    assert [(params["lDongRegnCd"], params["eventStartDate"])
            for op, params in calls if op == "searchFestival2"] == [
        ("26", "20261129"), ("27", "20261129"),
    ]
    calls.clear()
    day = date(2026, 12, 1)
    with PublicApi(settings, ledger=ledger, transport=httpx.MockTransport(reply)) as api:
        collect_tourapi(api, day)
    assert [(op, params["eventStartDate"]) for op, params in calls] == [
        ("searchFestival2", "20261201"), ("searchFestival2", "20261201"),
    ]
