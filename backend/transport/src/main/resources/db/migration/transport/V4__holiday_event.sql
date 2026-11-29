CREATE TABLE transport.holiday_event (
    id text PRIMARY KEY CHECK (id <> ''),
    name text NOT NULL CHECK (name <> ''),
    opens_at timestamptz NOT NULL,
    travel_from date NOT NULL,
    travel_to date NOT NULL CHECK (travel_to >= travel_from),
    capacity integer NOT NULL CHECK (capacity > 0),
    max_per_second integer NOT NULL CHECK (max_per_second > 0),
    max_seats integer NOT NULL DEFAULT 4 CHECK (max_seats = 4),
    always_open boolean NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX holiday_event_one_always_open_idx
    ON transport.holiday_event (always_open) WHERE always_open;

CREATE TABLE transport.holiday_event_route (
    event_id text NOT NULL REFERENCES transport.holiday_event(id) ON DELETE CASCADE,
    mode text NOT NULL CHECK (mode IN ('RAIL', 'BUS')),
    source text NOT NULL,
    from_source_id text NOT NULL,
    to_source_id text NOT NULL CHECK (from_source_id <> to_source_id),
    from_name text NOT NULL,
    to_name text NOT NULL,
    PRIMARY KEY (event_id, mode, source, from_source_id, to_source_id)
);

INSERT INTO transport.holiday_event
    (id, name, opens_at, travel_from, travel_to, capacity, max_per_second, always_open)
VALUES
    ('seollal', '2027 설 특별 예매', '2026-01-01 00:00:00+09', '2026-01-02', '2026-01-08', 120, 25, true);

INSERT INTO transport.holiday_event_route
    (event_id, mode, source, from_source_id, to_source_id, from_name, to_name)
VALUES
    ('seollal', 'RAIL', 'tago_rail', 'NAT010000', 'NAT014445', '서울', '부산'),
    ('seollal', 'BUS', 'tago_bus', 'NAEK010', 'NAEK700', '서울경부', '부산');
