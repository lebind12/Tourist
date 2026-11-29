import asyncio
import ipaddress
import json
import os
import re
from contextlib import suppress
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .auth import bearer
from .conversations import SupportError
from .rag import UNAVAILABLE, model_safe_question
from .traces import RunOptions, Trace, run_options, trace_detail, trace_summary

router = APIRouter()


class LabRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    settings: RunOptions = Field(default_factory=RunOptions)


class DraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
    articles: list[Annotated[str, StringConstraints(pattern=r"^\d+\.\d+$")]] = Field(max_length=15)


def loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


async def access(request: Request, *, lab: bool = False):
    runtime = request.app.state.runtime
    if runtime is None:
        raise SupportError(503, "SUPPORT_UNAVAILABLE")
    token = bearer(request.headers)
    member = await runtime.admin(token)
    role = member.role if member else None
    local = (
        os.getenv("SUPPORT_LOCAL_LAB") == "1" and request.client and loopback(request.client.host)
        and loopback(request.url.hostname or "")
    )
    if lab and local and not token:
        origin = request.headers.get("origin")
        if origin and origin not in request.app.state.trace_origins:
            raise SupportError(403, "LAB_ACCESS_REQUIRED")
        return runtime.conversations, True
    if role not in {"OWNER", "DEMO"}:
        raise SupportError(401, "ADMIN_AUTH_REQUIRED")
    if lab and role != "OWNER":
        raise SupportError(403, "LAB_ACCESS_REQUIRED")
    return runtime.conversations, role == "OWNER"


@router.get("/admin/support-traces")
async def list_traces(request: Request, conversationId: str | None = None, messageId: UUID | None = None):
    service, full = await access(request)
    cid = None
    if conversationId is not None:
        if not re.fullmatch(r"[0-9]{1,19}", conversationId) or int(conversationId) >= 2**63:
            raise SupportError(400, "INVALID_REQUEST")
        cid = int(conversationId)
    rows = await service.pool.fetch(
        """SELECT id, source, conversation_id, message_id, created_at, question
           FROM support.turn_trace
           WHERE ($1 OR source='conversation')
             AND ($2::bigint IS NULL OR conversation_id=$2) AND ($3::uuid IS NULL OR message_id=$3)
           ORDER BY created_at DESC, id DESC LIMIT 100""",
        full, cid, messageId,
    )
    return {"items": [trace_summary(row, full=full) for row in rows]}


@router.get("/admin/support-traces/{trace_id}")
async def get_trace(trace_id: UUID, request: Request):
    service, full = await access(request)
    row = await service.pool.fetchrow(
        "SELECT * FROM support.turn_trace WHERE id=$1 AND ($2 OR source='conversation')", trace_id, full,
    )
    if row is None:
        raise SupportError(404, "TRACE_NOT_FOUND")
    return trace_detail(row, full=full)


@router.post("/admin/support-lab/runs")
async def run_lab(draft: LabRequest, request: Request):
    service, _ = await access(request, lab=True)
    if draft.settings.blocking and os.getenv("SUPPORT_ALLOW_BLOCKING_LLM") != "1":
        raise SupportError(403, "BLOCKING_LLM_DISABLED")
    queue: asyncio.Queue[dict] = asyncio.Queue()
    trace = Trace("lab", model_safe_question(draft.question), emit=queue.put_nowait)

    async def execute():
        marker = run_options.set(draft.settings)
        try:
            with trace.turn():
                result = await service.rag.answer(draft.question, "", "")
                trace.finish(
                    result.kind, result.text, "사용자 요청" if result.kind == "handoff" else None, result.citations,
                )
        except asyncio.CancelledError:
            trace.finish("error", "연결이 종료되었어요.")
            await trace.save(service.pool)
            raise
        except (OSError, ValueError, RuntimeError):
            trace.finish("error", UNAVAILABLE)
        finally:
            run_options.reset(marker)
        await trace.save(service.pool)
        queue.put_nowait({"type": "done", "traceId": str(trace.id), "stages": trace.stages})

    async def stream():
        initial = {"type": "start", "traceId": str(trace.id)}
        yield f"data: {json.dumps(initial)}\n\n"
        task = asyncio.create_task(execute())
        try:
            while True:
                pending = asyncio.create_task(queue.get())
                done, _ = await asyncio.wait({task, pending}, return_when=asyncio.FIRST_COMPLETED)
                if pending not in done:
                    pending.cancel()
                    await task
                    continue
                event = pending.result()
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                if event["type"] == "done":
                    break
        finally:
            if not task.done():
                task.cancel()
            with suppress(asyncio.CancelledError):
                await task

    return StreamingResponse(
        stream(), media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


@router.put("/admin/support-lab/runs/{trace_id}/evaluation-question")
async def save_question(trace_id: UUID, draft: DraftRequest, request: Request):
    service, _ = await access(request, lab=True)
    stored = await service.pool.fetchval(
        """INSERT INTO support.evaluation_draft (trace_id, expected, articles)
           SELECT id,$2,$3 FROM support.turn_trace WHERE id=$1 AND source='lab'
           ON CONFLICT (trace_id) DO UPDATE SET expected=excluded.expected, articles=excluded.articles
           RETURNING trace_id""",
        trace_id, draft.expected, draft.articles,
    )
    if stored is None:
        raise SupportError(404, "TRACE_NOT_FOUND")
    return {"traceId": str(stored)}
