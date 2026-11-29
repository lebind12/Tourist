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
import pytest_asyncio

from tourist_support.app import create_app
from tourist_support.auth import JwksVerifier, Member
from tourist_support.migrate import migrate
from tourist_support.regulation_cli import run
from tourist_support.storage import MigrationError, RegulationStore

TEST_DB = os.getenv("SUPPORT_TEST_DATABASE_URL")
ROOT = Path(__file__).resolve().parents[1]


def database_url(role: str, password: str, database: str) -> str:
    parts = urlsplit(TEST_DB)
    return urlunsplit(parts._replace(netloc=f"{role}:{password}@{parts.netloc.rsplit('@', 1)[-1]}", path=f"/{database}"))


@asynccontextmanager
async def database_proxy():
    database = urlsplit(TEST_DB)
    connections = {}
    all_responses = asyncio.Event()
    all_responses.set()

    async def relay(reader, writer, *, responses=None):
        try:
            while True:
                data = await reader.read(65536)
                if responses is not None:
                    await all_responses.wait()
                    await responses.wait()
                if not data:
                    break
                writer.write(data)
                await writer.drain()
        finally:
            writer.close()

    async def proxy(reader, writer):
        responses = asyncio.Event()
        responses.set()
        connections[writer] = responses
        try:
            db_reader, db_writer = await asyncio.open_connection(database.hostname, database.port or 5432)
            downstream = asyncio.create_task(relay(db_reader, writer, responses=responses))
            try:
                await relay(reader, db_writer)
            finally:
                downstream.cancel()
                await asyncio.gather(downstream, return_exceptions=True)
                db_writer.close()
                with suppress(OSError):
                    await db_writer.wait_closed()
        finally:
            writer.close()
            with suppress(OSError):
                await writer.wait_closed()
            connections.pop(writer)

    async with await asyncio.start_server(proxy, "127.0.0.1", 0) as listener:
        host, port = listener.sockets[0].getsockname()
        credentials = database.netloc.rpartition("@")[0]
        netloc = f"{credentials}@{host}:{port}" if credentials else f"{host}:{port}"
        yield urlunsplit(database._replace(netloc=netloc)), connections, all_responses


@pytest_asyncio.fixture
async def readiness_app(monkeypatch):
    if not TEST_DB:
        pytest.skip("requires PostgreSQL test DB")
    async with RegulationStore(TEST_DB) as store:
        await store.migrate()

    async def warm(_):
        return

    monkeypatch.setattr(JwksVerifier, "warm", warm)
    monkeypatch.setenv("SUPPORT_DB_POOL_MAX", "4")

    @asynccontextmanager
    async def run_app(dsn):
        monkeypatch.setenv("SUPPORT_DATABASE_URL", dsn)
        app = create_app(model_factory=model_stub)
        async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://fixture.test",
        ) as client:
            yield app.state.runtime, client

    return run_app


async def readiness_status(client, expected):
    started = asyncio.get_running_loop().time()
    response = await client.get("/ready")
    elapsed = asyncio.get_running_loop().time() - started
    assert elapsed < 2, f"/ready took {elapsed:.3f}s"
    assert response.status_code == expected, response.text
    assert response.json()["status" if expected == 200 else "code"] == (
        "ready" if expected == 200 else "SUPPORT_UNAVAILABLE"
    )
    return elapsed


@pytest.mark.asyncio
async def test_readiness_deadline_with_an_unresponsive_database(readiness_app):
    async with database_proxy() as (dsn, connections, all_responses), readiness_app(dsn) as (_, client):
        await readiness_status(client, 200)
        assert len(connections) == 1
        all_responses.clear()
        try:
            for parallelism in (1, 3, 3):
                async with asyncio.TaskGroup() as pending:
                    for _ in range(parallelism):
                        pending.create_task(readiness_status(client, 503))
                assert len(connections) <= 1
        finally:
            all_responses.set()
        async with asyncio.timeout(5):
            while (response := await client.get("/ready")).status_code == 503:
                await asyncio.sleep(0.025)
        assert response.json() == {"status": "ready"}


