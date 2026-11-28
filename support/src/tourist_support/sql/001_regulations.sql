CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA IF NOT EXISTS support;

CREATE TABLE IF NOT EXISTS support.regulation_version (
    version text PRIMARY KEY,
    loaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS support.regulation_article (
    version text NOT NULL REFERENCES support.regulation_version(version),
    number text NOT NULL,
    title text NOT NULL,
    text text NOT NULL,
    scope text,
    embedding vector(768) NOT NULL,
    PRIMARY KEY (version, number)
);

CREATE INDEX IF NOT EXISTS regulation_cosine ON support.regulation_article
    USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS support.regulation_active (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    version text NOT NULL REFERENCES support.regulation_version(version)
);
