import json

import psycopg
import pytest
from psycopg import sql
from typer.testing import CliRunner

from tourist_collector import cli
from tourist_collector.load.db import DbSettings
from tourist_collector.normalize.attractions import write_jsonl


@pytest.mark.parametrize(("suffix", "username"), (("", "member_app"), ("testproject", "member_app.testproject")))
def test_connection_selects_the_local_or_pooler_role(postgres_port, monkeypatch, suffix, username):
    for key, value in {
        "TOURIST_PG_HOST": "127.0.0.1",
        "TOURIST_PG_PORT": str(postgres_port),
        "TOURIST_PG_DATABASE": "tourist",
        "TOURIST_DB_ROLE_SUFFIX": suffix,
        "MEMBER_APP_PASSWORD": "test-member",
    }.items():
        monkeypatch.setenv(key, value)

    if suffix:
        with psycopg.connect(host="127.0.0.1", port=postgres_port, dbname="tourist",
                             user="postgres", password="test-postgres", connect_timeout=5) as admin:
            admin.execute(sql.SQL("CREATE ROLE {} LOGIN PASSWORD 'test-member'").format(sql.Identifier(username)))

    with DbSettings.load().connect("member") as connection:
        assert connection.execute("SELECT current_user").fetchone() == (username,)


ATTRACTION = {
    "source": "tourapi", "source_id": "126081", "content_type": "12", "name": "해운대해수욕장",
    "area_code": "26", "sigungu_code": "350", "address": "부산광역시 해운대구",
    "lat": 35.158698, "lng": 129.160384, "image_url": None, "overview": "해변",
    "cat1": "NA", "cat2": "NA02", "cat3": "NA020900", "themes": ["바다", "자연"],
}
LODGING = {
    "source": "tourapi", "source_id": "2818890", "name": "호텔 표본", "type": "호텔",
    "area_code": "26", "sigungu_code": "350", "address": "부산광역시 해운대구",
    "lat": 35.158698, "lng": 129.160384, "image_url": "https://example.test/main.jpg",
}
TIMETABLE = {
    "kind": "rail", "train_or_bus_type": "KTX", "number": "00001",
    "from_station": "NAT010000", "to_station": "NAT014445",
    "depart_time": "05:13:00", "arrive_time": "07:50:00", "base_fare": 54400,
    "operating_days": [1, 2, 5, 6],
}


def seed_files(root):
    rows = {
        "attractions": [ATTRACTION],
        "festivals": [{**ATTRACTION, "source_id": "3360113", "name": "축제 표본", "content_type": "15",
                       "start_date": "2026-11-28", "end_date": "2026-11-30"}],
        "crowd_forecast": [{"source_id": "126081", "date": "2026-11-29", "rate": 74.2}],
        "attraction_stations": [{"attraction_source_id": "126081", "kind": "rail",
                                 "station_source_id": "NAT014445", "distance_m": 8260}],
        "lodgings": [LODGING, {**LODGING, "source_id": "2818891", "name": "상세가 있는 호텔",
                               "checkin_time": "15:00", "checkout_time": "11:00",
                               "facilities": ["주차장"], "parking": "가능", "overview": "소개",
                               "room_info": ["더블"], "image_urls": ["https://example.test/room.jpg"]}],
        "stations": [
            {"source": "tago_rail", "source_id": "NAT010000", "kind": "rail", "name": "서울",
             "lat": 37.55, "lng": 126.97, "city_code": "11"},
            {"source": "tago_rail", "source_id": "NAT014445", "kind": "rail", "name": "부산",
             "lat": 35.115, "lng": 129.041, "city_code": "21"},
        ],
        "timetables": [TIMETABLE],
    }
    for name, values in rows.items():
        write_jsonl(root / f"{name}.jsonl", values)
    geometry = {"type": "LineString", "coordinates": [[126.97, 37.55], [129.041, 35.115]]}
    (root / "route_shapes.geojson").write_text(json.dumps({
        "type": "FeatureCollection", "features": [{
            "type": "Feature", "geometry": geometry,
            "properties": {"kind": "rail", "from_station": "NAT010000", "to_station": "NAT014445",
                           "approximate": True, "length_km": 329, "suspicious": False},
        }],
    }))