@pytest.mark.asyncio
async def test_readiness_replaces_a_connection_with_lost_responses(readiness_app):
    async with database_proxy() as (dsn, connections, _), readiness_app(dsn) as (_, client):
        await readiness_status(client, 200)
        (old_connection,) = connections
        responses = connections[old_connection]
        responses.clear()
        fresh = await asyncpg.connect(dsn)
        try:
            assert await fresh.execute("SELECT 1 FROM support.pending_lookup LIMIT 0") == "SELECT 0"
        finally:
            await fresh.close()
        started = asyncio.get_running_loop().time()
        first_failure = await readiness_status(client, 503)
        try:
            async with asyncio.timeout(5):
                while (response := await client.get("/ready")).status_code == 503:
                    assert response.json()["code"] == "SUPPORT_UNAVAILABLE"
                    await asyncio.sleep(0.025)
        except TimeoutError:
            pytest.fail("/ready never recovered while only the original connection was unresponsive")
        assert response.json() == {"status": "ready"}
        assert old_connection not in connections
        assert len(connections) == 1
        elapsed = asyncio.get_running_loop().time() - started
        print(f"lost connection: 503 after {first_failure:.3f}s, recovered on a fresh connection in {elapsed:.3f}s")


@pytest.mark.asyncio
async def test_app_shuts_down_with_unresponsive_idle_connections(readiness_app):
    async with database_proxy() as (dsn, connections, all_responses):
        scope = readiness_app(dsn)
        runtime, client = await scope.__aenter__()
        try:
            await readiness_status(client, 200)
            assert await runtime.conversations.pool.fetchval("SELECT 1") == 1
            assert len(connections) == 2
        finally:
            all_responses.clear()
            started = asyncio.get_running_loop().time()
            try:
                async with asyncio.timeout(3):
                    await scope.__aexit__(None, None, None)
            finally:
                all_responses.set()
            async with asyncio.timeout(1):
                while connections:
                    await asyncio.sleep(0.025)
            print(f"idle readiness and shared pool shutdown: {asyncio.get_running_loop().time() - started:.3f}s")


@asynccontextmanager
async def model_stub():
    yield object()


async def app_backends(admin):
    await admin.execute("SELECT pg_stat_clear_snapshot()")
    return await admin.fetch("""
        SELECT pid, wait_event_type, wait_event
        FROM pg_stat_activity
        WHERE datname = current_database() AND backend_type = 'client backend'
            AND pid <> pg_backend_pid()
        ORDER BY pid
    """)


