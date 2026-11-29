import asyncio
import os
from argparse import Namespace
from contextlib import AsyncExitStack, asynccontextmanager, suppress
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
from tourist_support.storage import MigrationError, RegulationStore

TEST_DB = os.getenv("SUPPORT_TEST_DATABASE_URL")
ROOT = Path(__file__).resolve().parents[1]


def database_url(role: str, password: str, database: str) -> str:
    parts = urlsplit(TEST_DB)
    return urlunsplit(parts._replace(netloc=f"{role}:{password}@{parts.netloc.rsplit('@', 1)[-1]}", path=f"/{database}"))


@pytest.mark.asyncio
@pytest.mark.skipif(not TEST_DB, reason="requires PostgreSQL test DB")
async def test_readiness_deadline_with_an_unresponsive_database(monkeypatch):
    database = urlsplit(TEST_DB)
    async with RegulationStore(TEST_DB) as store:
        await store.migrate()

    connections = set()
    database_responses = asyncio.Event()
    database_responses.set()

    async def relay(reader, writer, *, from_database=False):
        try:
            while data := await reader.read(65536):
                if from_database:
                    await database_responses.wait()
                writer.write(data)
                await writer.drain()
        finally:
            writer.close()

    async def proxy(reader, writer):
        connections.add(writer)
        try:
            db_reader, db_writer = await asyncio.open_connection(database.hostname, database.port or 5432)
            responses = asyncio.create_task(relay(db_reader, writer, from_database=True))
            try:
                await relay(reader, db_writer)
            finally:
                responses.cancel()
                await asyncio.gather(responses, return_exceptions=True)
                db_writer.close()
                with suppress(OSError):
                    await db_writer.wait_closed()
        finally:
            writer.close()
            with suppress(OSError):
                await writer.wait_closed()
            connections.remove(writer)

    async def warm(_):
        return

    monkeypatch.setattr(JwksVerifier, "warm", warm)
    async with await asyncio.start_server(proxy, "127.0.0.1", 0) as listener:
        host, port = listener.sockets[0].getsockname()
        credentials = database.netloc.rpartition("@")[0]
        netloc = f"{credentials}@{host}:{port}" if credentials else f"{host}:{port}"
        monkeypatch.setenv("SUPPORT_DATABASE_URL", urlunsplit(database._replace(netloc=netloc)))
        app = create_app(model_factory=model_stub)
        async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://fixture.test",
        ) as client:
            assert (await client.get("/ready")).status_code == 200
            assert len(connections) == 1
            original_connections = connections.copy()
            database_responses.clear()

            async def unavailable():
                loop = asyncio.get_running_loop()
                started = loop.time()
                response = await client.get("/ready")
                elapsed = loop.time() - started
                assert response.status_code == 503
                assert response.json()["code"] == "SUPPORT_UNAVAILABLE"
                assert elapsed < 2, f"/ready took {elapsed:.3f}s"

            try:
                for parallelism in (1, 3, 3):
                    async with asyncio.timeout(5), asyncio.TaskGroup() as pending:
                        for _ in range(parallelism):
                            pending.create_task(unavailable())
                    assert connections == original_connections
            finally:
                database_responses.set()
            assert (await client.get("/ready")).json() == {"status": "ready"}
            assert connections == original_connections


@asynccontextmanager
async def model_stub():
    yield object()


