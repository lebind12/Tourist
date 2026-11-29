import json
from collections import Counter
from datetime import date
from pathlib import Path

from psycopg.types.json import Jsonb

from ..generate.seats import seat_layouts
from ..normalize.timetables import dated_timetables
from ..shapes.bus import shape_matches_endpoints
from .transport import _route_geometry


def _add_shapes(conn, path: Path, station_ids: dict, points: dict, pairs: set) -> int:
    if not path.is_file():
        return 0
    count = 0
    for feature in json.loads(path.read_bytes())["features"]:
        props = feature["properties"]
        pair = (props["kind"], props["from_station"], props["to_station"])
        geometry = feature["geometry"]
        if pair not in pairs:
            continue
        kind, origin, destination = pair
        if not shape_matches_endpoints(feature, points[kind, origin], points[kind, destination]):
            continue
        count += conn.execute("""
            INSERT INTO transport.route_shape
                (kind, from_station_id, to_station_id, geojson, approximate, length_km, suspicious)
            VALUES (%s, %s, %s, %s, false, %s, false) ON CONFLICT DO NOTHING
        """, (kind, station_ids[kind, origin], station_ids[kind, destination],
              _route_geometry(geometry), props["length_km"])).rowcount
    return count


def publish_dated_transport(conn, root: Path, raw: Path, start: date) -> dict[str, int]:
    stops = conn.execute("""
        SELECT kind, source_id, id, lat::float8, lng::float8
        FROM transport.station WHERE source IN ('tago_rail','tago_bus')
    """).fetchall()
    stations = {(kind, source_id): identifier for kind, source_id, identifier, _, _ in stops}
    points = {(kind, source_id): (lat, lng) for kind, source_id, _, lat, lng in stops}
    dates = list(dated_timetables(raw, stations.keys(), start, Counter()))
    pairs = {(r["kind"], r["from_station"], r["to_station"]) for r in dates}
    shapes = _add_shapes(conn, root / "route_shapes.geojson", stations, points, pairs)
    mapped_pairs = {(kind, origin, destination) for kind, origin, destination in conn.execute("""
        SELECT kind, from_station_id, to_station_id FROM transport.route_shape
        WHERE NOT approximate AND NOT suspicious AND jsonb_array_length(geojson->'coordinates') > 2
    """)}
    records = []
    for row in dates:
        kind = row["kind"]
        origin, destination = (stations[kind, row[name]] for name in ("from_station", "to_station"))
        if (kind, origin, destination) in mapped_pairs:
            records.append({**row, "from_id": origin, "to_id": destination,
                            "service_date": row["service_date"].isoformat()})
    if not records:
        return {"route_shapes_added": shapes, "observed_trips_added": 0}

    for code, layout in seat_layouts().items():
        conn.execute("INSERT INTO transport.seat_layout VALUES (%s,%s) ON CONFLICT DO NOTHING", (code, Jsonb(layout)))
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO transport.car VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                            [(code, car["number"], car["class"]) for car in layout["cars"]])

    conn.execute("""
        CREATE TEMP TABLE observed_service ON COMMIT DROP AS
        SELECT DISTINCT * FROM jsonb_to_recordset(%s) AS row(kind text, train_or_bus_type text,
          number text, from_id bigint, to_id bigint, depart_time time, arrive_time time, base_fare integer, service_date date)
    """, (Jsonb(records),))
    conn.execute("""
        INSERT INTO transport.timetable (kind, service_type, number, from_station_id, to_station_id,
            depart_time, arrive_time, base_fare, operating_days)
        SELECT kind, train_or_bus_type, number, from_id, to_id, depart_time, arrive_time, base_fare,
               array_agg(DISTINCT extract(isodow FROM service_date)::smallint)
        FROM observed_service GROUP BY 1,2,3,4,5,6,7,8
        ON CONFLICT (kind,service_type,number,from_station_id,to_station_id,depart_time,arrive_time,base_fare)
        DO UPDATE SET operating_days = ARRAY(
          SELECT DISTINCT day FROM unnest(transport.timetable.operating_days || EXCLUDED.operating_days) AS day ORDER BY day
        )
        WHERE NOT transport.timetable.operating_days @> EXCLUDED.operating_days
    """)
    added = conn.execute("""
        INSERT INTO transport.trip (timetable_id, service_date, layout_code)
        SELECT time.id, obs.service_date,
            CASE
              WHEN time.kind = 'rail' AND time.service_type ~ '^(KTX|SRT)' THEN 'KTX8_V1'
              WHEN time.kind = 'rail' THEN 'RAIL_STANDARD_V1'
              WHEN time.service_type ~ '(우등|프리미엄)' THEN 'BUS_DELUXE28_V1'
              ELSE 'BUS_STANDARD45_V1'
            END
        FROM observed_service obs
        JOIN transport.timetable time
          ON (time.kind,time.service_type,time.number,time.from_station_id,time.to_station_id,time.depart_time,time.arrive_time,time.base_fare)
           = (obs.kind,obs.train_or_bus_type,obs.number,obs.from_id,obs.to_id,obs.depart_time,obs.arrive_time,obs.base_fare)
        WHERE NOT EXISTS (SELECT 1 FROM transport.trip current
                          WHERE (current.timetable_id,current.service_date)=(time.id,obs.service_date))
        ON CONFLICT DO NOTHING
    """).rowcount
    return {"route_shapes_added": shapes, "observed_trips_added": added}
