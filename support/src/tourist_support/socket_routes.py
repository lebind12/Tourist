import asyncio
import hashlib
import json
import re
import secrets
from contextlib import suppress

from fastapi import APIRouter, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse

from .admin_view import admin_view
from .conversations import SupportError

PROTOCOL = "tourist.support.v1"
LIFETIME_SECONDS = 30
POLL_SECONDS = 0.25


def ticket_hash(value: str) -> bytes:
    return hashlib.sha256(value.encode()).digest()


def socket_router(identity, parse_id):
    router = APIRouter()

    @router.post("/support/conversations/{cid}/socket-ticket", status_code=201)
    async def issue(cid: str, request: Request, member: identity):
        conversation_id = parse_id(cid)
        pool = request.app.state.runtime.conversations.pool
        token = secrets.token_urlsafe(32)
        async with pool.acquire() as conn, conn.transaction():
            await conn.execute("DELETE FROM support.socket_ticket WHERE expires_at <= now()")
            stored = await conn.fetchval(
                """INSERT INTO support.socket_ticket (token_hash, conversation_id, expires_at, public_view)
                   SELECT $1,id,clock_timestamp()+make_interval(secs => $5),$6
                   FROM support.conversation
                   WHERE id=$2 AND (owner_id=$3 OR ($4 AND agent_id=$3))
                   RETURNING conversation_id""",
                ticket_hash(token), conversation_id, member.id, member.role in {"OWNER", "DEMO"}, LIFETIME_SECONDS,
                member.role == "DEMO",
            )
        if stored is None:
            raise SupportError(404, "CONVERSATION_NOT_FOUND")
        return JSONResponse(
            {"ticket": token, "expiresIn": LIFETIME_SECONDS}, status_code=201,
            headers={"Cache-Control": "no-store"},
        )

    @router.websocket("/support/conversations/{cid}/socket")
    async def socket(ws: WebSocket, cid: str):
        allowed_origins = ws.app.state.socket_origins
        protocols = ws.scope.get("subprotocols", [])
        runtime = ws.app.state.runtime
        origins = ws.headers.getlist("origin")
        if (
            runtime is None or len(origins) != 1 or origins[0] not in allowed_origins
            or len(protocols) != 2 or protocols[0] != PROTOCOL
            or not re.fullmatch(r"[A-Za-z0-9_-]{43}", protocols[1])
        ):
            await ws.close(code=1008)
            return
        after = ws.query_params.get("after")
        try:
            conversation_id = parse_id(cid)
            cursor = parse_id(after) if after is not None else None
        except SupportError:
            await ws.close(code=1008)
            return

        pool = runtime.conversations.pool
        consumed = await pool.fetchrow(
            """DELETE FROM support.socket_ticket t USING support.conversation c
               WHERE t.token_hash=$1 AND t.conversation_id=$2 AND t.expires_at>clock_timestamp()
                 AND c.id=t.conversation_id AND ($3::bigint IS NULL OR c.revision >= $3)
               RETURNING c.revision, t.public_view""",
            ticket_hash(protocols[1]), conversation_id, cursor,
        )
        if consumed is None:
            await ws.close(code=1008)
            return
        if cursor is None:
            cursor = consumed["revision"]

        await ws.accept(subprotocol=PROTOCOL)
        incoming = asyncio.create_task(ws.receive())
        try:
            while True:
                rows = await pool.fetch(
                    """SELECT revision, payload FROM support.socket_event
                       WHERE conversation_id=$1 AND revision>$2 ORDER BY revision LIMIT 100""",
                    conversation_id, cursor,
                )
                for row in rows:
                    payload = json.loads(row["payload"])
                    if payload["type"] == "MESSAGE_CREATED":
                        # Replayed events can predate the member-safe message projection.
                        payload["message"].pop("reservationId", None)
                    async with asyncio.timeout(5):
                        await ws.send_json(admin_view(payload, full=not consumed["public_view"]))
                    cursor = row["revision"]
                done, _ = await asyncio.wait({incoming}, timeout=0 if rows else POLL_SECONDS)
                if done:
                    event = incoming.result()
                    if event["type"] == "websocket.receive":
                        await ws.close(code=1008)
                    return
        except (WebSocketDisconnect, TimeoutError, OSError):
            with suppress(WebSocketDisconnect, RuntimeError, OSError):
                await ws.close(code=1001)
        finally:
            incoming.cancel()
            with suppress(asyncio.CancelledError):
                await incoming

    return router
