from datetime import date

from psycopg.types.json import Jsonb

from .calendar import last_inventory_day


def _row(number: int, columns: str, aisle_after: str | None, windows: str | None = None) -> dict:
    windows = columns[0] + columns[-1] if windows is None else windows
    return {"number": number, "aisle_after": aisle_after, "seats": [
        {"number": f"{number}{column}", "column": column, "window": column in windows}
        for column in columns
    ]}


def _rows(count: int, columns: str, aisle_after: str) -> list[dict]:
    return [_row(number, columns, aisle_after) for number in range(1, count + 1)]


def seat_layouts() -> dict:
    standard = _rows(14, "ABCD", "B")
    first = _rows(12, "ABC", "B")
    return {
        "KTX8_V1": {"direction": "forward", "cars": [
            {"number": number, "class": "first" if number == 2 else "standard",
             "rows": first if number == 2 else standard}
            for number in range(1, 9)
        ]},
        "RAIL_STANDARD_V1": {"direction": "forward", "cars": [
            {"number": number, "class": "standard", "rows": standard} for number in range(1, 5)
        ]},
        "BUS_DELUXE28_V1": {"direction": "forward", "cars": [
            {"number": 1, "class": "standard", "rows": [*_rows(9, "ABC", "A"), _row(10, "B", None, "")]},
        ]},
        "BUS_STANDARD45_V1": {"direction": "forward", "cars": [
            {"number": 1, "class": "standard", "rows": [*_rows(10, "ABCD", "B"), _row(11, "ABCDE", None)]},
        ]},
    }


def _prune(conn, day: date) -> dict[str, int]:
    seats = conn.execute("""
        DELETE FROM transport.seat_inventory seat USING transport.trip trip
        WHERE seat.trip_id = trip.id AND trip.service_date < %s AND seat.status = 'available'
    """, (day,)).rowcount
    trips = conn.execute("""
        DELETE FROM transport.trip trip WHERE trip.service_date < %s
          AND NOT EXISTS (SELECT 1 FROM transport.seat_inventory seat WHERE seat.trip_id = trip.id)
    """, (day,)).rowcount
    held, sold = conn.execute("""
        SELECT count(*) FILTER (WHERE seat.status = 'held'), count(*) FILTER (WHERE seat.status = 'sold')
        FROM transport.seat_inventory seat JOIN transport.trip trip ON trip.id = seat.trip_id
        WHERE trip.service_date < %s
    """, (day,)).fetchone()
    return {"past_seats_deleted": seats, "past_trips_deleted": trips,
            "past_seat_held": held, "past_seat_sold": sold}


def generate_seats(conn, day: date, *, prune: bool) -> dict[str, int]:
    stats = _prune(conn, day) if prune else {}
    for code, layout in seat_layouts().items():
        conn.execute("INSERT INTO transport.seat_layout (code, layout) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                     (code, Jsonb(layout)))
        with conn.cursor() as cursor:
            cursor.executemany("""
                INSERT INTO transport.car (layout_code, car_no, class)
                VALUES (%s, %s, %s) ON CONFLICT DO NOTHING
            """, [(code, car["number"], car["class"]) for car in layout["cars"]])

    trips, seats = conn.execute("""
        WITH new_trips AS (
            INSERT INTO transport.trip (timetable_id, service_date, layout_code)
            SELECT t.id, days.day::date,
                   CASE
                       WHEN t.kind = 'rail' AND (t.service_type LIKE 'KTX%%' OR t.service_type LIKE 'SRT%%')
                           THEN 'KTX8_V1'
                       WHEN t.kind = 'rail' THEN 'RAIL_STANDARD_V1'
                       WHEN t.service_type LIKE '%%우등%%' OR t.service_type LIKE '%%프리미엄%%'
                           THEN 'BUS_DELUXE28_V1'
                       ELSE 'BUS_STANDARD45_V1'
                   END
            FROM transport.timetable t
            CROSS JOIN generate_series(%s::date::timestamp, %s::date::timestamp, interval '1 day') AS days(day)
            WHERE extract(isodow FROM days.day) = ANY(t.operating_days)
              AND NOT EXISTS (
                  SELECT 1 FROM transport.trip old WHERE old.timetable_id = t.id AND old.service_date = days.day::date
              )
            ON CONFLICT (timetable_id, service_date) DO NOTHING
            RETURNING id, layout_code
        ), new_seats AS (
            INSERT INTO transport.seat_inventory (trip_id, car_no, seat_no, class)
            SELECT trip.id, (cars.item->>'number')::smallint, seats.item->>'number', cars.item->>'class'
            FROM new_trips trip JOIN transport.seat_layout layout ON layout.code = trip.layout_code
            CROSS JOIN LATERAL jsonb_array_elements(layout.layout->'cars') AS cars(item)
            CROSS JOIN LATERAL jsonb_array_elements(cars.item->'rows') AS rows(item)
            CROSS JOIN LATERAL jsonb_array_elements(rows.item->'seats') AS seats(item)
            RETURNING trip_id
        )
        SELECT (SELECT count(*) FROM new_trips), (SELECT count(*) FROM new_seats)
    """, (day, last_inventory_day(day))).fetchone()
    return {**stats, "new_trips": trips, "new_seats": seats}
