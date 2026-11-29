from typer.testing import CliRunner

from tourist_collector import cli
from tourist_collector.normalize.attractions import write_jsonl
from test_load import ATTRACTION, seed_files


def test_publish_incomplete_cache_preserves_existing_detail_and_does_not_generate_trips(
    db_settings, tmp_path, monkeypatch
):
    root = tmp_path / "normalized"
    seed_files(root)
    write_jsonl(root / "attractions.jsonl", [{**ATTRACTION, "overview": None}])
    with db_settings.connect("member") as conn:
        conn.execute("""INSERT INTO member.attraction (source, source_id, name, content_type, lat, lng, overview)
            VALUES ('tourapi', '126081', '해운대해수욕장', '12', 35.158698, 129.160384, '기존 상세')""")
    monkeypatch.setattr(cli, "DbSettings", type("Settings", (), {"load": lambda: db_settings}))
    for _ in range(2):
        result = CliRunner().invoke(cli.app, ["publish-cache", "--data-dir", str(tmp_path)])
        assert result.exit_code == 0, result.output
    with db_settings.connect("member") as conn:
        assert conn.execute("SELECT id, overview FROM member.attraction").fetchall() == [(1, "기존 상세")]
        assert conn.execute("SELECT count(*) FROM member.attraction_station").fetchone() == (1,)
    with db_settings.connect("lodging") as conn:
        assert conn.execute("SELECT count(*) FROM lodging.lodging").fetchone() == (2,)
    with db_settings.connect("transport") as conn:
        assert conn.execute("SELECT count(*) FROM transport.station").fetchone() == (2,)
        assert conn.execute("SELECT count(*) FROM transport.trip").fetchone() == (0,)
        assert conn.execute("SELECT count(*) FROM transport.route_shape").fetchone() == (0,)


def test_publish_tago_creates_only_observed_calendar_dates(db_settings, tmp_path, monkeypatch):
    import json

    root = tmp_path / "normalized"
    seed_files(root)
    geometry_file = root / "route_shapes.geojson"
    shapes = json.loads(geometry_file.read_text())
    shape = shapes["features"][0]
    shape["properties"]["approximate"] = False
    shape["geometry"]["coordinates"].insert(1, [127.7, 36.8])
    geometry_file.write_text(json.dumps(shapes))
    raw = tmp_path / "raw/tago_rail/GetStrtpntAlocFndTrainInfo"
    raw.mkdir(parents=True)
    (raw / "first.request.json").write_text(json.dumps({
        "depPlaceId": "NAT010000", "arrPlaceId": "NAT014445", "depPlandTime": "20261130",
    }))
    (raw / "first.json").write_text(json.dumps({"response": {"header": {"resultCode": "00"},
        "body": {"items": {"item": [{"trainno": "00001", "traingradename": "KTX",
            "depplandtime": "20261130051300", "arrplandtime": "20261130075000", "adultcharge": "54400"}]}}}}))
    monkeypatch.setattr(cli, "DbSettings", type("Settings", (), {"load": lambda: db_settings}))
    for _ in range(2):
        result = CliRunner().invoke(cli.app, ["publish-cache", "--data-dir", str(tmp_path), "--on", "2026-11-30"])
        assert result.exit_code == 0, result.output
    with db_settings.connect("transport") as conn:
        assert conn.execute("SELECT service_date::text FROM transport.trip").fetchall() == [("2026-11-30",)]
        assert conn.execute("SELECT count(*) FROM transport.route_shape").fetchone() == (1,)
        assert conn.execute("SELECT count(*) FROM transport.seat_inventory").fetchone() == (0,)
