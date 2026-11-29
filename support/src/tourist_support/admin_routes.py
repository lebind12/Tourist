from collections.abc import Awaitable
from typing import Annotated

from fastapi import APIRouter, Depends, Request

from .admin_view import admin_view
from .auth import Member, bearer
from .conversations import Conversations, ConversationStatus, SupportError


async def admin_context(request: Request) -> tuple[Conversations, Member]:
    runtime = request.app.state.runtime
    if runtime is None:
        raise SupportError(503, "SUPPORT_UNAVAILABLE")
    identity = await runtime.admin(bearer(request.headers))
    if identity is None:
        raise SupportError(401, "ADMIN_AUTH_REQUIRED")
    return runtime.conversations, identity


AdminContext = Annotated[tuple[Conversations, Member], Depends(admin_context)]


async def assigned_operation(operation: Awaitable[dict]) -> dict:
    try:
        return await operation
    except SupportError as exc:
        if exc.status == 409:
            raise SupportError(409, "INVALID_CONVERSATION_STATE") from None
        raise


def admin_router(parse_id, message_draft):
    router = APIRouter(prefix="/admin/support/conversations")

    @router.get("")
    async def inbox(context: AdminContext, status: ConversationStatus | None = None):
        service, identity = context
        return admin_view({"items": await service.inbox(status)}, full=identity.role == "OWNER")

    @router.get("/{cid}")
    async def thread(cid: str, context: AdminContext):
        service, identity = context
        return admin_view(await service.inbox_thread(parse_id(cid)), full=identity.role == "OWNER")

    @router.put("/{cid}/assignment")
    async def assign(cid: str, context: AdminContext):
        service, identity = context
        row = await assigned_operation(service.assign(parse_id(cid), identity.id, identity.display_name or "상담원"))
        return admin_view(row, full=identity.role == "OWNER")

    @router.post("/{cid}/messages", status_code=201)
    async def reply(cid: str, draft: message_draft, context: AdminContext):
        service, identity = context
        row = await assigned_operation(service.reply(parse_id(cid), identity.id, draft.text))
        return admin_view(row, full=identity.role == "OWNER")

    @router.put("/{cid}/resolution")
    async def resolve(cid: str, context: AdminContext):
        service, identity = context
        row = await assigned_operation(service.resolve(parse_id(cid), identity.id))
        return admin_view(row, full=identity.role == "OWNER")

    return router
