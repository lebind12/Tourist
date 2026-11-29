CREATE TABLE member.reservation_view (
    kind text NOT NULL CHECK (kind IN ('LODGING', 'TRANSPORT', 'HOLIDAY')),
    reservation_id text NOT NULL,
    account_id uuid NOT NULL,
    title text NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
    amount bigint NOT NULL CHECK (amount >= 0),
    status text NOT NULL CHECK (status IN ('PAYMENT_PENDING', 'CONFIRMING', 'CONFIRMED', 'EXPIRED', 'CANCELLED')),
    display jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL,
    updated_at_nanos smallint NOT NULL CHECK (updated_at_nanos BETWEEN 0 AND 999),
    status_order smallint GENERATED ALWAYS AS (
        CASE status
            WHEN 'PAYMENT_PENDING' THEN 0
            WHEN 'CONFIRMING' THEN 1
            WHEN 'CONFIRMED' THEN 2
            WHEN 'EXPIRED' THEN 2
            WHEN 'CANCELLED' THEN 3
        END
    ) STORED,
    PRIMARY KEY (kind, reservation_id)
);
CREATE INDEX reservation_view_account_starts_idx ON member.reservation_view (account_id, starts_at, reservation_id);

CREATE TABLE member.processed_event (
    event_id uuid PRIMARY KEY
);

CREATE TABLE member.notification (
    id uuid PRIMARY KEY REFERENCES member.processed_event (event_id),
    account_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('EXPIRED', 'PAYMENT', 'CANCELLED', 'HOLIDAY')),
    title text NOT NULL,
    body text NOT NULL,
    reservation_id text NOT NULL,
    read boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL
);
CREATE INDEX notification_account_created_idx ON member.notification (account_id, created_at DESC, id);
CREATE INDEX notification_unread_idx ON member.notification (account_id) WHERE NOT read;
