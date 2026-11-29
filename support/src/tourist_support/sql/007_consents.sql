CREATE TABLE IF NOT EXISTS support.pending_lookup (
    conversation_id bigint PRIMARY KEY REFERENCES support.conversation(id),
    request_id uuid NOT NULL UNIQUE REFERENCES support.message(id),
    surface_id uuid NOT NULL UNIQUE,
    reservation_id text,
    confirmation boolean NOT NULL,
    expires_at timestamptz NOT NULL
);
