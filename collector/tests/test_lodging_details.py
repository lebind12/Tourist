import json
from pathlib import Path

import httpx
from typer.testing import CliRunner

from tourist_collector import cli
from tourist_collector.config import Settings
from tourist_collector.normalize.attractions import write_jsonl
from tourist_collector.quota import QuotaLedger

FIXTURES = Path(__file__).parent / "fixtures/tourapi/real"


def test_real_lodging_details_are_normalized_and_loaded(db_settings, tmp_path, monkeypatch):
    runner = CliRunner()
    args = ["--data-dir", str(tmp_path)]
    result = runner.invoke(cli.app, ["normalize", "lodgings", "--raw-dir", str(FIXTURES), *args])
    assert result.exit_code == 0, (result.output, result.exception)
    result = runner.invoke(cli.app, ["normalize", "lodging-details", "--raw-dir", str(FIXTURES), *args])
    assert result.exit_code == 0, (result.output, result.exception)
    rows = [json.loads(line) for line in (tmp_path / "normalized/lodging_details.jsonl").read_text().splitlines()]
    assert {row["source_id"] for row in rows} == {"2818890", "2754601"}
    monkeypatch.setattr(cli.DbSettings, "load", lambda: db_settings)
    result = runner.invoke(cli.app, ["load", "lodging", *args])
    assert result.exit_code == 0, (result.output, result.exception)
    with db_settings.connect("lodging") as conn:
        grand, pet = conn.execute(
            "SELECT checkin_time::text, checkout_time::text, room_info, image_urls"
            " FROM lodging.lodging WHERE source_id IN ('2818890', '2754601') ORDER BY source_id DESC"
        ).fetchall()
    assert grand[:2] == ("15:00:00", "11:00:00")
    assert any("330실" in info for info in grand[2])
    assert len(pet[3]) >= 2


def test_lodging_detail_collection_resumes_a_paginated_room_list(tmp_path, monkeypatch):

    write_jsonl(tmp_path / "normalized/lodgings.jsonl", [
        {"source": "tourapi", "source_id": "2818890"},
        {"source": "license", "source_id": "skip"},
    ])
    calls = []
    original = cli.PublicApi
    ledger = QuotaLedger(tmp_path / "state/quota.json", {"tourapi": 3})

    def reply(request):
        operation = request.url.path.rsplit("/", 1)[-1]
        params = request.url.params
        assert params["contentId"] == "2818890"
        page = int(params.get("pageNo", "1"))
        calls.append((operation, page))
        rooms = operation == "detailInfo2"
        body = {"totalCount": 2 if rooms else 1, "numOfRows": 1, "items": {"item": [{"contentid": "2818890"}]}}
        return httpx.Response(200, json={"response": {"header": {"resultCode": "0000"}, "body": body}})

    monkeypatch.setattr(cli.Settings, "load", lambda root: Settings(root, "fixture-key"))
    monkeypatch.setattr(cli, "PublicApi",
                        lambda settings: original(settings, ledger=ledger, transport=httpx.MockTransport(reply)))
    args = ["collect", "lodging-details", "--data-dir", str(tmp_path)]
    runner = CliRunner()
    first = runner.invoke(cli.app, args)
    assert first.exit_code == 75, (first.output, first.exception)
    ledger = QuotaLedger(ledger.path, {"tourapi": 20})
    second = runner.invoke(cli.app, args)
    assert second.exit_code == 0, (second.output, second.exception)
    assert sorted(calls) == [
        ("detailCommon2", 1), ("detailImage2", 1), ("detailInfo2", 1), ("detailInfo2", 2), ("detailIntro2", 1),
    ]