def test_load_cli_installs_dataset_idempotently_and_keeps_lodging_id(db_settings, tmp_path, monkeypatch):
    root = tmp_path / "normalized"
    seed_files(root)
    monkeypatch.setattr(cli, "DbSettings", type("TestSettings", (), {"load": lambda: db_settings}))
    runner = CliRunner()

    def load():
        result = runner.invoke(cli.app, ["load", "all", "--data-dir", str(tmp_path)])
        assert result.exit_code == 0, (result.output, result.exception)

    def snapshot():
        results = {}
        for schema, tables in {
            "member": ["attraction", "attraction_theme", "festival", "crowd_forecast",
                       "attraction_station", "region_code"],
            "lodging": ["lodging"],
            "transport": ["station", "timetable", "route_shape"],
        }.items():
            with db_settings.connect(schema) as conn:
                for table in tables:
                    results[table] = conn.execute(
                        f"SELECT row_to_json(t)::text FROM {schema}.{table} t ORDER BY 1"
                    ).fetchall()
        return results

    load()
    first = snapshot()
    assert all(first.values())
    load()
    assert snapshot() == first

    with db_settings.connect("lodging") as conn:
        original = conn.execute(
            "SELECT id FROM lodging.lodging WHERE source_id = '2818890'"
        ).fetchone()[0]
        missing = conn.execute("SELECT checkin_time, facilities, image_urls FROM lodging.lodging "
                               "WHERE source_id = '2818890'").fetchone()
        assert missing == (None, None, None)
        expected = conn.execute("SELECT checkin_time::text, facilities, image_urls FROM lodging.lodging "
                                "WHERE source_id = '2818891'").fetchone()
        assert expected == ("15:00:00", ["주차장"], ["https://example.test/room.jpg"])

    rows = [{**LODGING, "source_id": identifier, "name": "변경 호텔"}
            for identifier in ("2818890", "2818891")]
    write_jsonl(root / "lodgings.jsonl", rows)
    load()
    with db_settings.connect("lodging") as conn:
        assert conn.execute("SELECT id, name FROM lodging.lodging WHERE source_id = '2818890'").fetchone() == (
            original, "변경 호텔",
        )
        assert conn.execute("SELECT checkin_time::text, facilities, image_urls FROM lodging.lodging "
                            "WHERE source_id = '2818891'").fetchone() == expected


@pytest.mark.parametrize(("held", "sold"), [(2, 2), (4, 0)])
def test_room_inventory_rejects_stock_overcommit(db_settings, held, sold):
    with db_settings.connect("lodging") as conn, pytest.raises(psycopg.errors.CheckViolation):
        lodging_id = conn.execute(
            "INSERT INTO lodging.lodging(source, source_id, name, type, lat, lng)"
            " VALUES ('tourapi', '1', '호텔', '호텔', 35.1, 129.1) RETURNING id"
        ).fetchone()[0]
        room_id = conn.execute(
            "INSERT INTO lodging.room_type(lodging_id, code, name, capacity, base_rate)"
            " VALUES (%s, 'double', '더블', 2, 100000) RETURNING id", (lodging_id,),
        ).fetchone()[0]
        conn.execute(
            "INSERT INTO lodging.room_inventory(room_type_id, date, total, held, sold)"
            " VALUES (%s, DATE '2026-11-29', 3, %s, %s)", (room_id, held, sold),
        )


@pytest.mark.parametrize(("account", "foreign_table"), [
    ("member", "lodging.lodging"), ("lodging", "transport.station"), ("transport", "member.attraction"),
])
def test_server_account_cannot_write_other_schemas(db_settings: DbSettings, account, foreign_table):
    with db_settings.connect(account) as conn, pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute(f"DELETE FROM {foreign_table}")


def test_db_rejects_jeju_and_rolls_back_schema_ingest(db_settings, tmp_path, monkeypatch):
    root = tmp_path / "normalized"
    seed_files(root)
    write_jsonl(root / "attractions.jsonl", [ATTRACTION, {**ATTRACTION, "source_id": "jeju", "area_code": "50"}])
    monkeypatch.setattr(cli, "DbSettings", type("TestSettings", (), {"load": lambda: db_settings}))
    result = CliRunner().invoke(cli.app, ["load", "member", "--data-dir", str(tmp_path)])
    assert result.exit_code == 1
    with db_settings.connect("member") as conn:
        assert conn.execute("SELECT count(*) FROM member.attraction").fetchone() == (0,)


def test_transport_rolls_back_invalid_route_coordinates(db_settings, tmp_path, monkeypatch):
    root = tmp_path / "normalized"
    seed_files(root)
    path = root / "route_shapes.geojson"
    collection = json.loads(path.read_bytes())
    collection["features"][0]["geometry"]["coordinates"].insert(1, [126.5, 33.4])
    path.write_text(json.dumps(collection))
    monkeypatch.setattr(cli, "DbSettings", type("TestSettings", (), {"load": lambda: db_settings}))
    result = CliRunner().invoke(cli.app, ["load", "transport", "--data-dir", str(tmp_path)])
    assert result.exit_code == 1
    with db_settings.connect("transport") as conn:
        assert conn.execute("SELECT count(*) FROM transport.station").fetchone() == (0,)
