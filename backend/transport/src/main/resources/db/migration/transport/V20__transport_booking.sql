CREATE TABLE transport.reservation (
    id text PRIMARY KEY,
    account_id uuid NOT NULL,
    cart_item_id uuid NOT NULL,
    trip_id bigint NOT NULL,
    service_date date NOT NULL,
    grade text NOT NULL CHECK (grade IN ('STANDARD', 'FIRST')),
    passengers smallint NOT NULL CHECK (passengers BETWEEN 1 AND 8),
    mode text NOT NULL CHECK (mode IN ('RAIL','BUS')),
    title text NOT NULL,
    detail text NOT NULL,
    route_id text NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    amount bigint NOT NULL CHECK (amount >= 0),
    status text NOT NULL CHECK (status IN ('SEAT_SELECTION','PAYMENT_PENDING','CONFIRMING','CONFIRMED','EXPIRED','CANCELLED')),
    hold_expires_at timestamptz,
    payment_key text UNIQUE,
    confirming_since timestamptz,
    payment_check_after timestamptz,
    paid_at timestamptz,
    cancellation_quote_at timestamptz,
    cancelled_at timestamptz,
    refunded_amount bigint,
    created_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX transport_reservation_active_cart_idx ON transport.reservation(cart_item_id)
    WHERE status IN ('SEAT_SELECTION','PAYMENT_PENDING','CONFIRMING','CONFIRMED','CANCELLED');
CREATE INDEX transport_reservation_owner_idx ON transport.reservation(account_id, starts_at);
CREATE INDEX transport_reservation_expiry_idx ON transport.reservation(hold_expires_at)
    WHERE status = 'PAYMENT_PENDING';
CREATE INDEX transport_reservation_lookup_idx ON transport.reservation(payment_check_after)
    WHERE status = 'CONFIRMING';

CREATE TABLE transport.reservation_seat (
    reservation_id text NOT NULL REFERENCES transport.reservation(id) ON DELETE CASCADE,
    car_no smallint NOT NULL,
    seat_no text NOT NULL,
    PRIMARY KEY (reservation_id, car_no, seat_no)
);

CREATE TABLE transport.payment_customer (
    account_id uuid PRIMARY KEY,
    customer_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE
);

CREATE TABLE transport.payment_reconciliation (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reservation_id text NOT NULL REFERENCES transport.reservation(id),
    source text NOT NULL,
    provider_result text NOT NULL,
    resolution text NOT NULL,
    checked_at timestamptz NOT NULL
);

CREATE VIEW transport.trip_identity AS
SELECT p.id AS trip_id, md5(jsonb_build_array(
    t.kind, t.service_type, t.number, f.source, f.source_id, d.source, d.source_id,
    p.service_date, t.depart_time, t.arrive_time, t.base_fare
)::text) AS stable_key
FROM transport.trip p
JOIN transport.timetable t ON t.id = p.timetable_id
JOIN transport.station f ON f.id = t.from_station_id
JOIN transport.station d ON d.id = t.to_station_id;
