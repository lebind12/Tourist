from datetime import date, timedelta
from pathlib import Path

import httpx
from test_load import ATTRACTION, TIMETABLE, seed_files
from typer.testing import CliRunner

from tourist_collector import cli, daily
from tourist_collector.config import Settings
from tourist_collector.http import PublicApi
from tourist_collector.load.lodging import load_lodging
from tourist_collector.load.member import load_member
from tourist_collector.load.transport import load_transport
from tourist_collector.normalize.attractions import write_jsonl

START = date(2026, 11, 27)


def use_db(monkeypatch, db_settings):
    monkeypatch.setattr(cli, "DbSettings", type("TestSettings", (), {"load": lambda: db_settings, "for_test": lambda: db_settings}))


def run(*args):
    result = CliRunner().invoke(cli.app, args)
    assert result.exit_code == 0, (result.output, result.exception)
    return result.output


def test_roll_adds_only_missing_dates_and_preserves_held_and_sold_inventory(db_settings, tmp_path, monkeypatch):
    seed_files(tmp_path)
    write_jsonl(tmp_path / "timetables.jsonl", [TIMETABLE, {**TIMETABLE, "number": "00002"}])
    with db_settings.connect("lodging") as conn:
        load_lodging(conn, tmp_path)
    with db_settings.connect("transport") as conn:
        load_transport(conn, tmp_path)
    use_db(monkeypatch, db_settings)
    run("generate", "--on", START.isoformat())

    with db_settings.connect("lodging") as conn:
        first, second = [row[0] for row in conn.execute("SELECT id FROM lodging.room_type ORDER BY id LIMIT 2")]
        conn.execute("UPDATE lodging.room_inventory SET sold = 1 WHERE date = %s AND room_type_id = %s",
                     (START, first))
        conn.execute("UPDATE lodging.room_inventory SET held = 1 WHERE date = %s AND room_type_id = %s",
                     (START, second))
    with db_settings.connect("transport") as conn:
        trip_id, deleted = [row[0] for row in conn.execute(
            "SELECT id FROM transport.trip WHERE service_date = %s ORDER BY id", (START,),
        )]
        conn.execute("""UPDATE transport.seat_inventory SET status = CASE seat_no WHEN '1A' THEN 'held' ELSE 'sold' END
                     WHERE trip_id = %s AND car_no = 1 AND seat_no IN ('1A', '1B')""", (trip_id,))

    day = START + timedelta(days=1)
    first_output = run("daily", "roll", "--on", day.isoformat())
    assert "new_room_dates=6" in first_output and "new_trips=2" in first_output
    assert "past_room_held=1" in first_output and "past_room_sold=1" in first_output
    assert "past_seat_held=1" in first_output and "past_seat_sold=1" in first_output
    repeat_output = run("daily", "roll", "--on", day.isoformat())
    assert "new_room_dates=0" in repeat_output and "new_trips=0" in repeat_output

    with db_settings.connect("lodging") as conn:
        assert conn.execute("SELECT held, sold FROM lodging.room_inventory WHERE date = %s ORDER BY room_type_id",
                            (START,)).fetchall() == [(0, 1), (1, 0)]
        assert conn.execute("SELECT count(*) FROM lodging.room_rate WHERE date = %s", (START,)).fetchone() == (2,)
        assert conn.execute("SELECT max(date), count(*) FROM lodging.room_inventory WHERE date >= %s",
                            (day,)).fetchone() == (day + timedelta(days=59), 360)
    with db_settings.connect("transport") as conn:
        assert conn.execute("SELECT id FROM transport.trip WHERE service_date = %s", (START,)).fetchall() == [
            (trip_id,),
        ]
        assert conn.execute("SELECT status FROM transport.seat_inventory WHERE trip_id = %s ORDER BY seat_no",
                            (trip_id,)).fetchall() == [("held",), ("sold",)]
        assert conn.execute("SELECT count(*) FROM transport.seat_inventory WHERE trip_id = %s",
                            (deleted,)).fetchone() == (0,)


