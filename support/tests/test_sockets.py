import asyncio
import hashlib
import json
import os
import socket
from uuid import uuid4

import httpx
import pytest
import uvicorn
from test_conversations import check
from websockets.asyncio.client import connect
from websockets.exceptions import InvalidStatus

from tourist_support.app import Runtime, create_app
from tourist_support.auth import Member
from tourist_support.conversations import Conversations
from tourist_support.rag import Answer
from tourist_support.storage import RegulationStore


class Answers:
    notice = "공개 관리자 화면에 표시돼요."

    async def answer(self, text, token, previous):
        return Answer("handoff", "상담원에게 연결할게요.")


@pytest.mark.asyncio
async def test_socket_ticket_contract_when_support_is_unavailable():
    path = "/support/conversations/{conversationId}/socket-ticket"
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=create_app()), base_url="http://test",
    ) as client:
        response = await client.post(path.replace("{conversationId}", "1"))
        assert check(response, path, "post", 503)["code"] == "SUPPORT_UNAVAILABLE"


@pytest.mark.asyncio
@pytest.mark.filterwarnings("ignore::DeprecationWarning:websockets")
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_websocket_ticket_origin_owner_order_reconnect_and_agent(monkeypatch):
    origin = "http://127.0.0.1:5173"
    monkeypatch.setenv("SUPPORT_SOCKET_ORIGINS", origin)
    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as db:
        await db.migrate()
        service = Conversations(db.pool, Answers())
        owner = Member(uuid4(), "owner")
        foreign = Member(uuid4(), "foreign")
        agent = Member(uuid4(), "agent", "DEMO")

        async def verify(token):
            return {"owner": owner, "foreign": foreign, "agent": agent}.get(token)

        async def profile(token):
            return "테스트"

        thread = await service.create(owner.id, "회원", "문의")
        other = await service.create(foreign.id, "다른 회원", "문의")
        cid = int(thread["id"])
        app = create_app(Runtime(service, verify, profile))
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
            server = uvicorn.Server(uvicorn.Config(
                app, log_config=None, access_log=False, ws="websockets-sansio",
            ))
            task = asyncio.create_task(server.serve(sockets=[sock]))
            try:
                async with asyncio.timeout(5):
                    while not server.started:
                        await asyncio.sleep(0.01)
                async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}") as client:
                    path = f"/support/conversations/{cid}"
                    root = f"ws://127.0.0.1:{port}/support/conversations/"
                    target = root + f"{cid}/socket?after=0"

                    async def ticket(token="owner", status=201):
                        headers = {"Authorization": "Bearer " + token} if token else None
                        res = await client.post(path + "/socket-ticket", headers=headers)
                        body = check(res, "/support/conversations/{conversationId}/socket-ticket", "post", status)
                        if status == 201:
                            assert res.headers["cache-control"] == "no-store"
                            assert body["expiresIn"] == 30
                            return body["ticket"]

                    async def denied(url, supplied, provided_origin=origin):
                        with pytest.raises(InvalidStatus):
                            async with connect(url, origin=provided_origin, subprotocols=supplied):
                                pytest.fail("unauthorized socket opened")

                    await ticket("", 401)
                    await ticket("foreign", 404)
                    await ticket("agent", 404)
                    await denied(target, [])
                    value = await ticket()
                    protocols = ["tourist.support.v1", value]
                    await denied(target, protocols, "https://untrusted.invalid")
                    await denied(root + f"{other['id']}/socket?after=0", protocols)
                    async with connect(target, origin=origin, subprotocols=protocols) as user:
                        assert user.subprotocol == "tourist.support.v1"
                        await service.send(cid, owner, "상담원 연결 요청")
                        first = json.loads(await asyncio.wait_for(user.recv(), 3))
                        status = json.loads(await asyncio.wait_for(user.recv(), 3))
                        assert first["type"] == "MESSAGE_CREATED" and first["message"]["role"] == "MEMBER"
                        assert status["type"] == "CONVERSATION_UPDATED"
                        assert status["conversation"]["status"] == "WAITING_AGENT"
                        assert (first["revision"], status["revision"]) == (1, 2)
                    await denied(target, protocols)

                    await service.assign(cid, agent.id, "민지")
                    reconnect_ticket = await ticket()
                    agent_ticket = await ticket("agent")
                    async with (
                        connect(root + f"{cid}/socket?after=2", origin=origin,
                                subprotocols=["tourist.support.v1", reconnect_ticket]) as user,
                        connect(root + f"{cid}/socket?after=3", origin=origin,
                                subprotocols=["tourist.support.v1", agent_ticket]) as helper,
                    ):
                        assigned = json.loads(await asyncio.wait_for(user.recv(), 3))
                        assert assigned["conversation"]["status"] == "ASSIGNED"
                        await service.reply(cid, agent.id, "상담원 답변")
                        events = await asyncio.wait_for(asyncio.gather(user.recv(), helper.recv()), 3)
                        member_event, admin_event = map(json.loads, events)
                        assert member_event["revision"] == admin_event["revision"]
                        assert member_event["message"]["role"] == admin_event["message"]["role"] == "AGENT"
                        assert member_event["message"]["text"] == "상담원 답변"
                        assert admin_event["message"]["text"] == "비공개 메시지"
                    expired = await ticket()
                    await db.pool.execute(
                        """UPDATE support.socket_ticket SET expires_at=now()-interval '1s'
                           WHERE token_hash=$1""",
                        hashlib.sha256(expired.encode()).digest(),
                    )
                    await denied(target, ["tourist.support.v1", expired])

                    await db.pool.execute(
                        """UPDATE support.socket_event
                           SET payload=jsonb_set(payload, '{message,reservationId}', to_jsonb('R-77'::text))
                           WHERE conversation_id=$1 AND revision=4""",
                        cid,
                    )
                    async with connect(root + f"{cid}/socket?after=3", origin=origin,
                                       subprotocols=["tourist.support.v1", await ticket()]) as user:
                        replayed = json.loads(await asyncio.wait_for(user.recv(), 3))
                        assert replayed["revision"] == 4
                        assert replayed["message"]["text"] == "상담원 답변"
                        assert "reservationId" not in replayed["message"]
            finally:
                server.should_exit = True
                await asyncio.wait_for(task, 5)
