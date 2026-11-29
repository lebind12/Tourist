import os
from uuid import uuid4

import httpx
import pytest

from tourist_support.app import Runtime, create_app
from tourist_support.auth import Member
from tourist_support.conversations import Conversations
from tourist_support.rag import Answer
from tourist_support.storage import RegulationStore


class Bot:
    notice = "시연"

    async def answer(self, text, token, previous):
        return Answer("handoff", "상담원에게 연결할게요.")


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_admin_inbox_roles_assignment_and_reply_contract(monkeypatch):
    monkeypatch.setenv("SUPPORT_LOCAL_LAB", "1")
    customer = Member(uuid4(), "customer")
    demo = Member(uuid4(), "demo", "DEMO", "민지")
    owner = Member(uuid4(), "owner", "OWNER", "운영자")

    async def verify(token):
        return customer if token == "customer" else None

    async def verify_admin(token):
        return {"demo": demo, "owner": owner}.get(token)

    async def profile(token):
        return "회원"

    def auth(token):
        return {"Authorization": f"Bearer {token}"}

    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as store:
        await store.migrate()
        service = Conversations(store.pool, Bot())
        app = create_app(Runtime(service, verify, profile, verify_admin))
        ticket = await service.create(customer.id, "회원", "문의")
        cid = ticket["id"]
        await service.send(int(cid), customer, "상담원 연결 요청")
        path = "/admin/support/conversations"
        thread = f"{path}/{cid}"
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1",
        ) as api:
            assert (await api.get(path, headers=auth("customer"))).status_code == 401
            assert (await api.get("/support/conversations", headers=auth("demo"))).status_code == 401
            assert (await api.post("/admin/support-lab/runs", headers=auth("demo"),
                                   json={"question": "문의"})).status_code == 403
            response = await api.get(path, params={"status": "WAITING_AGENT"}, headers=auth("demo"))
            assert any(row["id"] == cid for row in response.json()["items"])
            response = await api.put(thread + "/assignment", headers=auth("demo"))
            assert response.json()["agent"] == "민지"
            response = await api.post(thread + "/messages", headers=auth("owner"), json={"text": "다른 상담원"})
            assert (response.status_code, response.json()["code"]) == (409, "INVALID_CONVERSATION_STATE")
            response = await api.post(thread + "/messages", headers=auth("demo"), json={"text": "도와드릴게요."})
            assert (response.status_code, response.json()["role"]) == (201, "AGENT")
            assert (await api.put(thread + "/resolution", headers=auth("demo"))).json()["status"] == "RESOLVED"
            detail = (await api.get(thread, headers=auth("demo"))).json()
            assert set(detail) == {"conversation", "messages"}
            assert detail["messages"][-1]["text"] == "도와드릴게요."
            assert (await api.post("/admin/support-lab/runs", headers=auth("owner"),
                                   json={"question": "문의"})).status_code == 200
