import gzip
import json
from datetime import date
from pathlib import Path

import httpx
from typer.testing import CliRunner

from tourist_collector import cli
from tourist_collector.config import Settings
from tourist_collector.http import PublicApi
from tourist_collector.normalize.attractions import (
    normalize_attractions,
    read_jsonl,
    write_jsonl,
)
from tourist_collector.normalize.crowd import normalize_crowd
from tourist_collector.normalize.festivals import normalize_festivals
from tourist_collector.normalize.lodgings import normalize_lodgings
from tourist_collector.normalize.timetables import normalize_timetables
from tourist_collector.sources.tago_bus import bus_stations
from tourist_collector.sources.tago_rail import (
    load_routes,
    rail_stations,
    resolve_routes,
)
from tourist_collector.sources.tourapi import (
    next_page,
    operation_rows,
    response_records,
)

FIXTURES = Path(__file__).parent / "fixtures"


def fixture(source):
    return FIXTURES / source / "real"


def test_tourapi_prefers_the_legal_region_pair_and_normalizes_actual_values(tmp_path):
    raw = fixture("tourapi")
    normalize_attractions(raw, tmp_path)
    rows = {x["source_id"]: x for x in read_jsonl(tmp_path / "attractions.jsonl")}
    assert (rows["2946508"]["area_code"], rows["2946508"]["sigungu_code"]) == ("26", "350")
    assert rows["2733473"]["image_url"] is None
    assert rows["126081"]["overview"]
    assert rows["126081"]["themes"] == ["바다", "자연"]
    assert rows["3027953"]["image_url"] is None
    assert {row["content_type"] for row in rows.values()} == {"12", "14", "28"}
    normalize_festivals(raw, tmp_path)
    festivals = {x["source_id"]: x for x in read_jsonl(tmp_path / "festivals.jsonl")}
    assert festivals["3360113"]["overview"]
    assert date.fromisoformat(festivals["3360113"]["start_date"]) <= date.fromisoformat(
        festivals["3360113"]["end_date"],
    )
    normalize_lodgings(raw, tmp_path / "empty", tmp_path)
    stays = {x["source_id"]: x for x in read_jsonl(tmp_path / "lodgings.jsonl")}
    assert stays["2818890"]["type"] == "호텔"
    assert stays["2392458"]["image_url"] is None
    assert (stays["2571959"]["area_code"], stays["2571959"]["sigungu_code"]) == ("26", "380")


def test_recorded_crowd_forecasts_join_by_documented_district_and_verified_alias(tmp_path):
    normalize_attractions(fixture("tourapi"), tmp_path)
    stats = normalize_crowd(fixture("bigdata"), tmp_path / "attractions.jsonl", tmp_path)
    assert stats == {"written": 6, "unmatched": 2}
    rows = list(read_jsonl(tmp_path / "crowd_forecast.jsonl"))
    assert {row["source_id"] for row in rows} == {"126081", "229912"}
    assert {row["date"] for row in rows} == {"2026-11-29", "2026-11-30", "2026-12-01"}


def test_visitor_operations_keep_distinct_fields_and_allow_empty_days():
    raw = fixture("bigdata_visitors")
    [params, empty] = next(
        (params, payload) for params, payload in response_records(raw, "locgoRegnVisitrDDList")
        if payload["response"]["body"]["totalCount"] == 0
    )
    assert next_page({"operation": "locgoRegnVisitrDDList", "params": params}, empty) is None
    regional = next(operation_rows(raw, "metcoRegnVisitrDDList"))
    local = next(operation_rows(raw, "locgoRegnVisitrDDList"))
    assert regional["areaCode"] == "26" and "signguCode" not in regional
    assert local["signguCode"] == "11110" and "areaCode" not in local
    assert float(regional["touNum"]) > 0 and float(local["touNum"]) > 0


def test_lodgings_normalizes_open_api_data_and_excludes_closed_licenses(tmp_path):
    stats = normalize_lodgings(fixture("tourapi"), fixture("license"), tmp_path)
    assert stats["closed"] == 2
    rows = {x["source_id"]: x for x in read_jsonl(tmp_path / "lodgings.jsonl")}
    row = rows["3330000-214-2026-00039"]
    assert (row["source"], row["type"], row["area_code"], row["sigungu_code"]) == (
        "license", "호텔", "26", "350",
    )
    assert 35.15 < row["lat"] < 35.17 and 129.16 < row["lng"] < 129.18


