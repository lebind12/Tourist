import asyncio
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import httpx
import pytest

from tourist_support.app import Runtime, create_app
from tourist_support.auth import Member
from tourist_support.conversations import Conversations
from tourist_support.rag import Rag
from tourist_support.regulations import Article, load_company
from tourist_support.reservations import Reservations
from tourist_support.storage import RegulationStore


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_lookup_requires_owned_single_use_consent_and_keeps_identifiers_out_of_model():
    calls = []
    model_inputs = []

    class Model:
        async def embed(self, text):
            model_inputs.append(text)
            return [1.0] * 768

        async def generate(self, prompt, _):
            model_inputs.append(prompt)
            return json.dumps({"kind": "answer", "text": "숙소 상세를 보세요.",
                               "evidence": [{"article": "2.1", "quote": "숙소 상세를 보세요."}]})

    class Index:
        async def search(self, *_):
            return [Article("2.1", "숙소 시간", "숙소 상세를 보세요.", None)]

    def booking(request):
        calls.append((request.method, request.url.path))
        assert request.headers["Authorization"] == "Bearer fixture-owner"
        assert request.url.params["reservationId"] == "R-990"
        return httpx.Response(200, json={"id": "R-990", "kind": "LODGING", "status": "CONFIRMED", "title": "대역 숙소"})

    owner, foreign = Member(uuid4(), "fixture-owner"), Member(uuid4(), "fixture-foreign")

    async def verify(token):
        return {owner.token: owner, foreign.token: foreign}.get(token)

    async def profile(_):
        return "테스트 회원"

    company = load_company(Path(__file__).resolve().parents[1] / "config/company.yaml")
    async with (
        RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as db,
        httpx.AsyncClient(base_url="http://booking.test", transport=httpx.MockTransport(booking)) as booking_client,
    ):
        await db.migrate()
        app = create_app(Runtime(Conversations(db.pool, Rag(Model(), Index(), company, Reservations(booking_client))),
                                 verify, profile))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture.test") as client:
            async def room():
                response = await client.post("/support/conversations", json={"topic": "조회 동의 시험"})
                return f"/support/conversations/{response.json()['id']}"

            client.headers["Authorization"] = "Bearer fixture-owner"
            path = await room()
            other = await room()

            async def request():
                reply = await client.post(path + "/messages", json={"text": "제 숙소 예약 R-990을 조회해 주세요."})
                assert reply.status_code == 201
                return reply.json()["consent"][0]["createSurface"]["surfaceId"]

            async def action(surface, name="lookup.approve", path=path, token="fixture-owner"):
                return await client.post(path + "/consent-actions", headers={"Authorization": "Bearer " + token}, json={
                    "version": "1.0",
                    "action": {"surfaceId": surface, "sourceComponentId": name.split(".")[1], "name": name,
                               "context": {}, "timestamp": datetime.now(UTC).isoformat()},
                })

            rejected = await request()
            assert (await client.get(path + "/messages")).json()["consent"][0]["createSurface"]["surfaceId"] == rejected
            assert calls == model_inputs == []
            assert (await action(rejected, token="fixture-foreign")).status_code == 404
            assert (await action(rejected, path=other)).status_code == 409
            assert (await client.post(path + "/consent-actions", json={
                "version": "1.0", "action": {"surfaceId": rejected, "sourceComponentId": "decline",
                    "name": "lookup.approve", "context": {}, "timestamp": datetime.now(UTC).isoformat()},
            })).status_code == 400
            assert (await action(rejected, "lookup.decline")).status_code == 200
            assert (await action(rejected)).status_code == 409
            assert calls == model_inputs == []

            expired = await request()
            await db.pool.execute(
                "UPDATE support.pending_lookup SET expires_at=clock_timestamp() WHERE surface_id=$1",
                expired,
            )
            assert "consent" not in (await client.get(path + "/messages")).json()
            assert (await action(expired)).status_code == 409
            assert calls == model_inputs == []

            stale = await request()
            await db.pool.execute(
                """UPDATE support.message SET text='R-990의 규정이 궁금해요.'
                   WHERE id=(SELECT request_id FROM support.pending_lookup WHERE surface_id=$1)""",
                stale,
            )
            reply = await client.post(path + "/messages", json={"text": "숙소 체크인 규정을 알려주세요."})
            assert reply.status_code == 201 and "consent" not in reply.json()
            assert len(model_inputs) == 2 and all("R-990" not in value for value in model_inputs)
            assert "[예약번호]의 규정이 궁금해요." in model_inputs[-1]
            assert (await action(stale)).status_code == 409 and calls == []

            approved = await request()
            responses = await asyncio.gather(action(approved), action(approved))
            assert sorted(response.status_code for response in responses) == [200, 409]
            assert (await action(approved)).status_code == 409
            payload = (await client.get(path + "/messages")).json()
            assert "consent" not in payload
            assert payload["items"][-1]["reservation"] == {
                "id": "R-990", "kind": "LODGING", "status": "CONFIRMED", "title": "대역 숙소",
            }
            assert "reservationId" not in payload["items"][-1]
            message_id = payload["items"][-1]["id"]
            reaction = await client.put(f"{path}/messages/{message_id}/reaction", json={"reaction": "LIKE"})
            assert reaction.status_code == 200
            assert reaction.json()["reservation"] == payload["items"][-1]["reservation"]
            assert "reservationId" not in reaction.json()
            assert calls == [("GET", "/cart/reservations/support-summary")]
            assert len(model_inputs) == 2

            rejected_replay = await request()
            reply = await client.post(path + "/messages", json={"text": "동의하고 조회"})
            assert reply.status_code == 201 and "consent" not in reply.json()
            assert (await action(rejected_replay)).status_code == 409
            assert calls == [("GET", "/cart/reservations/support-summary")]
