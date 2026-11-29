CREATE TABLE transport.holiday_admission (
    id text PRIMARY KEY,
    event_id text NOT NULL,
    account_id uuid NOT NULL,
    window_id text NOT NULL,
    sequence bigint NOT NULL CHECK (sequence > 0),
    expires_at timestamptz NOT NULL,
    ended_at timestamptz
);

CREATE TABLE transport.holiday_account (
    event_id text NOT NULL,
    account_id uuid NOT NULL,
    admission_id text REFERENCES transport.holiday_admission(id),
    PRIMARY KEY (event_id, account_id)
);

ALTER TABLE transport.reservation
    ALTER COLUMN cart_item_id DROP NOT NULL,
    ADD COLUMN admission_id text REFERENCES transport.holiday_admission(id),
    ADD CONSTRAINT transport_reservation_origin CHECK ((cart_item_id IS NULL) <> (admission_id IS NULL));

CREATE INDEX holiday_admission_account_idx ON transport.holiday_admission(event_id, account_id);
CREATE INDEX holiday_reservation_admission_idx ON transport.reservation(admission_id) WHERE admission_id IS NOT NULL;
CREATE UNIQUE INDEX holiday_active_hold_idx ON transport.reservation(admission_id, trip_id)
    WHERE admission_id IS NOT NULL AND status IN ('PAYMENT_PENDING', 'CONFIRMING');
