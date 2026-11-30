from datetime import date

from typer.testing import CliRunner

from tourist_collector import cli


def test_sample_load_installs_real_rows_and_generates_inventory_without_api_calls(db_settings, monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_SERVICE_KEY", "")
    monkeypatch.setenv("TOURIST_TEST_PG_PORT", str(db_settings.port))
    for schema, password in db_settings.passwords.items():
        monkeypatch.setenv(f"TOURIST_TEST_{schema.upper()}_APP_PASSWORD", password)
    args = ["sample", "load", "--on", "2026-11-29"]
    snapshots = []
    for _ in range(2):
        result = CliRunner().invoke(cli.app, args)
        assert result.exit_code == 0, (result.output, result.exception)
        with db_settings.connect("lodging") as conn:
            snapshots.append(conn.execute("""
                SELECT id, lodging_id, rating, body, created_at FROM lodging.review
                WHERE generated AND account_id IS NULL AND reservation_id IS NULL
                ORDER BY id
            """).fetchall())
            assert conn.execute("""
                SELECT coalesce(max(review_count), 0) FROM (
                    SELECT count(*) AS review_count FROM lodging.review WHERE generated GROUP BY lodging_id
                ) counts
            """).fetchone()[0] <= 4
    assert snapshots[0] and snapshots[0] == snapshots[1]
    assert {row[2] for row in snapshots[0]} == {4}
    assert all(not any(word in body for word in ("청결", "직원", "소음", "서비스"))
               for _, _, _, body, _ in snapshots[0])
    assert "generated_reviews_changed=0" in result.output
    assert "new_room_dates=0" in result.output
    assert "new_seats=0" in result.output
    generated = CliRunner().invoke(cli.app, ["generate-reviews"])
    assert generated.exit_code == 0, (generated.output, generated.exception)
    assert "generated_reviews_changed=0" in generated.output
    review_id = snapshots[0][0][0]
    with db_settings.connect("lodging") as conn:
        conn.execute("UPDATE lodging.review SET rating = 1 WHERE id = %s", (review_id,))
    refreshed = CliRunner().invoke(cli.app, ["generate-reviews"])
    assert refreshed.exit_code == 0, (refreshed.output, refreshed.exception)
    assert "generated_reviews_changed=1" in refreshed.output
    with db_settings.connect("lodging") as conn:
        assert conn.execute("SELECT rating FROM lodging.review WHERE id = %s", (review_id,)).fetchone() == (4,)
    with db_settings.connect("member") as conn:
        assert conn.execute("SELECT count(*) FROM member.attraction").fetchone()[0] >= 20
        assert conn.execute("SELECT count(*) FROM member.festival").fetchone() == (2,)
        assert conn.execute("""
            SELECT count(DISTINCT attraction_id), min(date) FROM member.crowd_forecast
        """).fetchone() == (5, date(2026, 11, 29))
    with db_settings.connect("lodging") as conn:
        assert conn.execute("SELECT count(*) FROM lodging.lodging").fetchone()[0] >= 30
        assert conn.execute("SELECT count(*) FROM lodging.lodging WHERE checkin_time IS NOT NULL").fetchone() == (2,)
        assert conn.execute("SELECT count(DISTINCT date) FROM lodging.room_inventory").fetchone() == (60,)
    with db_settings.connect("transport") as conn:
        assert conn.execute("SELECT count(*) FROM transport.station").fetchone()[0] >= 6
        assert conn.execute("""
            SELECT kind, count(*) FROM transport.route_shape
            WHERE NOT approximate AND jsonb_array_length(geojson->'coordinates') > 2
            GROUP BY kind ORDER BY kind
        """).fetchall() == [("bus", 2), ("rail", 2)]
        assert conn.execute("SELECT count(*) FROM transport.route_shape").fetchone() == (4,)
        assert conn.execute("SELECT count(*) FROM transport.seat_inventory").fetchone()[0] > 0
