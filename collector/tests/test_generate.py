from datetime import date, timedelta
from pathlib import Path

from test_load import TIMETABLE, seed_files
from typer.testing import CliRunner

from tourist_collector import cli
from tourist_collector.generate.calendar import load_holidays
from tourist_collector.generate.rates import nightly_rate
from tourist_collector.generate.rooms import room_types
from tourist_collector.generate.seats import seat_layouts
from tourist_collector.load.lodging import load_lodging
from tourist_collector.load.transport import load_transport
from tourist_collector.normalize.attractions import write_jsonl

START = date(2026, 11, 27)


def test_rate_precedence_and_nearest_thousand():
    holiday = date(2026, 11, 29)
    assert nightly_rate(123_456, START, {holiday}) == 148_000
    assert nightly_rate(123_456, START + timedelta(days=1), {holiday}) == 173_000
    assert nightly_rate(123_456, holiday, {holiday}) == 173_000
    assert nightly_rate(123_456, holiday + timedelta(days=1), {holiday}) == 123_000
    assert nightly_rate(100_500, holiday + timedelta(days=1), set()) == 101_000
    holidays = load_holidays(Path(__file__).parents[1] / "config/holidays.yaml")
    assert {
        date(2026, 5, 1), date(2026, 7, 17), date(2026, 12, 25), date(2027, 1, 1),
        date(2027, 2, 7), date(2027, 5, 3), date(2027, 7, 19),
    } <= holidays


def test_holiday_loading_warns_when_inventory_outlasts_the_calendar(capsys):
    load_holidays(start=date(2027, 12, 15))
    assert "2028-02-12" in capsys.readouterr().err


def test_room_types_are_stable_and_distinguish_lodging_category_and_region():
    for kind, count in (("호텔", 3), ("모텔", 2), ("펜션", 2), ("게스트하우스", 2)):
        result = room_types("tourapi", "126081", kind, "26", "부산광역시 해운대구")
        assert len(result) == count
        assert result == room_types("tourapi", "126081", kind, "26", "부산광역시 해운대구")
        assert all(row.capacity > 0 for row in result)
    hotels = room_types("tourapi", "126081", "호텔", "26", "부산광역시 해운대구")
    assert all(85_000 <= room.base_rate <= 115_000 for room in hotels)
    assert {room.name for room in hotels} == {"스탠더드 더블", "디럭스 트윈", "오션뷰 더블"}
    assert room_types("tourapi", "126081", "호텔", "11", "서울특별시 중구") != hotels


def test_layout_geometry_contains_expected_capacity_and_aisles():
    layouts = seat_layouts()

    def seats(layout):
        return sum(len(row["seats"]) for car in layouts[layout]["cars"] for row in car["rows"])

    assert len(layouts["KTX8_V1"]["cars"]) == 8
    assert {car["class"] for car in layouts["KTX8_V1"]["cars"]} == {"first", "standard"}
    assert seats("BUS_DELUXE28_V1") == 28
    assert seats("BUS_STANDARD45_V1") == 45
    assert seats("RAIL_STANDARD_V1") > 0
    for layout in layouts.values():
        assert layout["direction"] == "forward"
        for car in layout["cars"]:
            numbers = [seat["number"] for row in car["rows"] for seat in row["seats"]]
            assert len(numbers) == len(set(numbers))
            assert any(row["aisle_after"] for row in car["rows"])
            assert any(seat["window"] for row in car["rows"] for seat in row["seats"])


def test_generate_creates_sixty_days_and_preserves_identical_database_state(db_settings, tmp_path, monkeypatch):
    seed_files(tmp_path)
    with db_settings.connect("lodging") as conn:
        load_lodging(conn, tmp_path)
    write_jsonl(tmp_path / "timetables.jsonl", [TIMETABLE])
    with db_settings.connect("transport") as conn:
        load_transport(conn, tmp_path)
    monkeypatch.setattr(cli, "DbSettings", type("TestSettings", (), {"load": lambda: db_settings, "for_test": lambda: db_settings}))

    def snapshot():
        with db_settings.connect("lodging") as conn:
            rooms = conn.execute("""
                SELECT id, base_rate, date, rate, total, held, sold
                FROM lodging.room_type t JOIN lodging.room_rate r ON r.room_type_id = t.id
                JOIN lodging.room_inventory i USING (room_type_id, date) ORDER BY id, date
            """).fetchall()
        with db_settings.connect("transport") as conn:
            trips = conn.execute("""
                SELECT t.id, service_date, class, count(*) FROM transport.trip t
                JOIN transport.seat_inventory s ON s.trip_id = t.id
                WHERE status = 'available' GROUP BY t.id, class ORDER BY t.id, class
            """).fetchall()
        return rooms, trips

    args = ["generate", "--on", START.isoformat()]
    first_run = CliRunner().invoke(cli.app, args)
    assert first_run.exit_code == 0, (first_run.output, first_run.exception)
    assert "lodging 2026-11-27..2026-12-03 committed" in first_run.output
    assert "transport 2027-01-22..2027-01-25 committed" in first_run.output
    rooms, trips = snapshot()
    assert len(rooms) == 6 * 60
    assert {r[2] for r in rooms} == {START + timedelta(days=i) for i in range(60)}
    assert all(5 <= r[4] <= 30 and r[5:] == (0, 0) for r in rooms)
    assert {t[1] for t in trips} == {
        day for i in range(60) if (day := START + timedelta(days=i)).isoweekday() in TIMETABLE["operating_days"]
    }
    assert {t[2:] for t in trips} == {("first", 36), ("standard", 392)}
    repeat = CliRunner().invoke(cli.app, args)
    assert repeat.exit_code == 0, (repeat.output, repeat.exception)
    assert snapshot() == (rooms, trips)
