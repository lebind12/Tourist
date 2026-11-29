ALTER TABLE lodging.reservation
    ADD COLUMN confirming_since timestamptz,
    ADD COLUMN payment_check_after timestamptz,
    ADD CONSTRAINT reservation_confirming_fields CHECK (
        status <> 'CONFIRMING' OR (
            payment_key IS NOT NULL AND confirming_since IS NOT NULL AND payment_check_after IS NOT NULL
        )
    );

CREATE INDEX reservation_payment_due_idx ON lodging.reservation(payment_check_after,id)
    WHERE status = 'CONFIRMING';

CREATE TABLE lodging.payment_customer (
    account_id uuid PRIMARY KEY,
    customer_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);

CREATE TABLE lodging.payment_reconciliation (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reservation_id text NOT NULL REFERENCES lodging.reservation(id),
    source text NOT NULL CHECK (source IN ('BATCH','WEBHOOK')),
    provider_result text NOT NULL,
    resolution text NOT NULL CHECK (resolution IN ('CONFIRMED','EXPIRED','REMAINING')),
    checked_at timestamptz NOT NULL
);
CREATE INDEX payment_reconciliation_recent_idx ON lodging.payment_reconciliation(checked_at DESC,id DESC);
