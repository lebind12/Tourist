UPDATE transport.reservation
SET ends_at = starts_at + interval '24 hours'
WHERE ends_at = starts_at;

ALTER TABLE transport.reservation
    ADD CONSTRAINT transport_reservation_positive_duration CHECK (ends_at > starts_at);

-- V21 can generate zero-duration snapshots before this migration runs on a V20 database.
UPDATE transport.outbox AS event
SET envelope = jsonb_set(event.envelope, '{payload,endsAt}', to_jsonb(reservation.ends_at))
FROM transport.reservation AS reservation
WHERE reservation.id = event.aggregate_id AND event.sent_at IS NULL
  AND event.envelope #>> '{payload,startsAt}' = event.envelope #>> '{payload,endsAt}';

-- If a preview version already published an invalid event, repair the member view with a new snapshot.
WITH repaired AS (
    UPDATE transport.reservation AS reservation
    SET event_revision = event_revision + 1
    WHERE EXISTS (
        SELECT 1 FROM transport.outbox AS event
        WHERE event.aggregate_id = reservation.id AND event.sent_at IS NOT NULL
          AND event.envelope #>> '{payload,startsAt}' = event.envelope #>> '{payload,endsAt}'
    )
    RETURNING id, ends_at, event_revision
), snapshots AS (
    SELECT repaired.*, gen_random_uuid() AS event_id, latest.envelope
    FROM repaired
    JOIN LATERAL (
        SELECT envelope FROM transport.outbox
        WHERE aggregate_id = repaired.id ORDER BY sequence DESC LIMIT 1
    ) AS latest ON true
)
INSERT INTO transport.outbox (event_id, aggregate_id, envelope)
SELECT event_id, id, envelope || jsonb_build_object(
    'eventId', event_id, 'occurredAt', now(),
    'payload', (envelope -> 'payload') || jsonb_build_object(
        'endsAt', ends_at, 'revision', event_revision, 'snapshot', true))
FROM snapshots;
