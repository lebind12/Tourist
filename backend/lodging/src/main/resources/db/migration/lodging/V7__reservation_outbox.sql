CREATE TABLE lodging.outbox (
    sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id uuid NOT NULL UNIQUE,
    aggregate_id text NOT NULL,
    envelope jsonb NOT NULL,
    traceparent text,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at timestamptz NOT NULL DEFAULT '-infinity',
    sent_at timestamptz
);

CREATE INDEX outbox_pending_sequence_idx ON lodging.outbox (sequence) WHERE sent_at IS NULL;
CREATE INDEX outbox_pending_aggregate_idx ON lodging.outbox (aggregate_id, sequence) WHERE sent_at IS NULL;

ALTER TABLE lodging.reservation ADD COLUMN event_revision bigint NOT NULL DEFAULT 0;

WITH existing AS (
    UPDATE lodging.reservation SET event_revision = 1 RETURNING *
), snapshots AS (
    SELECT r.*, gen_random_uuid() AS event_id, l.name AS title, t.name AS detail, l.lng, l.lat,
           (r.check_in + coalesce(l.checkin_time, time '15:00')) AT TIME ZONE 'Asia/Seoul' AS starts_at,
           (r.check_out + coalesce(l.checkout_time, time '11:00')) AT TIME ZONE 'Asia/Seoul' AS ends_at
    FROM existing r JOIN lodging.lodging l ON l.id = r.lodging_id
    JOIN lodging.room_type t ON t.id = r.room_type_id
)
INSERT INTO lodging.outbox (event_id, aggregate_id, envelope)
SELECT event_id, id, jsonb_build_object(
    'eventId', event_id, 'type', 'lodging.reservation.' || CASE status
        WHEN 'PAYMENT_PENDING' THEN 'held' ELSE lower(status) END,
    'aggregateId', id, 'accountId', account_id, 'occurredAt', updated_at, 'schemaVersion', 1,
    'payload', jsonb_build_object(
        'title', title, 'startsAt', starts_at, 'endsAt', ends_at, 'amount', amount, 'status', status,
        'revision', event_revision, 'snapshot', true,
        'display', jsonb_build_object('detail', detail, 'party', guests || '명', 'paidAt', paid_at,
            'point', jsonb_build_array(lng, lat), 'selection', jsonb_build_object(
                'lodgingId', lodging_id::text, 'roomId', room_type_id::text,
                'checkIn', check_in, 'checkOut', check_out, 'guests', guests))))
FROM snapshots;
