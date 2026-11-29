CREATE TABLE ${schema}.outbox (
    sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id uuid NOT NULL UNIQUE,
    aggregate_id text NOT NULL,
    envelope jsonb NOT NULL,
    traceparent text,
    tracestate text,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at timestamptz NOT NULL DEFAULT '-infinity',
    sent_at timestamptz
);

CREATE INDEX outbox_pending_sequence_idx ON ${schema}.outbox (sequence) WHERE sent_at IS NULL;
CREATE INDEX outbox_pending_aggregate_idx ON ${schema}.outbox (aggregate_id, sequence) WHERE sent_at IS NULL;
