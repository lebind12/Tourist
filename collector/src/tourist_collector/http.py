import gzip
import hashlib
import json
import re
import time
from contextlib import suppress
from urllib.parse import quote, quote_plus
from xml.etree import ElementTree

import httpx

from .config import Settings
from .quota import Checkpoint, QuotaLedger, QuotaPaused, atomic_write, file_lock

BASE_URLS = {
    "bigdata": "https://apis.data.go.kr/B551011/TatsCnctrRateService",
    "bigdata_visitors": "https://apis.data.go.kr/B551011/DataLabService",
    "license": "https://apis.data.go.kr/1741000/lodgings",
    "tourapi": "https://apis.data.go.kr/B551011/KorService2",
    "tago_rail": "https://apis.data.go.kr/1613000/TrainInfo",
    "tago_bus": "https://apis.data.go.kr/1613000/ExpBusInfo",
}
COMMON = {"_type": "json", "MobileOS": "ETC", "MobileApp": "Tourist"}


def quota_group(source: str) -> str:
    if source.startswith("tago_"):
        return "tago"
    if source == "bigdata_visitors":
        return "bigdata"
    return source


class PublicApiError(RuntimeError):
    pass


def mask(text: str, key: str) -> str:
    text = re.sub(r"(serviceKey=)[^&#\s\"<>]*", r"\1***", text, flags=re.IGNORECASE)
    if key:
        for form in {key, quote(key, safe=""), quote_plus(key, safe="")}:
            text = re.sub(re.escape(form), "***", text, flags=re.IGNORECASE)
    return text


def _redact(value, key: str):
    if isinstance(value, dict):
        return {
            mask(name, key): "***" if name.casefold() == "servicekey" else _redact(item, key)
            for name, item in value.items()
        }
    if isinstance(value, list):
        return [_redact(item, key) for item in value]
    if isinstance(value, str):
        return mask(value, key)
    return value


def _decode(response: httpx.Response, source: str) -> dict:
    try:
        payload = response.json()
    except ValueError:
        try:
            root = ElementTree.fromstring(response.content)
        except ElementTree.ParseError:
            raise PublicApiError("invalid response body") from None
        for node in root.iter():
            if node.tag.rsplit("}", 1)[-1] in {"returnReasonCode", "resultCode"}:
                code = (node.text or "").strip()
                break
        else:
            code = "unknown"
        if code == "22":
            raise QuotaPaused("XML response code 22") from None
        raise PublicApiError(f"XML response (code {code})") from None

    if not isinstance(payload, dict):
        raise PublicApiError("invalid JSON response envelope")
    envelope = payload.get("response", payload)
    header = envelope.get("header", {}) if isinstance(envelope, dict) else {}
    code = str(header.get("resultCode", "")) if isinstance(header, dict) else ""
    if code == "22":
        raise QuotaPaused("data API result code 22")
    if code not in ({"0"} if source == "license" else {"0000", "00"}):
        raise PublicApiError(f"data API result code {code or 'missing'}")
    return payload


class PublicApi:
    def __init__(self, settings: Settings, *, transport=None, ledger=None, sleep=time.sleep):
        self.settings = settings
        self.transport = transport if transport is not None else httpx.HTTPTransport()
        self.ledger = ledger if ledger is not None else QuotaLedger(
            settings.data_dir / "state/quota.json", settings.limits,
        )
        self.sleep = sleep

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.transport.close()

    def get(self, source: str, operation: str, params: dict | None = None, *,
            refresh: bool = False, checkpoint: Checkpoint | None = None,
            record_request: bool = False) -> dict:
        if not re.fullmatch(r"[a-zA-Z0-9_]+", operation):
            raise ValueError("Invalid operation name")
        base = BASE_URLS[source]
        if source == "license":
            query = {"returnType": "json"}
        elif source.startswith("tago_"):
            query = {"_type": "json"}
        else:
            query = COMMON.copy()
        for name, value in (params or {}).items():
            if name.casefold() != "servicekey":
                query[name] = str(value)
        key = self.settings.service_key
        digest = hashlib.sha256(json.dumps(query, sort_keys=True).encode()).hexdigest()
        path = self.settings.data_dir / "raw" / source / operation / f"{digest}.json.gz"
        metadata = path.with_name(f"{digest}.request.json")
        with file_lock(path.with_suffix(".lock")):
            if path.is_file() and not refresh:
                if record_request and not metadata.is_file():
                    atomic_write(metadata, json.dumps(_redact(query, key)).encode())
                return json.loads(gzip.decompress(path.read_bytes()))
            if not key:
                raise PublicApiError("DATA_GO_KR_SERVICE_KEY is required for uncached requests")
            group = quota_group(source)
            url = httpx.URL(f"{base}/{operation}", params={**query, "serviceKey": key})
            body = self._request(url, key, group, checkpoint)
            if source == "license":
                from .sources.license import archive_license_response

                body = archive_license_response(body)
            if record_request:
                atomic_write(metadata, json.dumps(_redact(query, key)).encode())
            atomic_write(path, gzip.compress(json.dumps(body, ensure_ascii=False).encode(), mtime=0))
            return body

    def _request(self, url: httpx.URL, key: str, source: str, cursor: Checkpoint | None) -> dict:
        server_limit = None
        for attempt in range(4):
            if attempt:
                self.sleep(2 ** (attempt - 1))
            self.ledger.reserve(source, cursor)
            request = httpx.Request("GET", url, extensions={"timeout": dict.fromkeys(
                ("connect", "read", "write", "pool"), 30.0,
            )})
            retry = False
            # Sending on the transport bypasses HTTPX's INFO log of the full request URL.
            try:
                response = self.transport.handle_request(request)
                try:
                    if response.status_code == 429:
                        raise QuotaPaused("HTTP 429")
                    if response.status_code >= 500:
                        retry = True
                        reason = f"HTTP {response.status_code}"
                    elif response.status_code >= 300:
                        if response.status_code >= 400:
                            response.read()
                            with suppress(PublicApiError):
                                _decode(response, source)
                        reason = f"HTTP {response.status_code}"
                    else:
                        response.read()
                        return _redact(_decode(response, source), key)
                finally:
                    response.close()
            except QuotaPaused as error:
                server_limit = str(error)
                break
            except httpx.RequestError as error:
                retry = True
                reason = type(error).__name__
            except PublicApiError as error:
                reason = str(error)
            if not retry:
                break
        if server_limit:
            message = f"{source} server quota reached ({server_limit})"
            if cursor is not None:
                self.ledger.save_checkpoint(source, cursor)
                message += f"; resume at page {cursor.page}"
            raise QuotaPaused(message)
        raise PublicApiError(f"{mask(str(url), key)}: {mask(reason, key)}")
