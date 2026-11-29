import os
from argparse import Namespace
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit, urlunsplit
from uuid import uuid4

import asyncpg
import httpx
import pytest

from tourist_support.app import create_app
from tourist_support.auth import JwksVerifier
from tourist_support.migrate import migrate
from tourist_support.regulation_cli import run
from tourist_support.storage import RegulationStore

TEST_DB = os.getenv("SUPPORT_TEST_DATABASE_URL")
ROOT = Path(__file__).resolve().parents[1]


def database_url(role: str, password: str, database: str) -> str:
    parts = urlsplit(TEST_DB)
    return urlunsplit(parts._replace(netloc=f"{role}:{password}@{parts.netloc.rsplit('@', 1)[-1]}", path=f"/{database}"))


@asynccontextmanager
async def model_stub():
    yield object()


@pytest.mark.asyncio
@pytest.mark.skipif(not TEST_DB, reason="requires pgvector test DB")
async def test_runtime_starts_as_support_app_without_ddl_permissions(monkeypatch):
    suffix = uuid4().hex
    database = f"support_deploy_{suffix}"
    role = f"support_app_{suffix}"
    migrator = f"tourist_migrator_{suffix}"
    password = uuid4().hex
    admin = await asyncpg.connect(TEST_DB)
    try:
        await admin.execute(f"CREATE DATABASE {database}")
        await admin.execute(f"CREATE ROLE {role} LOGIN PASSWORD '{password}'")
        await admin.execute(f"CREATE ROLE {migrator} LOGIN PASSWORD '{password}'")
        parts = urlsplit(TEST_DB)
        async with RegulationStore(urlunsplit(parts._replace(path=f"/{database}"))) as owner:
            await owner.pool.execute("CREATE SCHEMA extensions")
            await owner.pool.execute("CREATE EXTENSION vector WITH SCHEMA extensions")
            await owner.pool.execute(f"CREATE SCHEMA support AUTHORIZATION {migrator}")
            await owner.pool.execute(f"GRANT USAGE ON SCHEMA extensions TO {role}, {migrator}")
            await owner.pool.execute(f"GRANT USAGE ON SCHEMA support TO {role}")
            await owner.pool.execute(f"ALTER ROLE {role} SET search_path TO support, extensions")
            await owner.pool.execute(f"""
                ALTER DEFAULT PRIVILEGES FOR ROLE {migrator} IN SCHEMA support
                    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {role};
                ALTER DEFAULT PRIVILEGES FOR ROLE {migrator} IN SCHEMA support
                    GRANT USAGE, SELECT ON SEQUENCES TO {role};
            """)
            assert not await owner.pool.fetchval("SELECT has_database_privilege($1, current_database(), 'CREATE')", role)
            assert not await owner.pool.fetchval(
                "SELECT has_database_privilege($1, current_database(), 'CREATE')", migrator,
            )
            assert not await owner.pool.fetchval("SELECT has_schema_privilege($1, 'support', 'CREATE')", role)

        async def warm(_):
            return

        monkeypatch.setattr(JwksVerifier, "warm", warm)
        monkeypatch.setenv("SUPPORT_DATABASE_URL", database_url(role, password, database))
        monkeypatch.setenv("SUPPORT_MIGRATION_DATABASE_URL", database_url(migrator, password, database))
        app = create_app(model_factory=model_stub)
        async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://fixture.test",
        ) as client:
            assert (await client.get("/health")).status_code == 200
            assert (await client.get("/ready")).status_code == 503
            await migrate()
            await migrate()
            assert (await client.get("/ready")).json() == {"status": "ready"}

        calls = []

        class Model:
            calls = SimpleNamespace(generation=0, embedding=0)

            async def embed(self, text, *, document):
                assert document
                calls.append(text)
                self.calls.embedding += 1
                return [1.0] * 768

        @asynccontextmanager
        async def embedding_model():
            yield Model()

        monkeypatch.setattr("tourist_support.regulation_cli.Vertex", embedding_model)
        args = Namespace(command="load", company=ROOT / "config/company.yaml", document=ROOT / "regulations/policy.md")
        await run(args)
        async with RegulationStore(database_url(role, password, database)) as runtime:
            active = await runtime.pool.fetchrow("SELECT version, xmin FROM support.regulation_active")
            await run(args)
            assert await runtime.pool.fetchrow("SELECT version, xmin FROM support.regulation_active") == active
            assert await runtime.pool.fetchval("SELECT count(*) FROM support.regulation_version") == 1
            assert len(await runtime.search([1.0] * 768, 5)) == 5
        assert len(calls) == 15

        monkeypatch.setenv("SUPPORT_DATABASE_URL", database_url(role, password, f"missing_{suffix}"))
        app = create_app(model_factory=model_stub)
        async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://fixture.test",
        ) as client:
            assert (await client.get("/health")).status_code == 200
            assert (await client.get("/ready")).status_code == 503
    finally:
        try:
            await admin.execute(f"DROP DATABASE IF EXISTS {database} WITH (FORCE)")
            await admin.execute(f"DROP ROLE IF EXISTS {role}")
            await admin.execute(f"DROP ROLE IF EXISTS {migrator}")
        finally:
            await admin.close()