@pytest.mark.asyncio
async def test_readiness_releases_locked_backend_before_sequential_restart(readiness_app):
    admin = await asyncpg.connect(TEST_DB)
    peak = 0
    try:
        async with admin.transaction():
            await admin.execute("LOCK TABLE support.pending_lookup IN ACCESS EXCLUSIVE MODE")
            for cycle in (1, 2):
                async with readiness_app(TEST_DB) as (runtime, client):
                    check = runtime.check_readiness
                    async with AsyncExitStack() as held:
                        for _ in range(4):
                            await held.enter_async_context(runtime.conversations.pool.acquire())
                        pending = asyncio.create_task(readiness_status(client, 503))
                        try:
                            async with asyncio.timeout(2):
                                while True:
                                    rows = await app_backends(admin)
                                    peak = max(peak, len(rows))
                                    if any(row["wait_event_type"] == "Lock" for row in rows):
                                        print(f"app {cycle} waiting: {[tuple(row) for row in rows]}")
                                        break
                                    await asyncio.sleep(0.025)
                            if cycle == 1:
                                pending.cancel()
                                with suppress(asyncio.CancelledError):
                                    await pending
                            else:
                                while not pending.done():
                                    peak = max(peak, len(await app_backends(admin)))
                                    await asyncio.sleep(0.025)
                                print(f"app {cycle} 503 after {await pending:.3f}s")
                        finally:
                            if not pending.done():
                                pending.cancel()
                                with suppress(asyncio.CancelledError):
                                    await pending
                    started = asyncio.get_running_loop().time()
                remaining = await app_backends(admin)
                print(f"app {cycle} shutdown after {asyncio.get_running_loop().time() - started:.3f}s: "
                      f"{[tuple(row) for row in remaining]}")
                assert not remaining, f"PostgreSQL still reported app {cycle} sessions: {remaining}"
                assert await check() is False
            assert peak <= 5, f"PostgreSQL reported {peak} app sessions across sequential starts"
        async with readiness_app(TEST_DB) as (_, client):
            await readiness_status(client, 200)
    finally:
        await admin.close()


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

            normal_elapsed = await readiness_status(client, 200)
            baseline = await app_backends(admin)
            print(f"normal 200 {normal_elapsed:.3f}s: {[tuple(row) for row in baseline]}")
            assert len(baseline) == 5
            peak = 0
            async with admin.transaction():
                await admin.execute("LOCK TABLE support.pending_lookup IN ACCESS EXCLUSIVE MODE")
                for wave, cancel_early in enumerate((False, False, True, True), 1):
                    cancel_at = asyncio.get_running_loop().time() + 0.15
                    async with asyncio.TaskGroup() as pending:
                        requests = [pending.create_task(readiness_status(client, 503)) for _ in range(3)]
                        during_peak = 0
                        async with asyncio.timeout(3):
                            while not all(request.done() for request in requests):
                                during = await app_backends(admin)
                                during_peak = max(during_peak, len(during))
                                if cancel_early and asyncio.get_running_loop().time() >= cancel_at:
                                    assert any(row["wait_event_type"] == "Lock" for row in during)
                                    for request in requests:
                                        request.cancel()
                                    break
                                await asyncio.sleep(0.025)
                    after = await app_backends(admin)
                    peak = max(peak, during_peak, len(after))
                    assert common_pids <= {row["pid"] for row in after}
                    if cancel_early:
                        assert all(request.cancelled() for request in requests)
                        outcome = "3 early cancellations"
                    else:
                        outcome = f"3 x 503 in {[round(request.result(), 3) for request in requests]}s"
                    print(f"locked wave {wave}, {outcome}, peak {during_peak}: {[tuple(row) for row in after]}")
                assert peak <= 5, f"PostgreSQL reported {peak} app sessions while the table was locked"

            recovery_elapsed = await readiness_status(client, 200)
            recovered = await app_backends(admin)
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
async def test_runtime_starts_as_support_app_without_ddl_permissions(monkeypatch, tmp_path):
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
            # Install only the files an existing 007 database would have seen.
            sql = ROOT / "src/tourist_support/sql"
            for migration in sorted(sql.glob("*.sql")):
                if migration.name < "008":
                    (tmp_path / migration.name).write_bytes(migration.read_bytes())
            with monkeypatch.context() as old_version:
                old_version.setattr("tourist_support.storage.SQL", tmp_path)
                await migrate()
            pool = app.state.runtime.conversations.pool
            member = Member(uuid4(), "fixture-owner")
            original = await app.state.runtime.conversations.create(member.id, "회원", "기존 상담")
            original_id = int(original["id"])
            message_id, surface_id = uuid4(), uuid4()
            await pool.execute(
                """INSERT INTO support.message (id,conversation_id,position,role,author,text)
                   VALUES ($1,$2,1,'MEMBER','회원','기존 메시지')""", message_id, original_id,
            )
            await pool.execute(
                """INSERT INTO support.pending_lookup VALUES ($1,$2,$3,'R-111',false,now()+interval '5 minutes')""",
                original_id, message_id, surface_id,
            )
            assert await pool.fetchval("SELECT to_regclass('support.pending_lookup_target')") is None
            await readiness_status(client, 503)
            target_sql = sql / "008_lookup_target.sql"
            (tmp_path / target_sql.name).write_bytes(target_sql.read_bytes())
            with monkeypatch.context() as old_version:
                old_version.setattr("tourist_support.storage.SQL", tmp_path)
                await migrate()
            await pool.execute(
                """INSERT INTO support.pending_lookup_target (conversation_id, confirmation, excluded_ids, expires_at)
                   VALUES ($1,false,ARRAY['R-222'],'-infinity')""", original_id,
            )
            await readiness_status(client, 503)
            await migrate()
            await migrate()
            await readiness_status(client, 200)
            assert await pool.fetchval("SELECT text FROM support.message WHERE id=$1", message_id) == "기존 메시지"
            original_consent = await pool.fetchrow(
                "SELECT reservation_id,surface_id FROM support.pending_lookup WHERE conversation_id=$1", original_id,
            )
            assert tuple(original_consent) == ("R-111", surface_id)
            original_exclusion = await pool.fetchrow(
                "SELECT excluded_ids, unresolved_exclusion FROM support.pending_lookup_target WHERE conversation_id=$1",
                original_id,
            )
            assert tuple(original_exclusion) == (["R-222"], False)

            async def verify(token):
                return member if token == member.token else None

            app.state.runtime.verify = verify
            updated = await app.state.runtime.conversations.create(member.id, "회원", "업그레이드 뒤 상담")
            created = await client.post(
                f"/support/conversations/{updated['id']}/messages",
                headers={"Authorization": f"Bearer {member.token}"},
                json={"text": "제 예약 R-2294와 R-222 중 하나를 조회해 주세요."},
            )
            assert created.status_code == 201 and "consent" not in created.json()
            assert await pool.fetchval(
                "SELECT EXISTS(SELECT 1 FROM support.pending_lookup_target WHERE conversation_id=$1)", int(updated["id"]),
            )
            async with RegulationStore(database_url(migrator, password, database)) as owner:
                await owner.pool.execute(f"REVOKE SELECT ON support.pending_lookup_target FROM {role}")
                await readiness_status(client, 503)
                await owner.pool.execute(f"GRANT SELECT ON support.pending_lookup_target TO {role}")
            await readiness_status(client, 200)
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
