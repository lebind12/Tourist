CREATE TABLE lodging.lodging (
    id bigserial PRIMARY KEY,
    source text NOT NULL,
    source_id text NOT NULL,
    name text NOT NULL,
    type text NOT NULL,
    address text CHECK (address NOT LIKE '제주%'),
    lat numeric(8,6) NOT NULL CHECK (lat > 33.6 AND lat <= 39),
    lng numeric(9,6) NOT NULL CHECK (lng BETWEEN 124 AND 132),
    image_url text,
    area_code text CHECK (area_code NOT IN ('39', '50')),
    sigungu_code text,
    checkin_time time,
    checkout_time time,
    facilities text[],
    parking text,
    overview text,
    room_info text[],
    image_urls text[],
    UNIQUE (source, source_id)
);

CREATE INDEX lodging_lat_idx ON lodging.lodging (lat);
CREATE INDEX lodging_lng_idx ON lodging.lodging (lng);

CREATE TABLE lodging.room_type (
    id bigserial PRIMARY KEY,
    lodging_id bigint NOT NULL REFERENCES lodging.lodging(id),
    code text NOT NULL,
    name text NOT NULL,
    capacity smallint NOT NULL CHECK (capacity > 0),
    base_rate integer NOT NULL CHECK (base_rate > 0),
    UNIQUE (lodging_id, code)
);

CREATE TABLE lodging.room_rate (
    room_type_id bigint NOT NULL REFERENCES lodging.room_type(id),
    date date NOT NULL,
    rate integer NOT NULL CHECK (rate > 0),
    PRIMARY KEY (room_type_id, date)
);

CREATE TABLE lodging.room_inventory (
    room_type_id bigint NOT NULL,
    date date NOT NULL,
    total smallint NOT NULL CHECK (total >= 0),
    held smallint NOT NULL DEFAULT 0 CHECK (held >= 0),
    sold smallint NOT NULL DEFAULT 0 CHECK (sold >= 0),
    CHECK (held + sold <= total),
    PRIMARY KEY (room_type_id, date),
    FOREIGN KEY (room_type_id, date) REFERENCES lodging.room_rate(room_type_id, date)
);
