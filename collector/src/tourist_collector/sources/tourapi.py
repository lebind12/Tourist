import gzip
import hashlib
import json
import logging
from collections.abc import Callable, Iterable, Iterator
from datetime import date
from pathlib import Path

from ..http import PublicApi, quota_group
from ..quota import Checkpoint

ATTRACTION_TYPES = ("12", "14", "28")
PAGE_SIZE = 100
LOGGER = logging.getLogger(__name__)


def response_items(payload: dict) -> list[dict]:
    body = payload.get("response", payload).get("body") or {}
    items = body.get("items") or {}
    if not isinstance(items, dict):
        return []
    rows = items.get("item") or []
    return [rows] if isinstance(rows, dict) else rows


def response_records(root: Path, operation: str) -> Iterator[tuple[dict, dict]]:
    directory = root / operation
    if not directory.is_dir():
        return
    for path in sorted(directory.iterdir()):
        if path.name.endswith(".json.gz"):
            raw = gzip.decompress(path.read_bytes())
        elif path.suffix == ".json" and not path.name.endswith(".request.json"):
            raw = path.read_bytes()
        else:
            continue
        name = path.name.removesuffix(".gz").removesuffix(".json")
        meta = path.with_name(f"{name}.request.json")
        params = json.loads(meta.read_bytes()) if meta.is_file() else {}
        yield params, json.loads(raw)


def operation_rows(root: Path, operation: str) -> Iterator[dict]:
    for _, page in response_records(root, operation):
        yield from response_items(page)


def page_job(operation: str, **params) -> dict:
    return {"operation": operation, "params": {"numOfRows": PAGE_SIZE, "pageNo": 1, **params}}


def next_page(job: dict, payload: dict) -> dict | None:
    body = payload.get("response", payload).get("body") or {}
    params = job["params"]
    page = int(params.get("pageNo", 1))
    total = int(body.get("totalCount") or 0)
    size = int(body.get("numOfRows") or params.get("numOfRows") or 0)
    if page == 1 and len(response_items(payload)) >= total:
        return None
    if size and page * size < total:
        return {**job, "params": {**params, "pageNo": page + 1}}
    return None


def collect_pages(api: PublicApi, source: str, command: str, initial: list[dict], *,
                  refresh: bool = False, record_request: bool = False,
                  input_digest: str | None = None,
                  initial_context: dict[str, str] | None = None,
                  expand: Callable[[dict, dict], Iterable[dict]] | None = None) -> None:
    quota_source = quota_group(source)
    cursor = api.ledger.checkpoint(quota_source, command)
    digest = hashlib.sha256(json.dumps([initial, input_digest], sort_keys=True).encode()).hexdigest()
    if cursor is not None and cursor.input_digest == digest:
        jobs, reuse_cache = cursor.remaining, cursor.reuse_cache
        if refresh and reuse_cache:
            LOGGER.warning("%s is resuming with cached responses (--refresh is ignored)", command)
    else:
        jobs = [{**job, **(initial_context or {})} for job in initial]
        reuse_cache = cursor is not None
        if reuse_cache:
            LOGGER.warning(
                "%s inputs changed since the checkpoint; restarting with cached responses"
                " (--refresh is ignored)",
                command,
            )
            api.ledger.clear_checkpoint(quota_source, command)
    queued = {json.dumps(job, sort_keys=True) for job in jobs}
    while jobs:
        job = jobs[0]
        params = job["params"]
        payload = api.get(
            source, job["operation"], params, refresh=refresh and not reuse_cache,
            record_request=record_request,
            checkpoint=Checkpoint(command, params.get("pageNo", 1), jobs, digest, reuse_cache),
        )
        jobs.pop(0)
        following_page = next_page(job, payload)
        if following_page is not None:
            jobs.insert(0, following_page)
        if expand:
            for extra in expand(job, payload):
                identity = json.dumps(extra, sort_keys=True)
                if identity not in queued:
                    queued.add(identity)
                    jobs.append(extra)
    api.ledger.clear_checkpoint(quota_source, command)


def collect_tourapi(api: PublicApi, day: date, *, refresh: bool = False,
                    legacy_codes: bool = False, lodgings_only: bool = False) -> None:
    code_operation = "areaCode2" if legacy_codes else "ldongCode2"
    area_parameter = "areaCode" if legacy_codes else "lDongRegnCd"
    jeju = "39" if legacy_codes else "50"
    code_params = {} if legacy_codes else {"lDongListYn": "N"}

    def expand(job: dict, payload: dict) -> Iterator[dict]:
        operation = job["operation"]
        params = job["params"]
        for row in response_items(payload):
            if operation == code_operation and area_parameter not in params:
                area = str(row["code"])
                if area == jeju:
                    continue
                area_filter = {area_parameter: area}
                if lodgings_only:
                    yield page_job("areaBasedList2", **area_filter, contentTypeId="32")
                    continue
                yield page_job(code_operation, **code_params, **area_filter)
                for kind in ATTRACTION_TYPES:
                    yield page_job("areaBasedList2", **area_filter, contentTypeId=kind)
                yield page_job("searchFestival2", **area_filter, eventStartDate=job["event_start_date"])
            elif (
                not lodgings_only
                and operation in {"areaBasedList2", "searchFestival2"}
                and row.get("contentid")
                and str(row.get("areacode")) != "39"
                and str(row.get("lDongRegnCd")) != "50"
            ):
                yield {"operation": "detailCommon2", "params": {"contentId": str(row["contentid"])}}

    root = page_job(code_operation, **code_params)
    initial_context = None if lodgings_only else {"event_start_date": day.strftime("%Y%m%d")}
    command = "collect tourapi-lodgings" if lodgings_only else "collect tourapi"
    if legacy_codes:
        command += " --legacy-codes"
    collect_pages(
        api, "tourapi", command, [root], refresh=refresh, initial_context=initial_context, expand=expand,
    )


def collect_lodging_details(api: PublicApi, content_ids: Iterable[str], *, refresh: bool = False) -> None:
    jobs = []
    for identifier in sorted(set(content_ids)):
        jobs.extend([
            {"operation": "detailIntro2", "params": {"contentId": identifier, "contentTypeId": "32"}},
            page_job("detailInfo2", contentId=identifier, contentTypeId="32"),
            page_job("detailImage2", contentId=identifier, imageYN="Y", numOfRows=10),
            {"operation": "detailCommon2", "params": {"contentId": identifier}},
        ])
    collect_pages(api, "tourapi", "collect lodging-details", jobs, refresh=refresh)
