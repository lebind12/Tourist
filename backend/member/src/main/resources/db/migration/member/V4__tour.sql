CREATE TABLE member.region_code (
    area_code text NOT NULL CHECK (area_code NOT IN ('39', '50')),
    sigungu_code text NOT NULL DEFAULT '',
    name text,
    PRIMARY KEY (area_code, sigungu_code)
);

CREATE TABLE member.attraction (
    id bigserial PRIMARY KEY,
    source text NOT NULL,
    source_id text NOT NULL,
    content_type text NOT NULL,
    name text NOT NULL,
    area_code text CHECK (area_code NOT IN ('39', '50')),
    sigungu_code text,
    address text CHECK (address NOT LIKE '제주%'),
    lat numeric(8,6) NOT NULL CHECK (lat > 33.6 AND lat <= 39),
    lng numeric(9,6) NOT NULL CHECK (lng BETWEEN 124 AND 132),
    image_url text,
    overview text,
    cat1 text,
    cat2 text,
    cat3 text,
    UNIQUE (source, source_id)
);

CREATE INDEX attraction_lat_idx ON member.attraction (lat);
CREATE INDEX attraction_lng_idx ON member.attraction (lng);
CREATE INDEX attraction_region_idx ON member.attraction (area_code, sigungu_code);

CREATE TABLE member.attraction_theme (
    attraction_id bigint NOT NULL REFERENCES member.attraction(id) ON DELETE CASCADE,
    theme text NOT NULL,
    PRIMARY KEY (attraction_id, theme)
);
CREATE INDEX attraction_theme_name_idx ON member.attraction_theme (theme, attraction_id);

CREATE TABLE member.festival (
    id bigserial PRIMARY KEY,
    source text NOT NULL,
    source_id text NOT NULL,
    attraction_id bigint REFERENCES member.attraction(id) ON DELETE SET NULL,
    name text NOT NULL,
    area_code text CHECK (area_code NOT IN ('39', '50')),
    sigungu_code text,
    address text CHECK (address NOT LIKE '제주%'),
    lat numeric(8,6) NOT NULL CHECK (lat > 33.6 AND lat <= 39),
    lng numeric(9,6) NOT NULL CHECK (lng BETWEEN 124 AND 132),
    image_url text,
    overview text,
    start_date date NOT NULL,
    end_date date NOT NULL CHECK (end_date >= start_date),
    UNIQUE (source, source_id)
);

CREATE TABLE member.crowd_forecast (
    attraction_id bigint NOT NULL REFERENCES member.attraction(id) ON DELETE CASCADE,
    date date NOT NULL,
    rate numeric NOT NULL CHECK (rate BETWEEN 0 AND 100),
    PRIMARY KEY (attraction_id, date)
);

CREATE TABLE member.attraction_station (
    attraction_id bigint NOT NULL REFERENCES member.attraction(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('rail', 'bus')),
    station_source_id text NOT NULL,
    distance_m integer NOT NULL CHECK (distance_m BETWEEN 0 AND 30000),
    PRIMARY KEY (attraction_id, kind, station_source_id)
);
