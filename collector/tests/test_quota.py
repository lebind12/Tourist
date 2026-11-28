from datetime import date, timedelta

import httpx
import pytest
from typer.testing import CliRunner

from tourist_collector import cli
from tourist_collector.config import Settings
from tourist_collector.http import PublicApi
from tourist_collector.normalize.attractions import write_jsonl
from tourist_collector.quota import Checkpoint, QuotaLedger, QuotaPaused


def test_day_rollover_resumes_without_duplicate_requests(tmp_path):
    day = date(2026, 11, 29)
    path = tmp_path / "state/quota.json"
    calls = []

    def reply(request):
        calls.append(int(request.url.params["pageNo"]))
        return httpx.Response(200, json={"response": {"header": {"resultCode": "0000"}}})

    def collect():
        ledger = QuotaLedger(path, {"tourapi": 10}, today=lambda: day)
        previous = ledger.checkpoint("tourapi", "collect tourapi")
        pages = [previous.page, *previous.remaining] if previous else list(range(1, 13))
        with PublicApi(Settings(tmp_path, "fixture-key"), ledger=ledger,
                       transport=httpx.MockTransport(reply)) as api:
            for index, page in enumerate(pages):
                api.get("tourapi", "areaCode2", {"pageNo": page}, checkpoint=Checkpoint(
                    "collect tourapi", page, pages[index + 1:],
                ))
        ledger.clear_checkpoint("tourapi", "collect tourapi")

    with pytest.raises(QuotaPaused):
        collect()
    assert calls == list(range(1, 10))
    ledger = QuotaLedger(path, {"tourapi": 10}, today=lambda: day)
    assert ledger.checkpoint("tourapi", "collect tourapi") == Checkpoint("collect tourapi", 10, [11, 12])
    assert ledger.used("tourapi", day) == 9

    with pytest.raises(QuotaPaused):
        collect()
    day += timedelta(days=1)
    collect()
    assert calls == list(range(1, 13))
    assert ledger.used("tourapi", day) == 3
    assert ledger.checkpoint("tourapi", "collect tourapi") is None


@pytest.mark.parametrize("from_file", [False, True])
def test_changed_districts_replay_cache_instead_of_resuming_old_queue(tmp_path, monkeypatch, caplog,
                                                               from_file):
    day = date(2026, 11, 29)
    ledger = QuotaLedger(tmp_path / "state/quota.json", {"bigdata": 2}, today=lambda: day)
    calls = []

    def reply(request):
        calls.append(request.url.params["signguCd"])
        return httpx.Response(200, json={"response": {"header": {"resultCode": "0000"}}})

    monkeypatch.setattr(cli, "PublicApi", lambda _: PublicApi(
        Settings(tmp_path, "fixture-key"), ledger=ledger, transport=httpx.MockTransport(reply),
    ))
    runner = CliRunner()

    def run(districts, refresh=False):
        args = ["collect", "bigdata", "--data-dir", str(tmp_path)]
        if from_file:
            write_jsonl(tmp_path / "normalized/attractions.jsonl", [
                {"area_code": value[:2], "sigungu_code": value[2:]} for value in districts
            ])
        else:
            for value in districts:
                args.extend(["--district", value])
        if refresh:
            args.append("--refresh")
        return runner.invoke(cli.app, args)

    assert run(["26350", "26380"]).exit_code == 75
    assert calls == ["26350"]
    assert ledger.checkpoint("bigdata", "collect bigdata").input_digest
    day += timedelta(days=1)
    assert run(["26350", "26410"], refresh=True).exit_code == 0
    assert calls == ["26350", "26410"]
    assert "inputs changed" in caplog.text
    assert "--refresh" in caplog.text and "ignor" in caplog.text
    assert ledger.checkpoint("bigdata", "collect bigdata") is None


QUOTA_XML = (
    "<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>22</returnReasonCode>"
    "</cmmMsgHeader></OpenAPI_ServiceResponse>"
)


@pytest.mark.parametrize("status, body, reason", [
    (429, "", "HTTP 429"),
    (200, QUOTA_XML, "code 22"),
    (403, QUOTA_XML, "code 22"),
])
def test_server_limit_writes_checkpoint_and_cli_exits_75(tmp_path, monkeypatch, status, body, reason):
    day = date(2026, 11, 29)
    ledger = QuotaLedger(tmp_path / "state/quota.json", {"bigdata": 10}, today=lambda: day)
    calls = []

    def reply(request):
        calls.append(request.url.params["signguCd"])
        if len(calls) == 2:
            return httpx.Response(status, text=body)
        return httpx.Response(200, json={"response": {"header": {"resultCode": "0000"}}})

    monkeypatch.setattr(cli, "PublicApi", lambda _: PublicApi(
        Settings(tmp_path, "fixture-key"), ledger=ledger, transport=httpx.MockTransport(reply),
    ))
    runner = CliRunner()
    args = ["collect", "bigdata", "--data-dir", str(tmp_path), "--district", "26350",
            "--district", "26380"]
    result = runner.invoke(cli.app, args)
    assert result.exit_code == 75
    assert reason in result.output
    assert "fixture-key" not in result.output
    assert ledger.used("bigdata", day) == 2
    checkpoint = ledger.checkpoint("bigdata", "collect bigdata")
    assert checkpoint.remaining[0]["params"]["signguCd"] == "26380"
    assert runner.invoke(cli.app, args).exit_code == 0
    assert calls == ["26350", "26380", "26380"]
    assert ledger.checkpoint("bigdata", "collect bigdata") is None
    assert "75" in runner.invoke(cli.app, ["collect", "--help"]).output
