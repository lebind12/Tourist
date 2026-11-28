import gzip
from datetime import date

import httpx
import pytest

from tourist_collector.config import Settings
from tourist_collector.http import PublicApi, PublicApiError
from tourist_collector.quota import Checkpoint, QuotaLedger, QuotaPaused

KEY = "fixture+key/="


def test_cache_masks_secrets_and_refreshes(tmp_path, caplog):
    calls = []

    def reply(request):
        calls.append(dict(request.url.params))
        return httpx.Response(200, json={
            "response": {"header": {"resultCode": "0000"}, "body": {
                "url": str(request.url), "echo": KEY,
            }},
        })

    settings = Settings(tmp_path, KEY)
    with caplog.at_level("DEBUG"), PublicApi(settings, transport=httpx.MockTransport(reply)) as api:
        first = api.get("tourapi", "areaCode2", {"pageNo": 1, "areaCode": 6})
        assert api.get("tourapi", "areaCode2", {"areaCode": 6, "pageNo": 1}) == first
        assert len(calls) == 1
        api.get("tourapi", "areaCode2", {"pageNo": 1, "areaCode": 6}, refresh=True)

    assert calls[0] == {
        "_type": "json", "MobileOS": "ETC", "MobileApp": "Tourist",
        "pageNo": "1", "areaCode": "6", "serviceKey": KEY,
    }
    [path] = (tmp_path / "raw/tourapi/areaCode2").glob("*.json.gz")
    contents = gzip.decompress(path.read_bytes()).decode()
    for form in (KEY, "fixture%2Bkey%2F%3D"):
        assert form not in contents
        assert form not in caplog.text
    assert "serviceKey=***" in contents
    assert len(calls) == 2


@pytest.mark.parametrize("variant", ["json", "xml", "transport"])
def test_errors_never_expose_keys(tmp_path, variant, caplog):
    def reply(request):
        if variant == "transport":
            raise httpx.ConnectError(str(request.url), request=request)
        if variant == "xml":
            return httpx.Response(200, text=(
                f"<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>30</returnReasonCode>"
                f"<errMsg>{KEY}</errMsg></cmmMsgHeader></OpenAPI_ServiceResponse>"
            ))
        return httpx.Response(200, json={
            "response": {"header": {"resultCode": "30", "resultMsg": KEY}},
        })

    with caplog.at_level("DEBUG"), PublicApi(
        Settings(tmp_path, KEY), transport=httpx.MockTransport(reply), sleep=lambda _: None,
    ) as api, pytest.raises(PublicApiError) as caught:
        api.get("tourapi", "detailCommon2")

    for output in (str(caught.value), caplog.text):
        assert KEY not in output
        assert "fixture%2Bkey%2F%3D" not in output
    assert caught.value.__context__ is None
    assert "serviceKey=***" in str(caught.value)
    assert not list(tmp_path.rglob("*.json.gz"))


def test_retries_every_attempt_is_counted(tmp_path):
    waits = []
    attempts = iter([503, 502, 504, 200])

    def reply(request):
        return httpx.Response(next(attempts), json={"response": {"header": {"resultCode": "0000"}}})

    day = date(2026, 11, 29)
    ledger = QuotaLedger(tmp_path / "state/quota.json", {"tourapi": 10}, today=lambda: day)
    with PublicApi(Settings(tmp_path, KEY), ledger=ledger,
                   transport=httpx.MockTransport(reply), sleep=waits.append) as api:
        api.get("tourapi", "areaCode2", checkpoint=Checkpoint("areas", 1, []))
    assert waits == [1, 2, 4]
    assert ledger.used("tourapi", day) == 4


def test_missing_key_can_use_cache(tmp_path):
    settings = Settings(tmp_path, KEY)
    data = {"response": {"header": {"resultCode": "0000"}}}
    with PublicApi(settings, transport=httpx.MockTransport(
        lambda request: httpx.Response(200, json=data),
    )) as api:
        api.get("tourapi", "areaCode2")

    def network_forbidden(request):
        pytest.fail("cache replay contacted the network")

    with PublicApi(
        Settings(tmp_path), transport=httpx.MockTransport(network_forbidden),
    ) as api:
        assert api.get("tourapi", "areaCode2") == data
        with pytest.raises(PublicApiError, match="DATA_GO_KR_SERVICE_KEY"):
            api.get("tourapi", "detailCommon2")


@pytest.mark.parametrize(("limit", "expected_calls"), [(1, 0), (10, 1)])
def test_direct_request_pauses_without_persisting_an_empty_checkpoint(tmp_path, limit, expected_calls):
    day = date(2026, 11, 29)
    ledger = QuotaLedger(tmp_path / "state/quota.json", {"tourapi": limit}, today=lambda: day)
    calls = []

    def reply(request):
        calls.append(request)
        return httpx.Response(429)

    with (
        PublicApi(Settings(tmp_path, KEY), ledger=ledger, transport=httpx.MockTransport(reply)) as api,
        pytest.raises(QuotaPaused) as failure,
    ):
        api.get("tourapi", "areaCode2", {"pageNo": 2})
    assert "resume" not in str(failure.value)
    assert ledger.used("tourapi", day) == len(calls) == expected_calls
    assert ledger.checkpoint("tourapi", "tourapi areaCode2") is None
