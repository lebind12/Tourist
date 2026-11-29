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
            assert detail["messages"][-1]["text"] == "비공개 메시지"
            owner_detail = (await api.get(thread, headers=auth("owner"))).json()
            assert owner_detail["messages"][-1]["text"] == "도와드릴게요."
            assert (await api.post("/admin/support-lab/runs", headers=auth("owner"),
                                   json={"question": "문의"})).status_code == 200


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_public_inbox_metrics_and_trace_hide_the_same_conversation_fields():
    from tourist_support.regulations import Article
    from tourist_support.reservations import Reservation

    private_name = "박비공개"
    private_reservation = "R-998821"

    class PrivateBot:
        notice = "시연"

        async def answer(self, text, token, previous):
            if text == "상담원 연결":
                return Answer("handoff", "상담원에게 연결할게요.")
            return Answer(
                "answer", f"{private_name}님의 {private_reservation}을 확인했어요.",
                (Article("1.3", "예약 조회", "본인의 예약을 조회할 수 있다.", None),),
                reservation=Reservation(id=private_reservation, title="비공개호텔", kind="LODGING", status="CONFIRMED"),
            )

    visitor = Member(uuid4(), "visitor")
    identities = {"demo": Member(uuid4(), "demo", "DEMO"), "owner": Member(uuid4(), "owner", "OWNER")}

    async def verify(token):
        return visitor if token == "visitor" else identities.get(token)

    async def profile(token):
        return private_name

    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as store:
        await store.migrate()
        service = Conversations(store.pool, PrivateBot())
        cid = int((await service.create(visitor.id, private_name, f"{private_name}의 예약 {private_reservation}"))["id"])
        messages = await service.send(cid, visitor, f"{private_name}의 {private_reservation} 취소 규정 문의")
        await service.react(cid, visitor.id, messages[-1]["id"], "DISLIKE")
        trace_id = await store.pool.fetchval(
            "SELECT id FROM support.turn_trace WHERE conversation_id=$1", cid,
        )
        await service.send(cid, visitor, "상담원 연결")
        await store.pool.execute(
            "UPDATE support.conversation SET handoff=jsonb_set(handoff, '{reason}', to_jsonb($2::text)) WHERE id=$1",
            cid, "가상 자유 입력 인계 사유",
        )
        await store.pool.execute(
            """UPDATE support.turn_trace
               SET stages=jsonb_set(stages, '{0,summary,futureField}', to_jsonb($2::text)) WHERE id=$1""",
            trace_id, "가상 신규 추적 필드",
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=create_app(Runtime(service, verify, profile))), base_url="http://test",
        ) as api:
            for path in (
                "/admin/support/conversations",
                f"/admin/support/conversations/{cid}",
                "/admin/bot-metrics",
                f"/admin/support-traces/{trace_id}",
            ):
                owner = await api.get(path, headers={"Authorization": "Bearer owner"})
                demo = await api.get(path, headers={"Authorization": "Bearer demo"})
                assert owner.status_code == demo.status_code == 200
                assert private_reservation in owner.text and private_name in owner.text, path
                assert private_reservation not in demo.text and private_name not in demo.text, path
                if path.endswith(str(trace_id)):
                    assert "가상 신규 추적 필드" in owner.text
                    assert "futureField" not in demo.text
                if path.startswith("/admin/support/conversations"):
                    assert "가상 자유 입력 인계 사유" in owner.text
                    assert "가상 자유 입력 인계 사유" not in demo.text
            customer = await api.get(f"/support/conversations/{cid}/messages",
                                     headers={"Authorization": "Bearer visitor"})
            assert private_reservation in customer.text
