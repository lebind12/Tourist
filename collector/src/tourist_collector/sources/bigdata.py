from collections.abc import Iterable
from datetime import date

from ..http import PublicApi
from .tourapi import collect_pages, page_job

FORECAST_OPERATION = "tatsCnctrRatedList"
VISITOR_OPERATIONS = ("metcoRegnVisitrDDList", "locgoRegnVisitrDDList")


def collect_forecasts(api: PublicApi, districts: Iterable[str], *, refresh: bool = False,
                      input_digest: str | None = None) -> None:
    district_codes = sorted(set(districts))
    if not district_codes:
        raise ValueError("Provide at least one non-Jeju statutory district code")
    jobs = []
    for code in district_codes:
        if len(code) != 5 or not code.isascii() or not code.isdecimal() or code.startswith("50"):
            raise ValueError(f"Expected a non-Jeju five-digit statutory district code: {code}")
        jobs.append(page_job(FORECAST_OPERATION, areaCd=code[:2], signguCd=code))
    collect_pages(api, "bigdata", "collect bigdata", jobs, refresh=refresh, input_digest=input_digest)


def collect_visitors(api: PublicApi, start: date, end: date, *, refresh: bool = False) -> None:
    if start > end:
        raise ValueError("Visitor period ends before it starts")
    jobs = [page_job(operation, startYmd=start.strftime("%Y%m%d"), endYmd=end.strftime("%Y%m%d"))
            for operation in VISITOR_OPERATIONS]
    collect_pages(api, "bigdata_visitors", "collect bigdata-visitors", jobs, refresh=refresh)