def test_license_request_archives_only_fields_used_for_normalization(tmp_path):
    file = fixture("license") / "info/license-3330000-01.json"
    payload = json.loads(file.read_bytes())
    row = payload["response"]["body"]["items"]["item"][0]
    row["TELNO"] = "private-phone"
    row["REPRESENTATIVE_NAME"] = "private-name"

    def reply(request):
        assert request.url.path == "/1741000/lodgings/info"
        assert request.url.params["returnType"] == "json"
        assert "MobileOS" not in request.url.params
        return httpx.Response(200, json=payload)

    with PublicApi(Settings(tmp_path, "test-fixture-key"), transport=httpx.MockTransport(reply)) as api:
        result = api.get("license", "info", {"cond[OPN_ATMY_GRP_CD::EQ]": "3330000"})
    assert str(result["response"]["header"]["resultCode"]) == "0"
    [path] = (tmp_path / "raw/license/info").glob("*.json.gz")
    archived = gzip.decompress(path.read_bytes()).decode()
    assert "TELNO" not in archived and "private-" not in archived
    assert "test-fixture-key" not in archived


def test_collect_license_command_uses_region_filter_and_replays_cache(tmp_path, monkeypatch):
    file = fixture("license") / "info/license-3330000-01.json"
    response = json.loads(file.read_bytes())
    body = response["response"]["body"]
    body["totalCount"] = len(body["items"]["item"])
    calls = []

    def reply(request):
        calls.append(dict(request.url.params))
        return httpx.Response(200, json=response)

    monkeypatch.setattr(cli, "PublicApi", lambda _: PublicApi(
        Settings(tmp_path, "fixture-license-test"), transport=httpx.MockTransport(reply),
    ))
    args = ["collect", "license-api", "--district", "3330000", "--data-dir", str(tmp_path)]
    for _ in range(2):
        result = CliRunner().invoke(cli.app, args)
        assert result.exit_code == 0, result.output
    [params] = calls
    assert params["cond[OPN_ATMY_GRP_CD::EQ]"] == "3330000"
    assert params["pageNo"] == "1"
    assert not any(key.startswith("cond[SALS") for key in params)


def test_rail_page_can_contain_every_row_despite_a_smaller_reported_size():
    params, body = next(
        (params, body)
        for params, body in response_records(fixture("tago_rail"), "GetStrtpntAlocFndTrainInfo")
        if params.get("trainGradeCode") == "08"
    )
    assert body["response"]["body"]["numOfRows"] == 1
    assert next_page({"operation": "GetStrtpntAlocFndTrainInfo", "params": params}, body) is None
    [first, *_] = list(response_records(fixture("tago_bus"), "GetStrtpntAlocFndExpbusInfo"))
    bus_params, bus_body = first
    following = next_page({"operation": "GetStrtpntAlocFndExpbusInfo", "params": bus_params}, bus_body)
    assert following["params"]["pageNo"] == 2


def test_real_tago_ids_and_times_preserve_leading_zeros_and_observed_weekdays(tmp_path):
    rail, bus = fixture("tago_rail"), fixture("tago_bus")
    stations = list(rail_stations(rail)) + list(bus_stations(bus))
    assert next(x for x in stations if x["name"] == "신해운대")["source_id"] == "NAT750189"
    assert not any("lat" in row or "lng" in row for row in stations)
    pairs, _ = resolve_routes(load_routes(), "bus", [x for x in stations if x["kind"] == "bus"])
    assert ("NAEK010", "NAEK700") in pairs
    routes = {"bus": {"센트럴시티": ["부산"], "동서울": ["부산"]},
              "aliases": load_routes()["aliases"]}
    pairs, missing = resolve_routes(routes, "bus", [x for x in stations if x["kind"] == "bus"])
    assert not missing
    assert ("NAEK020", "NAEK700") in pairs and ("NAEK030", "NAEK700") in pairs

    for kind, source in (("rail", rail), ("bus", bus)):
        (tmp_path / f"tago_{kind}").symlink_to(source, target_is_directory=True)
    write_jsonl(tmp_path / "stations.jsonl", stations)
    stats = normalize_timetables(tmp_path, tmp_path / "stations.jsonl", tmp_path, date(2026, 11, 30))
    assert "invalid" not in stats
    rows = {row["number"]: row for row in read_jsonl(tmp_path / "timetables.jsonl")}
    assert rows["00001"]["operating_days"] == [1, 2]
    assert rows["NAEK010700"]["kind"] == "bus"
