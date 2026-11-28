CREATE TABLE IF NOT EXISTS support.evaluation_run (
    id uuid PRIMARY KEY,
    finished_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    question_count integer NOT NULL CHECK (question_count > 0),
    wrong_count integer NOT NULL CHECK (wrong_count BETWEEN 0 AND question_count),
    search_total integer NOT NULL CHECK (search_total BETWEEN 0 AND question_count),
    search_correct integer NOT NULL CHECK (search_correct BETWEEN 0 AND search_total),
    generation_calls integer NOT NULL CHECK (generation_calls >= 0),
    embedding_calls integer NOT NULL CHECK (embedding_calls >= 0),
    wrong_questions jsonb NOT NULL,
    regulation_version text,
    question_digest text
);

CREATE INDEX IF NOT EXISTS evaluation_run_finished ON support.evaluation_run (finished_at DESC);
CREATE INDEX IF NOT EXISTS message_support_window ON support.message (created_at);
CREATE INDEX IF NOT EXISTS message_reactions_window ON support.message (reaction_at) WHERE reaction IS NOT NULL;