def test_daily_festival_updates_only_ongoing_events_and_crowd_replaces_snapshot(db_settings, tmp_path, monkeypatch):
    root = tmp_path / "normalized"
    seed_files(root)
    ongoing = {**ATTRACTION, "source_id": "3360113", "name": "축제 표본",
               "start_date": "2026-11-28", "end_date": "2026-11-30"}
    expired = {**ongoing, "source_id": "old", "name": "종료된 축제",
               "start_date": "2026-11-22", "end_date": "2026-11-27"}
    write_jsonl(root / "festivals.jsonl", [ongoing, expired])
    with db_settings.connect("member") as conn:
        load_member(conn, root)

    write_jsonl(root / "festivals.jsonl", [{**ongoing, "name": "축제 갱신"}, {**expired, "name": "변경 시도"}])
    write_jsonl(root / "crowd_forecast.jsonl", [{"source_id": "126081", "date": "2026-11-30", "rate": 64}])
    use_db(monkeypatch, db_settings)
    arguments = ["--from-normalized", "--on", "2026-11-29", "--data-dir", str(tmp_path)]
    for _ in range(2):
        run("daily", "festival", *arguments)
        run("daily", "crowd", *arguments)
    with db_settings.connect("member") as conn:
        assert conn.execute("SELECT name FROM member.festival ORDER BY source_id").fetchall() == [
            ("축제 갱신",), ("종료된 축제",),
        ]
        assert conn.execute("SELECT date, rate FROM member.crowd_forecast").fetchall() == [
            (date(2026, 11, 30), 64),
        ]


def test_daily_crowd_waits_for_a_complete_provider_snapshot(db_settings, tmp_path, monkeypatch):
    root = tmp_path / "normalized"
    seed_files(root)
    legacy = {**ATTRACTION, "source_id": "legacy", "name": "구코드 표본",
              "area_code": "6", "sigungu_code": "10", "address": "부산광역시 사하구"}
    write_jsonl(root / "attractions.jsonl", [ATTRACTION, legacy])
    write_jsonl(root / "crowd_forecast.jsonl", [
        {"source_id": "126081", "date": "2026-11-29", "rate": 74.2},
        {"source_id": "legacy", "date": "2026-11-29", "rate": 82},
    ])
    with db_settings.connect("member") as conn:
        load_member(conn, root)

    fixture = Path(__file__).parent / "fixtures/bigdata/tatsCnctrRatedList/26350.json"
    calls = []

    def reply(request):
        calls.append(request.url.params["signguCd"])
        if len(calls) == 1:
            return httpx.Response(429)
        return httpx.Response(200, content=fixture.read_bytes())

    def make_api(settings, *, ledger):
        assert ledger.path == tmp_path / "state/quota.json"
        test_settings = Settings(settings.data_dir, "fixture-key", settings.limits)
        return PublicApi(test_settings, ledger=ledger, transport=httpx.MockTransport(reply))

    use_db(monkeypatch, db_settings)
    monkeypatch.setattr(daily, "PublicApi", make_api)
    args = ["daily", "crowd", "--on", "2026-11-29", "--data-dir", str(tmp_path)]
    result = CliRunner().invoke(cli.app, args)
    assert result.exit_code == 75
    with db_settings.connect("member") as conn:
        assert conn.execute("SELECT rate::text FROM member.crowd_forecast ORDER BY rate").fetchall() == [
            ("74.2",), ("82",),
        ]
    for _ in range(2):
        assert "forecasts=30" in run(*args)
    assert calls == ["26350", "26350"]
    with db_settings.connect("member") as conn:
        assert conn.execute("SELECT count(*) FROM member.crowd_forecast").fetchone() == (31,)


def test_daily_festival_fetches_mainland_and_details_for_ongoing_events(db_settings, tmp_path, monkeypatch):
    use_db(monkeypatch, db_settings)
    fixtures = Path(__file__).parent / "fixtures/tourapi"
    calls = []

    def reply(request):
        operation = request.url.path.rsplit("/", 1)[-1]
        params = request.url.params
        calls.append((operation, params.get("lDongRegnCd"), params.get("contentId")))
        if operation == "ldongCode2":
            return httpx.Response(200, content=(fixtures / "ldongCode2/areas.json").read_bytes())
        if operation == "searchFestival2":
            return httpx.Response(200, content=(fixtures / "searchFestival2/festivals.json").read_bytes())
        return httpx.Response(200, json={"response": {"header": {"resultCode": "0000"}}})

    def make_api(settings, *, ledger):
        test_settings = Settings(settings.data_dir, "fixture-key", settings.limits)
        return PublicApi(test_settings, ledger=ledger, transport=httpx.MockTransport(reply))

    monkeypatch.setattr(daily, "PublicApi", make_api)
    args = ["daily", "festival", "--on", "2026-11-29", "--data-dir", str(tmp_path)]
    for _ in range(2):
        assert "festivals=2" in run(*args)
    assert calls == [
        ("ldongCode2", None, None),
        ("searchFestival2", "26", None),
        ("detailCommon2", None, "2001"),
        ("detailCommon2", None, "2002"),
    ]
