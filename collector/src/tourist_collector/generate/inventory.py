from collections import Counter
from collections.abc import Callable
from datetime import date, timedelta

from ..load.db import DbSettings
from .calendar import last_inventory_day
from .rates import nightly_rate
from .rooms import room_types, stable_seed
from .seats import generate_seats


def _prune_rooms(conn, day: date) -> dict[str, int]:
    inventory = conn.execute("""
        DELETE FROM lodging.room_inventory WHERE date < %s AND held = 0 AND sold = 0
    """, (day,)).rowcount
    rates = conn.execute("""
        DELETE FROM lodging.room_rate r WHERE date < %s AND NOT EXISTS (
            SELECT 1 FROM lodging.room_inventory i WHERE i.room_type_id = r.room_type_id AND i.date = r.date
        )
    """, (day,)).rowcount
    held, sold = conn.execute("""
        SELECT coalesce(sum(held), 0), coalesce(sum(sold), 0) FROM lodging.room_inventory WHERE date < %s
    """, (day,)).fetchone()
    return {"past_room_dates_deleted": inventory, "past_room_rates_deleted": rates,
            "past_room_held": held, "past_room_sold": sold}


def generate_rooms(conn, day: date, end: date, holidays: set[date], *, prune: bool) -> dict[str, int]:
    stats = _prune_rooms(conn, day) if prune else {}
    definitions = []
    for lodging_id, source, source_id, kind, area, district, address in conn.execute(
        """
        SELECT id, source, source_id, type, area_code, sigungu_code, address
        FROM lodging.lodging WHERE source <> 'tourist_demo' ORDER BY id
        """
    ):
        definitions.extend(
            (lodging_id, room.code, room.name, room.capacity, room.base_rate)
            for room in room_types(source, source_id, kind, area, address, district=district)
        )
    with conn.cursor() as cursor:
        cursor.executemany("""
            INSERT INTO lodging.room_type (lodging_id, code, name, capacity, base_rate)
            VALUES (%s, %s, %s, %s, %s) ON CONFLICT (lodging_id, code) DO NOTHING
        """, definitions)

    active = {(lodging_id, code) for lodging_id, code, *_ in definitions}
    ids = [identifier for identifier, lodging_id, code in conn.execute(
        "SELECT id, lodging_id, code FROM lodging.room_type"
    ) if (lodging_id, code) in active]
    missing = conn.execute("""
        SELECT type.id, type.code, type.base_rate, lodging.source, lodging.source_id, days.day::date,
               rate.room_type_id IS NULL, inventory.room_type_id IS NULL
        FROM lodging.room_type type JOIN lodging.lodging lodging ON lodging.id = type.lodging_id
        CROSS JOIN generate_series(%s::date::timestamp, %s::date::timestamp, interval '1 day') AS days(day)
        LEFT JOIN lodging.room_rate rate ON rate.room_type_id = type.id AND rate.date = days.day::date
        LEFT JOIN lodging.room_inventory inventory
            ON inventory.room_type_id = type.id AND inventory.date = days.day::date
        WHERE type.id = ANY(%s) AND (rate.room_type_id IS NULL OR inventory.room_type_id IS NULL)
    """, (day, end, ids))
    rates, stock = [], []
    for identifier, code, base, source, source_id, service_date, missing_rate, missing_stock in missing:
        if missing_rate:
            rates.append((identifier, service_date, nightly_rate(base, service_date, holidays)))
        if missing_stock:
            total = 5 + stable_seed(source, source_id, code, service_date.isoformat()) % 26
            stock.append((identifier, service_date, total))
    with conn.cursor() as cursor:
        cursor.executemany("""
            INSERT INTO lodging.room_rate (room_type_id, date, rate)
            VALUES (%s, %s, %s) ON CONFLICT DO NOTHING
        """, rates)
        cursor.executemany("""
            INSERT INTO lodging.room_inventory (room_type_id, date, total)
            VALUES (%s, %s, %s) ON CONFLICT DO NOTHING
        """, stock)
    return {**stats, "new_room_rates": len(rates), "new_room_dates": len(stock)}


def generate_inventory(settings: DbSettings, day: date, holidays: set[date], *,
                       prune: bool = False, progress: Callable[[str], None] | None = None) -> dict[str, int]:
    stats: Counter = Counter()
    horizon = last_inventory_day(day)
    for schema, lock in (("lodging", 1), ("transport", 2)):
        with settings.connect(schema) as conn:
            conn.execute("SELECT pg_advisory_lock(7408, %s)", (lock,))
            conn.commit()
            start = day
            while start <= horizon:
                end = min(start + timedelta(days=6), horizon)
                with conn.transaction():
                    if schema == "lodging":
                        batch = generate_rooms(conn, start, end, holidays, prune=prune and start == day)
                    else:
                        batch = generate_seats(conn, start, end, prune=prune and start == day)
                stats.update(batch)
                if progress:
                    counts = ", ".join(f"{name}={value}" for name, value in batch.items())
                    progress(f"{schema} {start}..{end} committed: {counts}")
                start = end + timedelta(days=1)
    return dict(stats)
