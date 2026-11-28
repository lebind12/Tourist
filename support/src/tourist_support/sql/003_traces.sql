CREATE TABLE IF NOT EXISTS support.turn_trace (
    id uuid PRIMARY KEY,
    source text NOT NULL CHECK (source IN ('conversation', 'lab', 'evaluation')),
    conversation_id bigint REFERENCES support.conversation(id),
    message_id uuid UNIQUE REFERENCES support.message(id),
    created_at timestamptz NOT NULL,
    question text NOT NULL,
    stages jsonb NOT NULL,
    evaluation_id text
);
CREATE INDEX IF NOT EXISTS turn_trace_recent ON support.turn_trace (source, created_at DESC);
CREATE INDEX IF NOT EXISTS turn_trace_conversation ON support.turn_trace (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support.evaluation_draft (
    trace_id uuid PRIMARY KEY REFERENCES support.turn_trace(id),
    expected text NOT NULL,
    articles text[] NOT NULL,
    saved_at timestamptz NOT NULL DEFAULT now()
);
