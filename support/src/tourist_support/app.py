import asyncio
import os
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass
from functools import partial
from http import HTTPStatus
from pathlib import Path
from typing import Annotated

import asyncpg
import httpx
from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, StringConstraints

from .admin_routes import admin_router
from .auth import JwksVerifier, Member, bearer
from .consent import ConsentEvent
from .conversations import Conversations, Reaction, SupportError
from .loop_metrics import LoopMonitor
from .metric_routes import router as metric_router
from .rag import Rag
from .regulations import load_company
from .reservations import Reservations
from .socket_routes import socket_router
from .storage import RegulationStore
from .trace_routes import router as trace_router
from .traces import RunOptions, enable_otlp
from .vertex import Vertex

ROOT = Path(__file__).resolve().parents[2]
READY_DB_BUDGET = 1.9  # Leave time to send the response within two seconds.


@dataclass
class Runtime:
    conversations: Conversations
    verify: Callable[[str], Awaitable[Member | None]]
    profile: Callable[[str], Awaitable[str]]
    verify_admin: Callable[[str], Awaitable[Member | None]] | None = None
    readiness_pool: asyncpg.Pool | None = None

    async def admin(self, token: str) -> Member | None:
        if not token:
            return None
        verifier = self.verify_admin or self.verify
        identity = await verifier(token)
        return identity if identity and identity.role in {"DEMO", "OWNER"} else None


@asynccontextmanager
async def service_lifespan(app: FastAPI):
    dsn = os.getenv("SUPPORT_DATABASE_URL")
    if app.state.runtime is not None or not dsn:
        yield
        return

    enable_otlp()
    blocking = os.getenv("SUPPORT_BLOCKING_LLM") == "1"
    if blocking and os.getenv("SUPPORT_ALLOW_BLOCKING_LLM") != "1":
        raise ValueError("SUPPORT_ALLOW_BLOCKING_LLM=1 is required in the fault injection environment")
    app.state.blocking_llm = blocking
    booking_url = os.getenv("SUPPORT_BOOKING_URL", "http://127.0.0.1:8080")
    jwks = os.getenv("SUPPORT_JWKS_URL", booking_url + "/member/.well-known/jwks.json")
    company = load_company(Path(os.getenv("SUPPORT_COMPANY_FILE", ROOT / "config/company.yaml")))
    async with (
        RegulationStore(dsn) as store, app.state.model_factory() as model,
        asyncpg.create_pool(dsn, min_size=0, max_size=1, command_timeout=READY_DB_BUDGET) as readiness_pool,
        httpx.AsyncClient(base_url=booking_url, timeout=5) as client,
    ):
        rag = Rag(model, store, company, Reservations(client), options=RunOptions(blocking=blocking))

        async def profile(token: str) -> str:
            try:
                response = await client.get("/member/me", headers={"Authorization": f"Bearer {token}"})
                response.raise_for_status()
                name = response.json()["displayName"]
                if isinstance(name, str) and 0 < len(name) <= 20:
                    return name
            except (httpx.HTTPError, ValueError, KeyError, TypeError):
                pass
            return "회원"

        verifier = JwksVerifier(client, jwks)
        await verifier.warm()
        app.state.runtime = Runtime(
            Conversations(store.pool, rag), verifier, profile,
            partial(verifier.verify_audience, audience="support-admin"),
            readiness_pool=readiness_pool,
        )
        try:
            yield
        finally:
            app.state.runtime = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with service_lifespan(app):
        monitor = asyncio.create_task(app.state.loop_monitor.record())
        try:
            yield
        finally:
            monitor.cancel()
            with suppress(asyncio.CancelledError):
                await monitor


class TopicDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    topic: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class MessageDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class ReactionDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reaction: Reaction | None


def get_runtime(request: Request) -> Runtime:
    if request.app.state.runtime is None:
        raise SupportError(503, "SUPPORT_UNAVAILABLE")
    return request.app.state.runtime


State = Annotated[Runtime, Depends(get_runtime)]


async def require_member(request: Request, state: State) -> Member:
    token = bearer(request.headers)
    if not token or (member := await state.verify(token)) is None or member.role is not None:
        raise SupportError(401, "INVALID_TOKEN")
    return member


Identity = Annotated[Member, Depends(require_member)]


async def require_participant(request: Request, state: State) -> Member:
    token = bearer(request.headers)
    participant = await state.admin(token) or (await state.verify(token) if token else None)
    if participant is None:
        raise SupportError(401, "INVALID_TOKEN")
    return participant


Participant = Annotated[Member, Depends(require_participant)]


