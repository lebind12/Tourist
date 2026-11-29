CREATE TABLE IF NOT EXISTS support.pending_lookup_target (
    conversation_id bigint PRIMARY KEY REFERENCES support.conversation(id),
    confirmation boolean NOT NULL,
    excluded_ids text[] NOT NULL,
    expires_at timestamptz NOT NULL
);
