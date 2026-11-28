CREATE TABLE IF NOT EXISTS support.conversation (
    id bigint GENERATED ALWAYS AS IDENTITY (START WITH 1042) PRIMARY KEY,
    owner_id uuid NOT NULL,
    customer text NOT NULL,
    topic text NOT NULL,
    status text NOT NULL DEFAULT 'BOT' CHECK (status IN ('BOT', 'WAITING_AGENT', 'ASSIGNED', 'RESOLVED')),
    agent_id uuid,
    agent text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    revision bigint NOT NULL DEFAULT 0,
    message_count integer NOT NULL DEFAULT 0,
    last_message text,
    handoff jsonb
);

CREATE INDEX IF NOT EXISTS conversation_owner ON support.conversation (owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS support.message (
    id uuid PRIMARY KEY,
    conversation_id bigint NOT NULL REFERENCES support.conversation(id),
    position integer NOT NULL,
    role text NOT NULL CHECK (role IN ('MEMBER', 'BOT', 'AGENT')),
    author text NOT NULL,
    text text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    citations jsonb NOT NULL DEFAULT '[]'::jsonb,
    reservation jsonb,
    answer_kind text,
    reaction text CHECK (reaction IN ('LIKE', 'DISLIKE')),
    reaction_at timestamptz,
    UNIQUE (conversation_id, position)
);
