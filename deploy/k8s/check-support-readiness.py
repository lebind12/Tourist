"""Exercise the support app's ASGI readiness contract against an in-process DB double."""

import asyncio
import os
import sys
from contextlib import AsyncExitStack, asynccontextmanager
from pathlib import Path
from unittest.mock import AsyncMock, patch
from uuid import UUID

import asyncpg
import httpx


class Database:
    def __init__(self):
        self.pools = []
        self.connections = set()
        self.queries = 0
        self.reply = asyncio.Event()
        self.reply.set()

    def create_pool(self, _dsn, *, max_size, **_options):
        pool = Pool(self, max_size)
        self.pools.append(pool)
        return pool

    async def connect(self, *_args, **_options):
        connection = Connection(self)
        self.connections.add(connection)
        return connection


class Connection:
    def __init__(self, database):
        self.database = database

    async def execute(self, *_args, **_options):
        self.database.queries += 1
        await self.database.reply.wait()

    def is_closed(self):
        return self not in self.database.connections

    def terminate(self):
        self.database.connections.discard(self)

    async def close(self, **_options):
        self.terminate()


class Pool:
    def __init__(self, database, max_size):
        self.database = database
        self.max_size = max_size
        self.slots = asyncio.Semaphore(max_size)

    async def __aenter__(self):
        return self

    def __await__(self):
        return self.__aenter__().__await__()

    async def __aexit__(self, *_error):
        await self.close()

    async def close(self):
        pass

    @asynccontextmanager
    async def acquire(self):
        async with self.slots:
            connection = await self.database.connect()
            try:
                yield connection
            finally:
                await connection.close()

    async def execute(self, *args, **options):
        async with self.acquire() as connection:
            await connection.execute(*args, **options)

    async def fetch(self, *_args, **_options):
        async with self.acquire():
            return []


async def run_pending_callbacks():
    # The ASGI client and DB double have no I/O. Give their callbacks turns at the same time.
    for _ in range(32):
        await asyncio.sleep(0)


async def check_readiness(app, database, request_pool_max):
    async with AsyncExitStack() as stack:
        await stack.enter_async_context(app.router.lifespan_context(app))
        client = await stack.enter_async_context(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://support",
        ))
        request_pools = [pool for pool in database.pools if pool.max_size == request_pool_max]
        assert len(request_pools) == 1, "Support must create one request pool with four DB connections"
        [request_pool] = request_pools
        leases = await stack.enter_async_context(AsyncExitStack())
        for _ in range(request_pool_max):
            await leases.enter_async_context(request_pool.acquire())

        # Freeze the clock so a deadline just over two seconds fails on any machine.
        loop = asyncio.get_running_loop()
        now = loop.time()
        requests = []

        def ready():
            request = asyncio.create_task(client.get("/ready"))
            requests.append(request)
            return request

        with patch.object(loop, "time", lambda: now):
            public = asyncio.create_task(client.get("/support/conversations", headers={"Authorization": "Bearer test"}))
            requests.append(public)
            try:
                healthy = ready()
                await run_pending_callbacks()
                assert healthy.done() and healthy.result().status_code == 200 and database.queries == 1, (
                    "GET /ready must query the DB and return 200 while the request pool is saturated"
                )
                assert not public.done(), "Support requests must wait for the saturated request pool"
                assert sum(pool.max_size for pool in database.pools if pool is not request_pool) <= 1, (
                    "GET /ready must have only one dedicated DB connection"
                )

                database.reply.clear()
                cancelled, *timed = [ready() for _ in range(4)]
                await run_pending_callbacks()
                assert database.queries == 2 and not cancelled.done() and all(not request.done() for request in timed), (
                    "Concurrent GET /ready requests must share one DB query and await its result"
                )
                assert len(database.connections) == request_pool_max + 1, (
                    "GET /ready must have only one dedicated DB connection"
                )
                cancelled.cancel()
                await asyncio.gather(cancelled, return_exceptions=True)
                assert all(not request.done() for request in timed), (
                    "Concurrent GET /ready requests must share one DB query across client cancellation"
                )

                now += 2
                await run_pending_callbacks()
                assert all(request.done() and request.result().status_code == 503 for request in timed), (
                    "GET /ready must return 503 within two seconds when the DB does not reply"
                )

                survivor = ready()
                await run_pending_callbacks()
                assert database.queries == 2 and not survivor.done(), (
                    "Concurrent GET /ready requests must share one DB query across HTTP timeouts"
                )
                database.reply.set()
                await run_pending_callbacks()
                assert database.queries == 2 and survivor.done() and survivor.result().status_code == 200, (
                    "Concurrent GET /ready requests must share one DB query through DB recovery"
                )
                await leases.aclose()
                await run_pending_callbacks()
                assert public.done() and public.result().status_code == 200, (
                    "Support requests must succeed once the request pool has capacity"
                )
            finally:
                database.reply.set()
                for request in requests:
                    request.cancel()
                await asyncio.gather(*requests, return_exceptions=True)


def main(support_root, request_pool_max):
    source = Path(support_root).resolve() / "support/src"
    sys.path.insert(0, str(source))
    from tourist_support import app as support
    from tourist_support.auth import JwksVerifier, Member
    from tourist_support.vertex import Vertex

    assert Path(support.__file__).resolve() == source / "tourist_support/app.py", "Cannot import the selected support app"
    database = Database()
    member = Member(UUID(int=1), "test")
    with (
        patch.dict(os.environ, {
            "SUPPORT_DATABASE_URL": "postgresql://contract-test.invalid/db",
            "SUPPORT_DB_POOL_MAX": str(request_pool_max),
        }, clear=True),
        patch.object(asyncpg, "create_pool", database.create_pool),
        patch.object(asyncpg, "connect", database.connect),
        patch.object(Vertex, "__aenter__", AsyncMock(return_value=None)),
        patch.object(Vertex, "__aexit__", AsyncMock(return_value=None)),
        patch.object(JwksVerifier, "warm", AsyncMock(return_value=None)),
        patch.object(JwksVerifier, "__call__", AsyncMock(return_value=member)),
    ):
        asyncio.run(check_readiness(support.app, database, request_pool_max))


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]))
