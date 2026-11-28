CREATE TABLE IF NOT EXISTS support.socket_ticket (
    token_hash bytea PRIMARY KEY,
    conversation_id bigint NOT NULL REFERENCES support.conversation(id),
    expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS socket_ticket_expiry ON support.socket_ticket (expires_at);

CREATE TABLE IF NOT EXISTS support.socket_event (
    conversation_id bigint NOT NULL REFERENCES support.conversation(id),
    revision bigint NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY (conversation_id, revision)
);
