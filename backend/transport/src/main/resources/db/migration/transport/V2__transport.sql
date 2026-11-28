CREATE TABLE transport.station (
    id bigserial PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('rail', 'bus')),
    source text NOT NULL,
    source_id text NOT NULL,
    name text NOT NULL CHECK (name NOT LIKE '제주%'),
    lat numeric(8,6) NOT NULL CHECK (lat > 33.6 AND lat <= 39),
    lng numeric(9,6) NOT NULL CHECK (lng BETWEEN 124 AND 132),
    city_code text,
    UNIQUE (source, source_id),
    UNIQUE (id, kind)
);

CREATE TABLE transport.timetable (
    id bigserial PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('rail', 'bus')),
    service_type text NOT NULL,
    number text NOT NULL,
    from_station_id bigint NOT NULL,
    to_station_id bigint NOT NULL CHECK (to_station_id <> from_station_id),
    depart_time time NOT NULL,
    arrive_time time NOT NULL,
    base_fare integer NOT NULL CHECK (base_fare >= 0),
    operating_days smallint[] NOT NULL CHECK (
        cardinality(operating_days) > 0 AND operating_days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]
    ),
    FOREIGN KEY (from_station_id, kind) REFERENCES transport.station(id, kind),
    FOREIGN KEY (to_station_id, kind) REFERENCES transport.station(id, kind),
    UNIQUE (kind, service_type, number, from_station_id, to_station_id, depart_time, arrive_time, base_fare)
);

CREATE TABLE transport.seat_layout (
    code text PRIMARY KEY,
    layout jsonb NOT NULL CHECK (jsonb_typeof(layout) = 'object')
);

CREATE TABLE transport.car (
    layout_code text NOT NULL REFERENCES transport.seat_layout(code),
    car_no smallint NOT NULL CHECK (car_no > 0),
    class text NOT NULL CHECK (class IN ('standard', 'first')),
    PRIMARY KEY (layout_code, car_no)
);

CREATE TABLE transport.trip (
    id bigserial PRIMARY KEY,
    timetable_id bigint NOT NULL REFERENCES transport.timetable(id),
    service_date date NOT NULL,
    layout_code text NOT NULL REFERENCES transport.seat_layout(code),
    UNIQUE (timetable_id, service_date)
);
CREATE INDEX trip_service_date_idx ON transport.trip (service_date);

CREATE TABLE transport.seat_inventory (
    trip_id bigint NOT NULL REFERENCES transport.trip(id) ON DELETE CASCADE,
    car_no smallint NOT NULL CHECK (car_no > 0),
    seat_no text NOT NULL,
    class text NOT NULL CHECK (class IN ('standard', 'first')),
    status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'held', 'sold')),
    PRIMARY KEY (trip_id, car_no, seat_no)
);
CREATE INDEX seat_available_class_idx ON transport.seat_inventory (trip_id, class) WHERE status = 'available';

CREATE TABLE transport.route_shape (
    kind text NOT NULL CHECK (kind IN ('rail', 'bus')),
    from_station_id bigint NOT NULL,
    to_station_id bigint NOT NULL CHECK (to_station_id <> from_station_id),
    geojson jsonb NOT NULL CHECK (geojson->>'type' = 'LineString'),
    approximate boolean NOT NULL,
    length_km numeric NOT NULL CHECK (length_km >= 0),
    suspicious boolean NOT NULL DEFAULT false,
    FOREIGN KEY (from_station_id, kind) REFERENCES transport.station(id, kind),
    FOREIGN KEY (to_station_id, kind) REFERENCES transport.station(id, kind),
    PRIMARY KEY (kind, from_station_id, to_station_id)
);
