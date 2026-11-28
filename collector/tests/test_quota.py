from datetime import date, timedelta

import httpx
import pytest

from tourist_collector.config import Settings
from tourist_collector.http import PublicApi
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
