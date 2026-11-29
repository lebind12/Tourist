ALTER TABLE lodging.reservation
    ADD COLUMN cancellation_quote_at timestamptz,
    ADD COLUMN cancelled_at timestamptz,
    ADD COLUMN refunded_amount bigint CHECK (refunded_amount BETWEEN 0 AND amount);

CREATE INDEX reservation_refunds_idx ON lodging.reservation(cancelled_at DESC,id DESC)
    WHERE refunded_amount > 0;
