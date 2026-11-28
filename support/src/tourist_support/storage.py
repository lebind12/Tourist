import hashlib
import json
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import asdict
from pathlib import Path

import asyncpg

from .regulations import Article, vector_literal
from .traces import model_observation

SQL = Path(__file__).with_name("sql")
EMBEDDING_VERSION = "gemini-embedding-001:768:RETRIEVAL_DOCUMENT"


class RegulationStore:
    def __init__(self, dsn: str):
        self.dsn = dsn

    async def __aenter__(self):
        self.pool = await asyncpg.create_pool(self.dsn, min_size=1, max_size=10, command_timeout=30)
        return self

    async def __aexit__(self, *_):
        await self.pool.close()

    async def migrate(self):
        async with self.pool.acquire() as conn, conn.transaction():
            await conn.execute("SELECT pg_advisory_xact_lock(hashtext('tourist-support-migrate'))")
            for path in sorted(SQL.glob("*.sql")):
                await conn.execute(path.read_text(encoding="utf-8"))

    async def load(
        self,
        articles: Sequence[Article],
        embed: Callable[[str], Awaitable[Sequence[float]]],
    ) -> str:
        if not articles:
            raise ValueError("적재할 규정이 없습니다")
        payload = json.dumps([EMBEDDING_VERSION, [asdict(row) for row in articles]], ensure_ascii=False)
        version = hashlib.sha256(payload.encode()).hexdigest()
        await self.migrate()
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
                   ON CONFLICT (singleton) DO UPDATE SET version = excluded.version""",
                version,
            )
        return version

    async def search(self, embedding: Sequence[float], limit: int, include_cart: bool = False) -> list[Article]:
        async with self.pool.acquire() as conn, conn.transaction():
            await conn.execute("SET LOCAL hnsw.iterative_scan = strict_order")
            rows = await conn.fetch(
                """SELECT a.number, a.title, a.text, a.scope, 1 - (a.embedding <=> $1::text::vector) AS score
                   FROM support.regulation_article a
                   JOIN support.regulation_active active ON a.version = active.version
                   WHERE a.scope IS NULL OR ($3 AND a.scope = 'cart')
                   ORDER BY a.embedding <=> $1::text::vector LIMIT $2""",
                vector_literal(embedding),
                limit,
                include_cart,
            )
        model_observation(rankings=[
            {"rank": rank, "number": row["number"], "title": row["title"], "score": row["score"]}
            for rank, row in enumerate(rows, start=1)
        ])
        return [Article(row["number"], row["title"], row["text"], row["scope"]) for row in rows]
