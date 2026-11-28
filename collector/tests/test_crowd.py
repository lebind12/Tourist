import json
from datetime import date
from pathlib import Path

import httpx
import pytest
from typer.testing import CliRunner

from tourist_collector.cli import app
from tourist_collector.config import Settings
from tourist_collector.http import PublicApi
from tourist_collector.normalize.attractions import normalize_attractions, read_jsonl
from tourist_collector.normalize.crowd import normalize_crowd
from tourist_collector.sources.bigdata import collect_forecasts, collect_visitors

FIXTURES = Path(__file__).parent / "fixtures"


def test_normalize_30_day_predictions_for_five_places(tmp_path):
    normalize_attractions(FIXTURES / "tourapi", tmp_path)
    output = normalize_crowd(FIXTURES / "bigdata", tmp_path / "attractions.jsonl", tmp_path)
    assert output == {"written": 150, "unmatched": 0}
    rows = list(read_jsonl(tmp_path / "crowd_forecast.jsonl"))
    assert {row["source_id"] for row in rows} == {"1001", "1002", "1003", "1007", "1008"}
    assert len({row["date"] for row in rows}) == 30
    assert all(0 <= row["rate"] <= 100 for row in rows)


def test_matching_checks_district_and_uses_verified_coordinate_enrichment(tmp_path):
    normalize_attractions(FIXTURES / "tourapi", tmp_path)
    path = tmp_path / "raw/tatsCnctrRatedList"
    path.mkdir(parents=True)
    fixture = json.loads((FIXTURES / "bigdata/tatsCnctrRatedList/26350.json").read_bytes())
    body = fixture["response"]["body"]
    record = body["items"]["item"][0]
    body["items"]["item"] = [
        {**record, "signguCd": "26380", "signguNm": "사하구"},
        {**record, "tAtsNm": "좌표 보강"},
        {**record, "cnctrRate": "101"},
        {**record, "tAtsNm": "500m 밖"},
    ]
    (path / "edges.json").write_text(json.dumps(fixture))
    result = normalize_crowd(
        path.parent, tmp_path / "attractions.jsonl", tmp_path,
        locations={("26350", "좌표 보강"): (35.15869, 129.16038),
                   ("26350", "500m 밖"): (35.16, 129.3)},
    )
    assert result == {"written": 1, "unmatched": 2, "invalid": 1}
    assert list(read_jsonl(tmp_path / "crowd_forecast.jsonl")) == [
        {"source_id": "1001", "date": "2026-11-29", "rate": 1},
    ]
    assert {row["tAtsNm"] for row in read_jsonl(tmp_path / "crowd_unmatched.jsonl")} == {
        "해운대 해수욕장", "500m 밖",
    }


def test_collect_forecasts_and_visitors_preserves_documented_requests(tmp_path):
    calls = []

    def reply(request):
        operation = request.url.path.rsplit("/", 1)[1]
        params = request.url.params
        calls.append((request.url.path, dict(params)))
        if operation == "tatsCnctrRatedList":
            assert request.url.path.startswith("/B551011/TatsCnctrRateService/")
            assert params["areaCd"] == "26"
            fixture = FIXTURES / "bigdata" / operation / f'{params["signguCd"]}.json'
        else:
            assert request.url.path.startswith("/B551011/DataLabService/")
            assert params["startYmd"] == params["endYmd"] == "20261128"
            fixture = FIXTURES / "bigdata_visitors" / operation / "busan.json"
        assert params["_type"] == "json"
        assert params["MobileOS"] == "ETC"
        assert params["MobileApp"] == "Tourist"
        return httpx.Response(200, content=fixture.read_bytes())

    settings = Settings(tmp_path, "fixture-key")
    with PublicApi(settings, transport=httpx.MockTransport(reply)) as api:
        collect_forecasts(api, ["26350", "26380"])
        collect_visitors(api, date(2026, 11, 28), date(2026, 11, 28))
        collect_forecasts(api, ["26350", "26380"])
    assert len(calls) == 4


def test_collect_rejects_invalid_or_jeju_district(tmp_path):
    def forbidden(request):
        pytest.fail("invalid district contacted the network")

    with PublicApi(Settings(tmp_path, "fixture-key"), transport=httpx.MockTransport(forbidden)) as api:
        for code in ("6", "50110"):
            with pytest.raises(ValueError):
                collect_forecasts(api, [code])


def test_cli_normalizes_forecasts_from_fixtures(tmp_path):
    normalize_attractions(FIXTURES / "tourapi", tmp_path / "normalized")
    response = CliRunner().invoke(app, [
        "normalize", "crowd", "--data-dir", str(tmp_path), "--raw-dir", str(FIXTURES / "bigdata"),
    ])
    assert response.exit_code == 0, response.output
    assert "written=150" in response.output
