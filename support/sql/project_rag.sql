-- Apply as a database administrator with pgvector and role creation available.
-- Grant the two group roles to separate login roles used by the web and index DSNs.
BEGIN;

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
CREATE SCHEMA IF NOT EXISTS project_rag;

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tourist_project_rag_web') THEN
        CREATE ROLE tourist_project_rag_web NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tourist_project_rag_index') THEN
        CREATE ROLE tourist_project_rag_index NOLOGIN;
    END IF;
END
$$;

CREATE TABLE IF NOT EXISTS project_rag.documents (
    path text PRIMARY KEY,
    version text NOT NULL,
    source_commit text NOT NULL,
    title text NOT NULL,
    kind text NOT NULL,
    status text NOT NULL
);

CREATE TABLE IF NOT EXISTS project_rag.chunks (
    path text NOT NULL REFERENCES project_rag.documents (path) ON DELETE CASCADE,
    section_id text NOT NULL,
    position integer NOT NULL,
    heading text NOT NULL,
    text text NOT NULL,
    embedding public.vector(768) NOT NULL,
    PRIMARY KEY (path, section_id),
    UNIQUE (path, position)
);

CREATE TABLE IF NOT EXISTS project_rag.index_state (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    commit_sha text NOT NULL,
    embedding_model text NOT NULL,
    embedding_dimensions integer NOT NULL,
    section_version integer NOT NULL
);

REVOKE ALL ON SCHEMA project_rag FROM PUBLIC;
REVOKE ALL ON TABLE project_rag.documents, project_rag.chunks, project_rag.index_state FROM PUBLIC;
GRANT USAGE ON SCHEMA project_rag, public TO tourist_project_rag_web, tourist_project_rag_index;
GRANT SELECT ON project_rag.documents, project_rag.chunks, project_rag.index_state
    TO tourist_project_rag_web;
GRANT SELECT (path), INSERT, DELETE ON project_rag.documents TO tourist_project_rag_index;
GRANT INSERT ON project_rag.chunks TO tourist_project_rag_index;
GRANT SELECT, INSERT, UPDATE ON project_rag.index_state TO tourist_project_rag_index;

COMMIT;
