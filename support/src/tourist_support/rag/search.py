import os
import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from hashlib import sha256
from urllib.parse import urlencode

import asyncpg
from pydantic import BaseModel, Field

from .documents import Section
from .models import (
    EMBEDDING_DIMENSIONS,
    WEB_DATABASE_URL_ENV,
    NonBlankText,
    VertexEmbedder,
    VertexSettings,
    vector_literal,
)

CANDIDATE_LIMIT = 20
HIT_LIMIT = 6
RRF_OFFSET = 60
EXCERPT_LENGTH = 300
KEYWORD = re.compile(r"[\w.-]+")
ADR_NUMBER = re.compile(r"\badr[\s-]+([0-9]{4})(?![a-z0-9])", re.IGNORECASE)

HYBRID_SEARCH = """
WITH semantic AS (
    SELECT path, section_id,
           row_number() OVER (ORDER BY embedding OPERATOR(public.<=>) $1::public.vector,
                                       path, position) AS rank
    FROM project_rag.chunks
    ORDER BY rank
    LIMIT $5
), searchable AS (
    SELECT d.path, c.section_id, c.position,
           lower(d.path) AS full_path,
           lower(regexp_replace(d.path, '^.*/', '')) AS filename,
           d.path LIKE 'docs/adr/%' AS adr_path,
           substring(lower(d.title) from '^adr[[:space:]-]+([0-9]{4})(?:[^a-z0-9]|$)') AS adr_title_number,
           lower(concat_ws(' ', d.title, c.heading, c.text, d.path)) AS contents
    FROM project_rag.documents d JOIN project_rag.chunks c USING (path)
), matches AS (
    SELECT path, section_id, position,
           CASE
               WHEN full_path = $4 THEN 2
               WHEN filename = $4 OR filename = ANY($2::text[])
                    OR (adr_path AND (
                        adr_title_number = ANY($3::text[])
                        OR substring(filename from '^([0-9]{4})(?:[-_.]|$)') = ANY($3::text[])
                    )) THEN 1
               ELSE 0
           END AS identifier_priority,
           (SELECT count(*) FROM unnest($2::text[]) AS term
            WHERE strpos(contents, term) > 0) AS matches
    FROM searchable
), keyword AS (
    SELECT path, section_id, identifier_priority,
           row_number() OVER (ORDER BY identifier_priority DESC, matches DESC, path, position) AS rank
    FROM matches
    WHERE identifier_priority > 0 OR matches > 0
    ORDER BY rank
    LIMIT $5
), fused AS (
    SELECT path, section_id, max(identifier_priority) AS identifier_priority,
           sum(1.0::double precision / ($6::integer + rank)) AS score
    FROM (
        SELECT path, section_id, 0 AS identifier_priority, rank FROM semantic
        UNION ALL
        SELECT path, section_id, identifier_priority, rank FROM keyword
    ) AS candidates
    GROUP BY path, section_id
)
SELECT d.path, d.version, d.title, d.kind, d.status, c.section_id, c.heading, c.text,
       f.identifier_priority
FROM fused f JOIN project_rag.chunks c USING (path, section_id)
             JOIN project_rag.documents d USING (path)
ORDER BY f.score DESC, c.path, c.position
"""


class PublicHit(BaseModel):
    id: NonBlankText
    title: NonBlankText
    heading: NonBlankText
    excerpt: str
    url: str = Field(pattern=r"^/project/source\?")
    kind: str
    status: str


class Hit(PublicHit):
    # Chat can ground answers in the same snapshot that produced the citation.
    text: str = Field(exclude=True, repr=False)


class Source(BaseModel):
    title: str
    sections: list[Section]


class SourceChanged(BaseModel):
    latestUrl: str


class SearchUnavailable(Exception):
    pass


@asynccontextmanager
async def _web_connection() -> AsyncIterator[asyncpg.Connection]:
    database_url = os.getenv(WEB_DATABASE_URL_ENV)
    if not database_url:
        raise SearchUnavailable
    try:
        connection = await asyncpg.connect(database_url, timeout=5, command_timeout=10)
        try:
            yield connection
        finally:
            await connection.close(timeout=5)
    except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError, ValueError) as exc:
        raise SearchUnavailable from exc


def _source_url(path: str, version: str, section: str) -> str:
    params = urlencode({"path": path, "version": version, "section": section})
    return f"/project/source?{params}"


async def retrieve(query: str) -> list[Hit]:
    """Return the six highest ranked indexed sections for a validated query."""
    query = query.strip()
    try:
        settings = VertexSettings.from_env()
        async with settings.client(settings.embedding_location) as client:
            [embedding] = await VertexEmbedder(client, settings.embedding_model).embed(
                [query], "query"
            )
    except Exception as exc:
        # Vertex can fail during ADC discovery, client setup, or the request itself.
        raise SearchUnavailable from exc

    terms = sorted(
        {
            term
            for match in KEYWORD.findall(query.lower())
            if (term := match.strip(".-"))
        }
    )
    async with (
        _web_connection() as connection,
        connection.transaction(isolation="repeatable_read", readonly=True),
    ):
        state = await connection.fetchrow(
            """SELECT embedding_model, embedding_dimensions
               FROM project_rag.index_state WHERE singleton"""
        )
        if state is not None and tuple(state) != (
            settings.embedding_model,
            EMBEDDING_DIMENSIONS,
        ):
            raise SearchUnavailable
        rows = await connection.fetch(
            HYBRID_SEARCH,
            vector_literal(embedding),
            terms,
            ADR_NUMBER.findall(query),
            query.lower().replace("\x00", ""),
            CANDIDATE_LIMIT,
            RRF_OFFSET,
        )

    # Within the highest identifier priority, pin the first hit in fused order.
    pinned_index = max(
        range(len(rows)),
        key=lambda index: rows[index]["identifier_priority"],
        default=None,
    )
    if pinned_index is not None and rows[pinned_index]["identifier_priority"]:
        rows.insert(0, rows.pop(pinned_index))
    hits = []
    for row in rows[:HIT_LIMIT]:
        url = _source_url(row["path"], row["version"], row["section_id"])
        hits.append(
            Hit(
                id=sha256(url.encode()).hexdigest(),
                title=row["title"],
                heading=row["heading"],
                excerpt=row["text"][:EXCERPT_LENGTH],
                url=url,
                kind=row["kind"],
                status=row["status"],
                text=row["text"],
            )
        )
    return hits


async def read_source(
    path: str, version: str, section: str
) -> Source | SourceChanged | None:
    """Look up the published document and sections together by their database key."""
    if "\x00" in path:
        return None
    async with _web_connection() as connection:
        rows = await connection.fetch(
            """SELECT d.title, d.version, c.section_id, c.heading, c.text
               FROM project_rag.documents d JOIN project_rag.chunks c USING (path)
               WHERE d.path = $1 ORDER BY c.position""",
            path,
        )
    if not rows:
        return None

    current = rows[0]
    has_section = any(row["section_id"] == section for row in rows)
    if version != current["version"]:
        latest_section = section if has_section else current["section_id"]
        return SourceChanged(
            latestUrl=_source_url(path, current["version"], latest_section)
        )
    if not has_section:
        return None
    return Source(
        title=current["title"],
        sections=[
            Section(row["section_id"], row["heading"], row["text"]) for row in rows
        ],
    )
