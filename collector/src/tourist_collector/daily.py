from dataclasses import replace
from datetime import date, timedelta
from pathlib import Path

from .config import Settings
from .http import PublicApi
from .load.db import DbSettings
from .load.member import attraction_ids, load_crowd, load_festivals
from .normalize.attractions import read_jsonl
from .normalize.crowd import normalize_crowd, statutory_district
from .normalize.festivals import normalize_festivals
from .quota import QuotaLedger
from .sources.bigdata import FORECAST_OPERATION
from .sources.tourapi import collect_pages, page_job, response_items


def _snapshot(data_dir: Path, name: str, day: date) -> tuple[Settings, QuotaLedger]:
    settings = Settings.load(data_dir)
    ledger = QuotaLedger(data_dir / "state/quota.json", settings.limits)
    return replace(settings, data_dir=data_dir / "daily" / name / day.isoformat()), ledger


def _fresh_festivals(data_dir: Path, day: date) -> Path:
    settings, ledger = _snapshot(data_dir, "festival", day)
    root = {**page_job("ldongCode2", lDongListYn="N"), "day": day.isoformat()}
    start = (day - timedelta(days=365)).strftime("%Y%m%d")

    def expand(job: dict, payload: dict):
        for row in response_items(payload):
            if job["operation"] == "ldongCode2":
                if str(row["code"]) != "50":
                    yield page_job("searchFestival2", lDongRegnCd=str(row["code"]), eventStartDate=start)
            elif job["operation"] == "searchFestival2" and row.get("contentid"):
                if str(row.get("areacode")) == "39" or str(row.get("lDongRegnCd")) == "50":
                    continue
                try:
                    first = date.fromisoformat(row["eventstartdate"])
                    last = date.fromisoformat(row["eventenddate"])
                except (ValueError, TypeError, KeyError):
                    continue
                if first <= day <= last:
                    yield {"operation": "detailCommon2", "params": {"contentId": str(row["contentid"])}}

    with PublicApi(settings, ledger=ledger) as api:
        collect_pages(api, "tourapi", "daily festival", [root], expand=expand)
    output = settings.data_dir / "normalized"
    normalize_festivals(settings.data_dir / "raw/tourapi", output)
    return output / "festivals.jsonl"


def _fresh_crowd(data_dir: Path, day: date, attractions: Path) -> Path:
    settings, ledger = _snapshot(data_dir, "crowd", day)
    districts = sorted({
        code for row in read_jsonl(attractions)
        if (code := statutory_district(row)) and not code.startswith("50")
    })
    if not districts:
        raise ValueError("Daily crowd requires attractions with statutory district codes")
    jobs = [{**page_job(FORECAST_OPERATION, areaCd=code[:2], signguCd=code), "day": day.isoformat()}
            for code in districts]
    with PublicApi(settings, ledger=ledger) as api:
        collect_pages(api, "bigdata", "daily crowd", jobs)
    output = settings.data_dir / "normalized"
    normalize_crowd(settings.data_dir / "raw/bigdata", attractions, output)
    return output / "crowd_forecast.jsonl"


def update_festivals(db: DbSettings, data_dir: Path, day: date, *, from_normalized: bool) -> dict[str, int]:
    source = data_dir / "normalized/festivals.jsonl" if from_normalized else _fresh_festivals(data_dir, day)
    with db.connect("member") as conn:
        conn.execute("SELECT pg_advisory_xact_lock(7408, 3)")
        updated = load_festivals(conn, read_jsonl(source), attraction_ids(conn), active_on=day)
    return {"festivals": updated}


def update_crowd(db: DbSettings, data_dir: Path, day: date, *, from_normalized: bool) -> dict[str, int]:
    attractions = data_dir / "normalized/attractions.jsonl"
    source = data_dir / "normalized/crowd_forecast.jsonl" if from_normalized else _fresh_crowd(data_dir, day, attractions)
    last = day + timedelta(days=29)
    with db.connect("member") as conn:
        conn.execute("SELECT pg_advisory_xact_lock(7408, 3)")
        ids = attraction_ids(conn)
        inputs = {(row["source"], row["source_id"]): row for row in read_jsonl(attractions)}
        scope = {
            key for key, row in inputs.items()
            if from_normalized or ((code := statutory_district(row)) and not code.startswith("50"))
        }
        forecasts = []
        for row in read_jsonl(source):
            identity = (row.get("attraction_source", row.get("source", "tourapi")), row["source_id"])
            if identity not in inputs:
                raise ValueError("Forecast contains an attraction outside its input snapshot")
            if day <= date.fromisoformat(row["date"]) <= last:
                scope.add(identity)
                forecasts.append(row)
        conn.execute("DELETE FROM member.crowd_forecast WHERE attraction_id = ANY(%s)",
                     ([ids[key] for key in sorted(scope)],))
        updated = load_crowd(conn, forecasts, ids)
    return {"forecasts": updated}
