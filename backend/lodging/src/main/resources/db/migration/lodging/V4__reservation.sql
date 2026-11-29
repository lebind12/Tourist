CREATE SEQUENCE lodging.reservation_number_seq;

CREATE TABLE lodging.reservation (
    id text PRIMARY KEY DEFAULT ('R-' || nextval('lodging.reservation_number_seq')),
    account_id uuid NOT NULL,
    lodging_id bigint NOT NULL REFERENCES lodging.lodging(id),
    room_type_id bigint NOT NULL REFERENCES lodging.room_type(id),
    check_in date NOT NULL,
    check_out date NOT NULL CHECK (check_out > check_in),
    guests smallint NOT NULL CHECK (guests BETWEEN 1 AND 8),
    guest_name text,
    amount bigint NOT NULL CHECK (amount >= 0),
    status text NOT NULL CHECK (status IN ('PAYMENT_PENDING', 'CONFIRMING', 'CONFIRMED', 'EXPIRED', 'CANCELLED')),
    hold_expires_at timestamptz NOT NULL,
    payment_key text,
    paid_at timestamptz,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX reservation_active_stay_idx
    ON lodging.reservation (account_id, room_type_id, check_in, check_out)
    WHERE status IN ('PAYMENT_PENDING', 'CONFIRMING');

CREATE INDEX reservation_expiry_idx ON lodging.reservation (hold_expires_at, id)
    WHERE status = 'PAYMENT_PENDING';
CREATE INDEX reservation_account_idx ON lodging.reservation (account_id, check_in, id);

ALTER TABLE lodging.review ADD CONSTRAINT review_reservation_fk
    FOREIGN KEY (reservation_id) REFERENCES lodging.reservation(id);
