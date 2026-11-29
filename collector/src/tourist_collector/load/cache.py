from datetime import date
from pathlib import Path

from psycopg import sql
from psycopg.types.json import Jsonb

from ..normalize.attractions import read_jsonl
from .dated_transport import publish_dated_transport
from .lodging import DETAIL_FIELDS, LODGING_FIELDS
from .member import ATTRACTION_FIELDS, FESTIVAL_FIELDS

STATION_FIELDS = "kind source source_id name lat lng city_code".split()


def _rows(root: Path, name: str) -> list[dict]:
    path = root / f"{name}.jsonl"
    return list(read_jsonl(path)) if path.is_file() else []


def _base(conn, table: str, fields, rows) -> int:
    target = sql.Identifier(*table.split("."))
    columns = sql.SQL(", ").join(map(sql.Identifier, fields))
    values = sql.SQL(", ").join(sql.Identifier("cached", field) for field in fields)
    return conn.execute(sql.SQL("""
        INSERT INTO {target} ({columns})
        SELECT {values} FROM jsonb_populate_recordset(NULL::{target}, %s) cached
        WHERE NOT EXISTS (SELECT 1 FROM {target} current
                          WHERE (current.source, current.source_id) = (cached.source, cached.source_id))
        ON CONFLICT DO NOTHING
    """).format(target=target, columns=columns, values=values), (Jsonb(rows),)).rowcount


def _fill_missing(conn, table: str, fields, rows) -> int:
    target = sql.Identifier(*table.split("."))
    columns = [sql.Identifier(field) for field in fields]
    assignments = sql.SQL(", ").join(
        sql.SQL("{field}=coalesce(existing.{field}, cached.{field})").format(field=field) for field in columns
    )
    changes = sql.SQL(" OR ").join(
        sql.SQL("(existing.{field} IS NULL AND cached.{field} IS NOT NULL)").format(field=field) for field in columns
    )
    return conn.execute(sql.SQL("""
        UPDATE {target} AS existing SET {assignments}
        FROM jsonb_populate_recordset(NULL::{target}, %s) AS cached
        WHERE (existing.source, existing.source_id)=(cached.source, cached.source_id)
          AND ({changes})
    """).format(target=target, assignments=assignments, changes=changes), (Jsonb(rows),)).rowcount


def _publish_member(conn, root: Path, stations: dict[tuple[str, str], str], start: date) -> dict[str, int]:
    attractions = _rows(root, "attractions")
    festivals = _rows(root, "festivals")
    added = _base(conn, "member.attraction", ATTRACTION_FIELDS.split(), attractions)
    new_festivals = _base(conn, "member.festival", FESTIVAL_FIELDS.split(), festivals)
    details = _fill_missing(conn, "member.attraction", ("overview", "image_url"), attractions)
    themes = conn.execute("""
        INSERT INTO member.attraction_theme (attraction_id, theme)
        SELECT attraction.id, theme
        FROM jsonb_to_recordset(%s) item(source text, source_id text, themes text[])
        JOIN member.attraction attraction USING (source, source_id)
        CROSS JOIN LATERAL unnest(item.themes) AS value(theme)
        ON CONFLICT DO NOTHING
    """, (Jsonb(attractions),)).rowcount
    links = [{**row, "station_name": stations[row["kind"], row["station_source_id"]]}
             for row in _rows(root, "attraction_stations")
             if (row["kind"], row["station_source_id"]) in stations]
    new_links = conn.execute("""
        INSERT INTO member.attraction_station (attraction_id, kind, station_source_id, distance_m, station_name)
        SELECT attraction.id, link.kind, link.station_source_id, link.distance_m, link.station_name
        FROM jsonb_to_recordset(%s) AS link(attraction_source text, attraction_source_id text,
            kind text, station_source_id text, distance_m integer, station_name text)
        JOIN member.attraction attraction ON (attraction.source, attraction.source_id) =
            (coalesce(link.attraction_source, 'tourapi'), link.attraction_source_id)
        ON CONFLICT DO NOTHING
    """, (Jsonb(links),)).rowcount
    forecasts = conn.execute("""
        INSERT INTO member.crowd_forecast (attraction_id, date, rate)
        SELECT attraction.id, observed.date, observed.rate
        FROM jsonb_to_recordset(%s) AS observed(attraction_source text, source_id text, date date, rate numeric)
        JOIN member.attraction attraction ON (attraction.source, attraction.source_id) =
            (coalesce(observed.attraction_source, 'tourapi'), observed.source_id)
        WHERE observed.date >= %s
        ON CONFLICT DO NOTHING
    """, (Jsonb(_rows(root, "crowd_forecast")), start)).rowcount
    return {"attractions_added": added, "attraction_details_filled": details, "festivals_added": new_festivals,
            "crowd_forecasts_added": forecasts,
            "themes_added": themes, "station_links_added": new_links}


def publish_cache(settings, root: Path, raw: Path, start: date,
                  corrected_stations: frozenset[tuple[str, str]] = frozenset()) -> dict[str, int]:
    stations = _rows(root, "stations")
    names = {(row["kind"], row["source_id"]): row["name"] for row in stations}
    with settings.connect("transport") as conn:
        conn.execute("SELECT pg_advisory_xact_lock(7408, 12)")
        stops = _base(conn, "transport.station", STATION_FIELDS, stations)
        corrections = [
            (row["lat"], row["lng"], row["source"], row["source_id"], row["lat"], row["lng"])
            for row in stations if (row["kind"], row["source_id"]) in corrected_stations
        ]
        with conn.cursor() as cursor:
            cursor.executemany("""
                UPDATE transport.station SET lat=%s, lng=%s WHERE (source,source_id)=(%s,%s)
                  AND (lat,lng) IS DISTINCT FROM (%s,%s)
            """, corrections)
            updated = cursor.rowcount
        service = publish_dated_transport(conn, root, raw, start)
    with settings.connect("member") as conn:
        conn.execute("SELECT pg_advisory_xact_lock(7408, 3)")
        stats = _publish_member(conn, root, names, start)
    with settings.connect("lodging") as conn:
        conn.execute("SELECT pg_advisory_xact_lock(7408, 11)")
        lodgings = _base(conn, "lodging.lodging", LODGING_FIELDS, _rows(root, "lodgings"))
        lodging_details = _fill_missing(conn, "lodging.lodging", DETAIL_FIELDS, _rows(root, "lodging_details"))
    return {**stats, **service, "stations_added": stops, "station_coordinates_corrected": updated, "lodgings_added": lodgings, "lodging_details_filled": lodging_details}