@pytest.mark.asyncio
@pytest.mark.skipif(not TEST_DB, reason="requires PostgreSQL test DB")
async def test_readiness_caps_server_sessions_during_lock_waits(monkeypatch):
    async with RegulationStore(TEST_DB) as store:
        await store.migrate()

    async def warm(_):
        return

    monkeypatch.setattr(JwksVerifier, "warm", warm)
    monkeypatch.setenv("SUPPORT_DATABASE_URL", TEST_DB)
    monkeypatch.setenv("SUPPORT_DB_POOL_MAX", "4")
    app = create_app(model_factory=model_stub)
    admin = await asyncpg.connect(TEST_DB)
    try:
        async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://fixture.test",
        ) as client, AsyncExitStack() as held:
            common_pids = {
                (await held.enter_async_context(app.state.runtime.conversations.pool.acquire())).get_server_pid()
                for _ in range(4)
            }

            async def sample():
                await admin.execute("SELECT pg_stat_clear_snapshot()")
                return await admin.fetch("""
                    SELECT pid, wait_event_type, wait_event
                    FROM pg_stat_activity
                    WHERE datname = current_database() AND backend_type = 'client backend'
                        AND pid <> pg_backend_pid()
                    ORDER BY pid
                """)

            async def probe(expected):
                started = asyncio.get_running_loop().time()
                response = await client.get("/ready")
                elapsed = asyncio.get_running_loop().time() - started
                assert response.status_code == expected, response.text
                assert elapsed < 2, f"/ready took {elapsed:.3f}s"
                assert response.json()["code" if expected == 503 else "status"] == (
                    "SUPPORT_UNAVAILABLE" if expected == 503 else "ready"
                )
                return elapsed

            normal_elapsed = await probe(200)
            baseline = await sample()
            print(f"normal 200 {normal_elapsed:.3f}s: {[tuple(row) for row in baseline]}")
            assert len(baseline) == 5
            peak = 0
            async with admin.transaction():
                await admin.execute("LOCK TABLE support.pending_lookup IN ACCESS EXCLUSIVE MODE")
                for wave, cancel_early in enumerate((False, False, True, True), 1):
                    cancel_at = asyncio.get_running_loop().time() + 0.15
                    async with asyncio.TaskGroup() as pending:
                        requests = [pending.create_task(probe(503)) for _ in range(3)]
                        during_peak = 0
                        async with asyncio.timeout(3):
                            while not all(request.done() for request in requests):
                                during = await sample()
                                during_peak = max(during_peak, len(during))
                                if cancel_early and asyncio.get_running_loop().time() >= cancel_at:
                                    assert any(row["wait_event_type"] == "Lock" for row in during)
                                    for request in requests:
                                        request.cancel()
                                    break
                                await asyncio.sleep(0.025)
                    after = await sample()
                    peak = max(peak, during_peak, len(after))
                    assert common_pids <= {row["pid"] for row in after}
                    if cancel_early:
                        assert all(request.cancelled() for request in requests)
                        outcome = "3 early cancellations"
                    else:
                        outcome = f"3 x 503 in {[round(request.result(), 3) for request in requests]}s"
                    print(f"locked wave {wave}, {outcome}, peak {during_peak}: {[tuple(row) for row in after]}")
                assert peak <= 5, f"PostgreSQL reported {peak} app sessions while the table was locked"

            recovery_elapsed = await probe(200)
            recovered = await sample()
            print(f"recovered 200 {recovery_elapsed:.3f}s: {[tuple(row) for row in recovered]}")
            assert len(recovered) <= 5
    finally:
        await admin.close()


@pytest.mark.asyncio
async def test_migrate_refuses_implicit_connection_defaults(monkeypatch):
    for name in ("SUPPORT_MIGRATION_DATABASE_URL", "PGHOST", "PGPORT", "PGDATABASE", "PGUSER"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("PGHOST", "fixture.invalid")
    with pytest.raises(MigrationError, match="Missing: PGPORT, PGDATABASE, PGUSER"):
        await migrate()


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
            await owner.pool.execute("CREATE EXTENSION vector WITH SCHEMA public")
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
        monkeypatch.setenv("SUPPORT_DB_POOL_MAX", "4")
        monkeypatch.setenv("SUPPORT_MIGRATION_DATABASE_URL", database_url(migrator, password, database))
        app = create_app(model_factory=model_stub)
        async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://fixture.test",
        ) as client:
            assert (await client.get("/health")).status_code == 200
            assert (await client.get("/ready")).status_code == 503
            with pytest.raises(MigrationError, match="Expected pgvector in extensions, found public"):
                await migrate()
            async with RegulationStore(urlunsplit(parts._replace(path=f"/{database}"))) as owner:
                await owner.pool.execute("ALTER EXTENSION vector SET SCHEMA extensions")
            await migrate()
            await migrate()
            assert (await client.get("/ready")).json() == {"status": "ready"}

            pool = app.state.runtime.conversations.pool
            async with pool.acquire() as conn, conn.transaction():
                await conn.execute("SELECT 1 FROM support.socket_ticket LIMIT 0")
                async with asyncio.timeout(5):
                    with pytest.raises(MigrationError, match="timed out waiting for a database lock"):
                        await migrate()
            await migrate()

            async with AsyncExitStack() as held:
                for _ in range(4):
                    await held.enter_async_context(pool.acquire())
                assert pool.get_idle_size() == 0
                ready = await client.get("/ready")
                assert ready.status_code == 200, ready.text
                assert await admin.fetchval(
                    "SELECT count(*) FROM pg_stat_activity WHERE datname=$1 AND usename=$2",
                    database, role,
                ) == 5

            await admin.execute(f"ALTER DATABASE {database} ALLOW_CONNECTIONS false")
            try:
                await admin.fetch("SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE datname=$1", database)
                assert (await client.get("/health")).status_code == 200
                assert (await client.get("/ready")).status_code == 503
            finally:
                await admin.execute(f"ALTER DATABASE {database} ALLOW_CONNECTIONS true")
            assert (await client.get("/ready")).status_code == 200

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