def conversation_id(value: str, *, missing: str = "CONVERSATION_NOT_FOUND") -> int:
    if not value.isascii() or not value.isdecimal() or len(value) > 19 or int(value) >= 2**63:
        raise SupportError(404, missing)
    return int(value)


def problem(status: int, code: str, headers=None) -> JSONResponse:
    return JSONResponse(
        {"type": "about:blank", "title": HTTPStatus(status).phrase, "status": status, "code": code},
        status_code=status, media_type="application/problem+json", headers=headers,
    )


def create_app(runtime: Runtime | None = None, *, model_factory=Vertex) -> FastAPI:
    app = FastAPI(lifespan=lifespan)
    app.state.runtime = runtime
    app.state.model_factory = model_factory
    app.state.loop_monitor = LoopMonitor()
    app.state.blocking_llm = False
    origins = os.getenv("SUPPORT_TRACE_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173")
    app.state.trace_origins = tuple(part.strip() for part in origins.split(",") if part.strip())
    socket_origins = os.getenv("SUPPORT_SOCKET_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173")
    app.state.socket_origins = frozenset(part.strip() for part in socket_origins.split(",") if part.strip())
    app.add_middleware(
        CORSMiddleware, allow_origins=list(set(app.state.trace_origins) | app.state.socket_origins), allow_methods=["GET", "POST", "PUT"],
        allow_headers=["Authorization", "Content-Type"],
    )
    app.include_router(trace_router)
    app.include_router(metric_router)
    app.include_router(socket_router(Participant, conversation_id))
    app.include_router(admin_router(conversation_id, MessageDraft))

    @app.exception_handler(SupportError)
    async def handle_support_error(_, exc):
        headers = {"WWW-Authenticate": 'Bearer error="invalid_token"'} if exc.status == 401 else None
        return problem(exc.status, exc.code, headers)

    @app.exception_handler(RequestValidationError)
    async def handle_invalid_request(_, __):
        return problem(400, "INVALID_REQUEST")

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/ready")
    async def ready(request: Request):
        pool = get_runtime(request).readiness_pool
        if pool is None:
            raise SupportError(503, "SUPPORT_UNAVAILABLE")
        loop = asyncio.get_running_loop()
        deadline = loop.time() + READY_DB_BUDGET
        try:
            connection = await pool.acquire(timeout=deadline - loop.time())
            try:
                async with asyncio.timeout_at(deadline):
                    await connection.execute("SELECT 1 FROM support.pending_lookup LIMIT 0")
            except (asyncio.CancelledError, TimeoutError):
                # Returning an interrupted query waits for PostgreSQL to acknowledge cancellation.
                with suppress(asyncpg.InterfaceError):
                    connection.terminate()
                raise
            finally:
                await pool.release(connection, timeout=max(0, deadline - loop.time()))
        except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError, TimeoutError):
            raise SupportError(503, "SUPPORT_UNAVAILABLE") from None
        return {"status": "ready"}

    @app.get("/support/conversations")
    async def list_conversations(state: State, member: Identity):
        return {"items": await state.conversations.list_for(member.id)}

    @app.post("/support/conversations", status_code=201)
    async def start_conversation(draft: TopicDraft, state: State, member: Identity):
        return await state.conversations.create(member.id, await state.profile(member.token), draft.topic)

    @app.get("/support/conversations/{cid}")
    async def get_conversation(cid: str, state: State, member: Identity):
        return await state.conversations.get(conversation_id(cid), member.id)

    @app.get("/support/conversations/{cid}/messages")
    async def list_messages(cid: str, state: State, member: Identity, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return await state.conversations.member_messages(conversation_id(cid), member.id)

    @app.post("/support/conversations/{cid}/messages", status_code=201)
    async def post_message(cid: str, draft: MessageDraft, state: State, member: Identity, response: Response):
        response.headers["Cache-Control"] = "no-store"
        identifier = conversation_id(cid)
        await state.conversations.send(identifier, member, draft.text)
        return await state.conversations.member_messages(identifier, member.id)

    @app.post("/support/conversations/{cid}/consent-actions")
    async def consent_action(cid: str, event: ConsentEvent, state: State, member: Identity, response: Response):
        response.headers["Cache-Control"] = "no-store"
        identifier = conversation_id(cid)
        await state.conversations.consent(identifier, member, event.action)
        return await state.conversations.member_messages(identifier, member.id)

    @app.put("/support/conversations/{cid}/messages/{mid}/reaction")
    async def put_reaction(cid: str, mid: str, draft: ReactionDraft, state: State, member: Identity):
        return await state.conversations.react(
            conversation_id(cid, missing="MESSAGE_NOT_FOUND"), member.id, mid, draft.reaction,
        )

    return app


app = create_app()
