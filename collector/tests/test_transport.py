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
from tourist_collector.normalize.stations import normalize_stations
from tourist_collector.normalize.timetables import normalize_timetables
from tourist_collector.quota import QuotaLedger, QuotaPaused
from tourist_collector.sources.tago_bus import collect_bus
from tourist_collector.sources.tago_rail import collect_rail, load_routes

FIXTURES = Path(__file__).parent / "fixtures"
START = date(2026, 11, 30)


def _coords():
    return [FIXTURES / kind / "coordinates.csv" for kind in ("tago_rail", "tago_bus")]


def test_stations_and_nearest_links(tmp_path):
    normalize_attractions(FIXTURES / "tourapi", tmp_path)
    stats = normalize_stations(FIXTURES, _coords(), tmp_path / "attractions.jsonl", tmp_path)
    assert stats["stations"] == 8
    assert stats["jeju"] == 2
    assert stats["coordinates"] == 1
    stations = list(read_jsonl(tmp_path / "stations.jsonl"))
    assert {row["source"] for row in stations} == {"tago_rail", "tago_bus"}
    assert next(row for row in stations if row["source_id"] == "NAT014445")["city_code"] == "21"
    links = [row for row in read_jsonl(tmp_path / "attraction_stations.jsonl")
             if row["attraction_source_id"] == "1001"]
    assert [(row["kind"], row["station_source_id"]) for row in links] == [
        ("rail", "NAT390001"), ("rail", "NAT390002"), ("bus", "NAEK700"),
    ]
    assert all(0 <= row["distance_m"] <= 30000 for row in links)


def test_timetables_derive_operating_days_from_calendar_responses(tmp_path):
    normalize_attractions(FIXTURES / "tourapi", tmp_path)
    normalize_stations(FIXTURES, _coords(), tmp_path / "attractions.jsonl", tmp_path)
    assert normalize_timetables(FIXTURES, tmp_path / "stations.jsonl", tmp_path, START)["written"] == 2
    rows = {row["kind"]: row for row in read_jsonl(tmp_path / "timetables.jsonl")}
    assert rows["rail"] == {
        "kind": "rail", "train_or_bus_type": "KTX", "number": "101",
        "from_station": "NAT010000", "to_station": "NAT014445",
        "depart_time": "09:00:00", "arrive_time": "11:47:00",
        "base_fare": 59800, "operating_days": [1, 6],
    }
    assert rows["bus"]["number"] == "NAEK010700"
    assert rows["bus"]["depart_time"] == "23:30:00"
    assert rows["bus"]["arrive_time"] == "03:50:00"
    assert rows["bus"]["operating_days"] == [1]
    assert normalize_timetables(
        FIXTURES, tmp_path / "stations.jsonl", tmp_path, START.replace(day=28),
    )["written"] == 2
    refreshed = {row["kind"]: row for row in read_jsonl(tmp_path / "timetables.jsonl")}
    assert refreshed["rail"]["operating_days"] == [1]


def test_normalization_keeps_a_full_day_trip_and_rejects_zero_duration(tmp_path, monkeypatch):
    station_path = tmp_path / "stations.jsonl"
    station_path.write_text(
        '{"kind":"rail","source_id":"from"}\n{"kind":"rail","source_id":"to"}\n',
        encoding="utf-8",
    )
    params = {"depPlandTime": START.isoformat(), "depPlaceId": "from", "arrPlaceId": "to"}
    trip = {"depplandtime": 202611300900, "traingradename": "KTX", "adultcharge": 59800}
    payload = {"response": {"body": {"items": {"item": [
        dict(trip, trainno="zero", arrplandtime=202611300900),
        dict(trip, trainno="full-day", arrplandtime=202612010900),
    ]}}}}
    monkeypatch.setattr("tourist_collector.normalize.timetables.response_records",
                        lambda folder, operation: [(params, payload)] if folder.name == "tago_rail" else [])
    stats = normalize_timetables(tmp_path, station_path, tmp_path, START)
    assert stats == {"written": 1, "invalid": 1}
    row, = read_jsonl(tmp_path / "timetables.jsonl")
    assert row["number"] == "full-day"
    assert row["depart_time"] == row["arrive_time"] == "09:00:00"


def _test_routes(tmp_path):
    p = tmp_path / "routes.yaml"
    p.write_text("""rail:
  서울: [부산]
bus:
  서울경부: [부산]
aliases:
  bus:
    서울경부: [서울고속터미널]
    부산: [부산종합버스터미널]
""")
    return p


def test_collect_tago_uses_ids_and_dates_and_resumes(tmp_path):
    settings = Settings(tmp_path, "fixture-key")
    calls = []
    day = START
    routes = load_routes(_test_routes(tmp_path))

    def reply(request):
        operation = request.url.path.rsplit("/", 1)[1]
        params = request.url.params
        calls.append((operation, tuple(params.items())))
        assert "MobileOS" not in params and "MobileApp" not in params
        is_bus = "/ExpBusInfo/" in request.url.path
        if operation == "GetCtyCodeList":
            path = FIXTURES / "tago_rail" / operation / "cities.json"
        elif operation == "GetCtyAcctoTrainSttnList":
            assert params["cityCode"] != "39"
            path = FIXTURES / "tago_rail" / operation / (
                "busan.json" if params["cityCode"] == "21" else "seoul.json"
            )
        elif operation == "GetExpBusTrminlList":
            path = FIXTURES / "tago_bus" / operation / "terminals.json"
        else:
            dep, arr = ("depTerminalId", "arrTerminalId") if is_bus else ("depPlaceId", "arrPlaceId")
            assert params[dep] != params[arr]
            ids = {"NAEK010", "NAEK700"} if is_bus else {"NAT010000", "NAT014445"}
            assert {params[dep], params[arr]} == ids
            return httpx.Response(200, json={
                "response": {"header": {"resultCode": "00"}, "body": {"items": "", "totalCount": 0}},
            })
        return httpx.Response(200, content=path.read_bytes())

    ledger = QuotaLedger(tmp_path / "state/quota.json", {"tago": 10}, today=lambda: day)
    with PublicApi(settings, ledger=ledger, transport=httpx.MockTransport(reply)) as api:
        with pytest.raises(QuotaPaused):
            collect_rail(api, START, routes)
        assert len(calls) == 9
        day = date(2026, 12, 1)
        collect_rail(api, START, routes)
        day = date(2026, 12, 2)
        with pytest.raises(QuotaPaused):
            collect_bus(api, START, routes)
        day = date(2026, 12, 3)
        collect_bus(api, START, routes)
    assert len(calls) == len(set(calls)) == 32
    metadata = list((tmp_path / "raw/tago_rail/GetStrtpntAlocFndTrainInfo").glob("*.request.json"))
    assert len(metadata) == 14
    assert {json.loads(path.read_bytes())["depPlandTime"] for path in metadata} == {
        "20261130", "20261201", "20261202", "20261203", "20261204", "20261205", "20261206",
    }


def test_transport_cli_normalizes_documented_fixtures(tmp_path):
    normalize_attractions(FIXTURES / "tourapi", tmp_path / "normalized")
    args = ["normalize", "transport", START.isoformat(), "--data-dir", str(tmp_path),
            "--raw-dir", str(FIXTURES)]
    for path in _coords():
        args.extend(["--coordinates", str(path)])
    result = CliRunner().invoke(app, args)
    assert result.exit_code == 0, result.output
    assert "stations=8" in result.output
    assert "written=2" in result.output
