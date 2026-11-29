import asyncio
import hashlib
import json
import os
from collections.abc import Awaitable, Callable, Sequence
from contextlib import asynccontextmanager, suppress
from contextvars import ContextVar
from dataclasses import asdict
from pathlib import Path

import asyncpg

from .regulations import Article, vector_literal
from .traces import model_observation

SQL = Path(__file__).with_name("sql")
EMBEDDING_VERSION = "gemini-embedding-001:768:RETRIEVAL_DOCUMENT"
turn_connection: ContextVar[tuple[asyncpg.Pool, asyncpg.Connection] | None] = ContextVar(
    "turn_connection", default=None,
)


class MigrationError(RuntimeError):
    pass


class RegulationStore:
    def __init__(self, dsn: str | None):
        self.dsn = dsn
        self.pinned_version: str | None = None

    async def __aenter__(self):
        self.pool = await asyncpg.create_pool(
            self.dsn, min_size=0, max_size=int(os.getenv("SUPPORT_DB_POOL_MAX", "10")), command_timeout=30,
        )
        return self

    async def __aexit__(self, *_):
        # asyncpg terminates the pool when graceful close is cancelled.
        with suppress(TimeoutError):
            async with asyncio.timeout(1.0):
                await self.pool.close()

    async def migrate(self, *, vector_schema: str = "public"):
        if vector_schema not in {"extensions", "public"}:
            raise MigrationError("SUPPORT_VECTOR_SCHEMA must be extensions or public.")
        try:
            async with self.pool.acquire() as conn, conn.transaction():
                await conn.execute("SET LOCAL lock_timeout = '2s'")
                await conn.execute("SELECT pg_advisory_xact_lock(hashtext('tourist-support-migrate'))")
                installed = await conn.fetchval(
                    """SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
                       WHERE e.extname='vector'""",
                )
                if installed is None and vector_schema == "public":
                    await conn.execute("CREATE EXTENSION vector WITH SCHEMA public")
                elif installed != vector_schema:
                    raise MigrationError(f"Expected pgvector in {vector_schema}, found {installed or 'no installation'}.")
                if not await conn.fetchval("SELECT to_regnamespace('support')"):
                    await conn.execute("CREATE SCHEMA support")
                await conn.execute(f"SET LOCAL search_path TO pg_catalog, {vector_schema}")
                for path in sorted(SQL.glob("*.sql")):
                    await conn.execute(path.read_text(encoding="utf-8"))
        except asyncpg.LockNotAvailableError as exc:
            raise MigrationError("Support migration timed out waiting for a database lock (2s). Retry when idle.") from exc

    async def load(
        self,
        articles: Sequence[Article],
        embed: Callable[[str], Awaitable[Sequence[float]]],
    ) -> str:
        if not articles:
            raise ValueError("적재할 규정이 없습니다")
        payload = json.dumps([EMBEDDING_VERSION, [asdict(row) for row in articles]], ensure_ascii=False)
        version = hashlib.sha256(payload.encode()).hexdigest()
        async with self.pool.acquire() as conn, conn.transaction():
            await conn.execute("SELECT pg_advisory_xact_lock(hashtext('tourist-support-regulations'))")
            exists = await conn.fetchval(
                "SELECT 1 FROM support.regulation_version WHERE version = $1", version
            )
            if not exists:
                rows = []
                for article in articles:
                    embedding = vector_literal(await embed(f"{article.label}\n{article.text}"))
                    rows.append((version, article.number, article.title, article.text, article.scope, embedding))
                await conn.execute("INSERT INTO support.regulation_version VALUES ($1, now())", version)
                await conn.executemany(
                    """INSERT INTO support.regulation_article
                        (version, number, title, text, scope, embedding)
                        VALUES ($1, $2, $3, $4, $5, $6::text::vector)""",
                    rows,
                )
            await conn.execute(
                """INSERT INTO support.regulation_active (version) VALUES ($1)
                   ON CONFLICT (singleton) DO UPDATE SET version = excluded.version
                   WHERE regulation_active.version <> excluded.version""",
                version,
            )
        return version

    @asynccontextmanager
    async def _search_connection(self):
        binding = turn_connection.get()
        if binding and binding[0] is self.pool:
            yield binding[1]
        else:
            async with self.pool.acquire() as conn, conn.transaction():
                yield conn

    async def search(self, embedding: Sequence[float], limit: int, include_cart: bool = False) -> list[Article]:
        async with self._search_connection() as conn:
            await conn.execute("SET LOCAL hnsw.iterative_scan = strict_order")
            rows = await conn.fetch(
                """SELECT a.number, a.title, a.text, a.scope, 1 - (a.embedding <=> $1::text::vector) AS score
                   FROM support.regulation_article a
                   WHERE a.version = COALESCE($4::text, (SELECT version FROM support.regulation_active))
                     AND (a.scope IS NULL OR ($3 AND a.scope = 'cart'))
                   ORDER BY a.embedding <=> $1::text::vector LIMIT $2""",
                vector_literal(embedding),
                limit,
                include_cart,
                self.pinned_version,
            )
        model_observation(rankings=[
            {"rank": rank, "number": row["number"], "title": row["title"], "score": row["score"]}
            for rank, row in enumerate(rows, start=1)
        ])
        return [Article(row["number"], row["title"], row["text"], row["scope"]) for row in rows]
