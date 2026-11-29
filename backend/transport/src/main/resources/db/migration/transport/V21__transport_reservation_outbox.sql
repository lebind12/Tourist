CREATE TABLE transport.outbox (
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

CREATE INDEX outbox_pending_sequence_idx ON transport.outbox (sequence) WHERE sent_at IS NULL;
CREATE INDEX outbox_pending_aggregate_idx ON transport.outbox (aggregate_id, sequence) WHERE sent_at IS NULL;

ALTER TABLE transport.reservation ADD COLUMN event_revision bigint NOT NULL DEFAULT 0;

WITH existing AS (
    UPDATE transport.reservation SET event_revision = 1
    WHERE hold_expires_at IS NOT NULL AND status <> 'SEAT_SELECTION'
    RETURNING *
), snapshots AS (
    SELECT r.*, gen_random_uuid() AS event_id, seats.labels
    FROM existing r
    LEFT JOIN LATERAL (
        SELECT string_agg(CASE WHEN r.mode = 'BUS' THEN s.seat_no
                    ELSE s.car_no || '호차 ' || s.seat_no END, ', ' ORDER BY s.car_no, s.seat_no) AS labels
        FROM transport.reservation_seat s WHERE s.reservation_id = r.id
    ) seats ON true
)
INSERT INTO transport.outbox (event_id, aggregate_id, envelope)
SELECT event_id, id, jsonb_build_object(
    'eventId', event_id, 'type', 'transport.reservation.' || CASE status
        WHEN 'PAYMENT_PENDING' THEN 'held' ELSE lower(status) END,
    'aggregateId', id, 'accountId', account_id,
    'occurredAt', coalesce(cancelled_at, paid_at, confirming_since, created_at), 'schemaVersion', 1,
    'payload', jsonb_build_object(
        'title', title, 'startsAt', starts_at, 'endsAt', ends_at, 'amount', amount, 'status', status,
        'revision', event_revision, 'snapshot', true,
        'display', jsonb_build_object('detail', detail || coalesce(' · ' || labels, ''),
            'party', passengers || '명', 'paidAt', paid_at, 'routeId', route_id,
            'selection', jsonb_build_object('tripId', trip_id::text, 'date', service_date,
                'grade', grade, 'passengers', passengers))))
FROM snapshots;
