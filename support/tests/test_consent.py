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
from tourist_support.rag import Answer, Rag
from tourist_support.regulations import Article, load_company
from tourist_support.reservations import Reservations
from tourist_support.storage import RegulationStore

HANDOFF_CASES = json.loads(
    (Path(__file__).resolve().parents[2] / "frontend/tests/fixtures/support-handoff-cases.json").read_text(encoding="utf-8")
)


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
@pytest.mark.parametrize("case", HANDOFF_CASES, ids=[entry["id"] for entry in HANDOFF_CASES])
async def test_handoff_requires_an_explicit_request(case):
    class Bot:
        notice = "대역"

        async def answer(self, text, token, previous):
            assert text == "취소 수수료가 궁금해요." or (case["outcome"] == "answer" and text == case["text"])
            return Answer("answer", "규정 안내 대역")

    member = Member(uuid4(), "fixture-owner")

    async def verify(token):
        return member if token == member.token else None

    async def profile(_):
        return "테스트 회원"

    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as db:
        await db.migrate()
        app = create_app(Runtime(Conversations(db.pool, Bot()), verify, profile))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture.test",
                                     headers={"Authorization": "Bearer fixture-owner"}) as client:
            created = await client.post("/support/conversations", json={"topic": "숙소 문의"})
            assert created.status_code == 201
            path = f"/support/conversations/{created.json()['id']}"
            assert (await client.post(path + "/messages", json={"text": "취소 수수료가 궁금해요."})).status_code == 201
            reply = await client.post(path + "/messages", json={"text": case["text"]})
            assert reply.status_code == 201
            thread = (await client.get(path)).json()
            messages = (await client.get(path + "/messages")).json()
            assert ("consent" in reply.json()) == (case["outcome"] == "lookup")
            assert ("consent" in messages) == (case["outcome"] == "lookup")
            if case["outcome"] == "handoff":
                assert thread["status"] == "WAITING_AGENT"
                assert thread["handoff"]["summary"] == " ".join(case["text"].split())
                assert messages["items"][-1]["text"] == case["text"]
            else:
                assert thread["status"] == "BOT"
                assert thread.get("handoff") is None
                if case["outcome"] == "clarify":
                    assert "무엇을 도와드릴까요?" in messages["items"][-1]["text"]
                    assert (await client.post(path + "/messages", json={"text": case["text"]})).status_code == 201
                    assert (await client.get(path)).json()["status"] == "BOT"


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
@pytest.mark.parametrize("scenario", ["waiting", "assigned", "mixed"])
async def test_human_support_preserves_lookup_request_for_member_and_agent(scenario):
    class Bot:
        notice = "대역"

        async def answer(self, text, token, previous):
            assert text == "상담원 연결"
            return Answer("handoff", "")

        async def lookup_after_consent(self, intent, token):
            pytest.fail("A human support message must not trigger an automatic lookup")

    member = Member(uuid4(), "fixture-owner")

    async def verify(token):
        return member if token == member.token else None

    async def profile(_):
        return "테스트 회원"

    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as db:
        await db.migrate()
        service = Conversations(db.pool, Bot())
        app = create_app(Runtime(service, verify, profile))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://fixture.test",
                                     headers={"Authorization": "Bearer fixture-owner"}) as client:
            created = await client.post("/support/conversations", json={"topic": "상담원 연결 시험"})
            cid = int(created.json()["id"])
            path = f"/support/conversations/{cid}/messages"
            if scenario != "mixed":
                await client.post(path, json={"text": "상담원 연결"})
            if scenario == "assigned":
                await service.assign(cid, uuid4(), "대역 상담원")
            text = "제 예약 R-77 상태 확인하고 날짜를 뒤로 변경해 주세요"
            if scenario == "mixed":
                text = "상담원 연결해 주세요. 제 예약 R-77 상태도 확인해 주세요"
            reply = await client.post(path, json={"text": text})
            assert reply.status_code == 201
            expected = "ASSIGNED" if scenario == "assigned" else "WAITING_AGENT"
            assert (await client.get(path.removesuffix("/messages"))).json()["status"] == expected
            assert "consent" not in reply.json()
            assert reply.json()["items"][-1]["text"] == text
            assert (await service.inbox_thread(cid))["messages"][-1]["text"] == text


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_lookup_requires_owned_single_use_consent_and_keeps_identifiers_out_of_model():
    calls = []
    model_inputs = []
    booking_response = 200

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
        if booking_response == "timeout":
            raise httpx.ReadTimeout("fixture timeout", request=request)
        if booking_response != 200:
            return httpx.Response(booking_response)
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

            async def request(text="제 숙소 예약 R-990을 조회해 주세요."):
                reply = await client.post(path + "/messages", json={"text": text})
                assert reply.status_code == 201
                assert reply.json()["items"][-2]["text"] == "숙소 예약 조회 요청"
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

            approved = await request("상담원 연결해 주세요. 아, 아니요, 제 숙소 예약 R-990만 확인해 주세요.")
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
            event = json.loads(await db.pool.fetchval(
                """SELECT payload FROM support.socket_event
                   WHERE conversation_id=$1 AND payload #>> '{message,id}'=$2""",
                int(path.rsplit("/", 1)[-1]), message_id,
            ))
            assert event["type"] == "MESSAGE_CREATED"
            assert event["message"]["reservation"] == payload["items"][-1]["reservation"]
            assert "reservationId" not in event["message"]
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

            for booking_response, expected in [
                (503, "지금 예약 정보를 불러오지 못했어요. 잠시 뒤 다시 요청해 주세요."),
                ("timeout", "지금 예약 정보를 불러오지 못했어요. 잠시 뒤 다시 요청해 주세요."),
                (429, "지금 예약 정보를 불러오지 못했어요. 잠시 뒤 다시 요청해 주세요."),
                (401, "예약을 조회하려면 다시 로그인해 주세요."),
                (404, "본인 예약만 조회할 수 있어요. 표시할 숙소 예약을 찾지 못했어요."),
            ]:
                surface = await request()
                previous_calls = len(calls)
                assert (await action(surface)).json()["items"][-1]["text"] == expected
                assert (await action(surface)).status_code == 409
                assert len(calls) == previous_calls + 1

            booking_response = 200
            surface = await request("제 예약 R-990 날짜를 뒤로 변경해 주세요.")
            reply = await action(surface)
            assert "‘예약 상세 보기’" in reply.json()["items"][-1]["text"]
            assert "예약 상세 화면에서 취소 확인" in reply.json()["items"][-1]["text"]


FIXTURES = Path(__file__).resolve().parents[2] / "frontend/tests/fixtures"
LOOKUP_TARGET_CASES = [
    case
    for file in ("support-lookup-target-cases.json", "support-exclusion-review-cases.json", "support-exclusion-dialogues.json")
    for case in json.loads((FIXTURES / file).read_text(encoding="utf-8"))
]


def exclusion_layout_dialogues():
    layouts = json.loads((FIXTURES / "support-exclusion-layouts.json").read_text(encoding="utf-8"))
    excluded = layouts["excludedIds"]
    for inquiry_name, inquiry in layouts["inquiries"].items():
        for boundary_name, boundary in layouts["boundaries"].items():
            for list_name, layout in layouts["lists"].items():
                for order, (first, second) in enumerate((excluded, excluded[::-1])):
                    message = inquiry + boundary + layout.format(first=first, second=second) + " 두 예약은 제외해 주세요."
                    name = f"exclusion-layout-{inquiry_name}-{boundary_name}-{list_name}-{order}"
                    yield exclusion_dialogue(name, message, [layouts["inquiryId"]], excluded, layouts["separateId"])

    for scope in layouts["scopeCases"]:
        inquiry, excluded = scope["inquiry"], scope["excluded"]
        for inquiry_form, inquiry_layout in layouts["inquiryLayouts"][str(len(inquiry))].items():
            for exclusion_form, exclusion_layout in layouts["exclusionLayouts"][str(len(excluded))].items():
                boundaries = dict(layouts["boundaries"])
                if not exclusion_layout.startswith("그리고"):
                    boundaries.update(layouts["scopeBoundaries"])
                for boundary_name, boundary in boundaries.items():
                    inquiry_text = inquiry_layout.format(**dict(zip(("first", "second"), inquiry)))
                    exclusion_text = exclusion_layout.format(**dict(zip(("first", "second"), excluded)))
                    name = f"exclusion-scope-{len(inquiry)}-{len(excluded)}-{inquiry_form}-{exclusion_form}-{boundary_name}"
                    yield exclusion_dialogue(name, inquiry_text + boundary + exclusion_text, inquiry, excluded, layouts["separateId"])


def exclusion_dialogue(name, message, inquiry, excluded, separate):
    steps = [
        {"text": message, "reply": "clarify", "excluded": sorted(excluded)},
        *({"text": f"제 예약 {number}를 조회해 주세요.", "reply": "denied"} for number in excluded),
        {"text": "다른 제 예약을 조회해 주세요.", "reply": "clarify"},
    ]
    for number in (*inquiry, separate):
        source = len(steps)
        steps.extend([
            {"text": f"제 예약 {number}를 조회해 주세요.", "consent": number},
            {"approve": source, "card": number},
            {"approve": source},
        ])
    return {"id": name, "steps": steps}


LOOKUP_TARGET_CASES.extend(exclusion_layout_dialogues())


async def check_exclusion_dialogue(client, path, pool, cid, steps, calls):
    replies = {
        "clarify": "어떤 예약을 확인할까요?",
        "denied": "제외하신 예약으로 인식했어요",
        "reset": "예약 제외를 취소했어요",
        "general": "규정 안내 대역",
        "general-guidance": "규정 안내 대역",
    }
    surfaces = {}
    cards = []
    reads = []
    excluded = []
    unresolved = False
    for index, step in enumerate(steps):
        if "text" in step:
            response = await client.post(path + "/messages", json={"text": step["text"]})
            assert response.status_code == 201
            sent = response.json()
            if "consent" in step:
                surfaces[index] = sent["consent"][0]["createSurface"]["surfaceId"]
            else:
                assert "consent" not in sent
                assert replies[step["reply"]] in sent["items"][-1]["text"]
        else:
            source = step["approve"]
            response = await client.post(path + "/consent-actions", json={"version": "1.0", "action": {
                "surfaceId": surfaces[source], "sourceComponentId": "approve", "name": "lookup.approve",
                "context": {}, "timestamp": datetime.now(UTC).isoformat(),
            }})
            assert response.status_code == (200 if "card" in step else 409)
            if "card" in step:
                cards.append(step["card"])
                target = steps[source]["consent"]
                reads.append(None if target == "latest" else target)

        history = (await client.get(path + "/messages")).json()
        assert [item["reservation"]["id"] for item in history["items"] if "reservation" in item] == cards
        assert calls == reads
        pending = await pool.fetchrow(
            "SELECT reservation_id FROM support.pending_lookup WHERE conversation_id=$1", cid,
        )
        if "consent" in step:
            assert history["consent"][0]["createSurface"]["surfaceId"] == surfaces[index]
            target = step["consent"]
            assert pending is not None and pending["reservation_id"] == (None if target == "latest" else target)
        else:
            assert "consent" not in history and pending is None
        excluded = step.get("excluded", excluded)
        unresolved = step.get("unresolved", unresolved)
        saved = await pool.fetchrow(
            """SELECT excluded_ids, unresolved_exclusion
               FROM support.pending_lookup_target WHERE conversation_id=$1""", cid,
        )
        assert sorted(saved["excluded_ids"] if saved else []) == excluded
        assert bool(saved and saved["unresolved_exclusion"]) == unresolved


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
@pytest.mark.parametrize("case", LOOKUP_TARGET_CASES, ids=[entry["id"] for entry in LOOKUP_TARGET_CASES])
async def test_explicit_lookup_target_survives_approval(case):
    calls = []
    member = Member(uuid4(), "fixture-owner")
    other_member = Member(uuid4(), "fixture-other")

    def booking(request):
        target = request.url.params.get("reservationId")
        calls.append(target)
        if target in {"R-222", "R-333"}:
            return httpx.Response(404)
        return httpx.Response(200, json={
            "id": target or "R-2285", "kind": "LODGING", "status": "CONFIRMED", "title": "시험 숙소",
        })

    async def verify(token):
        return {member.token: member, other_member.token: other_member}.get(token)

    async def profile(_):
        return "테스트 회원"

    company = load_company(Path(__file__).resolve().parents[1] / "config/company.yaml")
    async with (
        RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as db,
        httpx.AsyncClient(base_url="http://booking.test", transport=httpx.MockTransport(booking)) as booking_client,
    ):
        await db.migrate()
        rag = Rag(None, None, company, Reservations(booking_client))

        class Bot:
            notice = "대역"

            async def answer(self, *_):
                return Answer("answer", "규정 안내 대역")

            async def lookup_after_consent(self, intent, token):
                return await rag.lookup_after_consent(intent, token)

        app = create_app(Runtime(Conversations(db.pool, Bot()), verify, profile))
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://fixture.test",
            headers={"Authorization": "Bearer fixture-owner"},
        ) as client:
            created = await client.post("/support/conversations", json={"topic": "예약 제외 확인"})
            assert created.status_code == 201
            cid = int(created.json()["id"])
            path = f"/support/conversations/{cid}"
            if "steps" in case:
                await check_exclusion_dialogue(client, path, db.pool, cid, case["steps"], calls)
                return
            old_surface = None
            if case.get("before"):
                old = await client.post(path + "/messages", json={"text": case["before"]})
                old_surface = old.json()["consent"][0]["createSurface"]["surfaceId"]
            sent = await client.post(path + "/messages", json={"text": case["text"]})
            if case.get("additionalExclusion"):
                sent = await client.post(path + "/messages", json={"text": case["additionalExclusion"]})
            assert sent.status_code == 201
            if old_surface:
                rejected = await client.post(path + "/consent-actions", json={"version": "1.0", "action": {
                    "surfaceId": old_surface, "sourceComponentId": "approve", "name": "lookup.approve",
                    "context": {}, "timestamp": datetime.now(UTC).isoformat(),
                }})
                assert rejected.status_code == 409
            thread = (await client.get(path)).json()
            if case.get("outcome") == "handoff":
                assert thread["status"] == "WAITING_AGENT" and "consent" not in sent.json()
            else:
                assert thread["status"] == "BOT" and thread.get("handoff") is None
            assert calls == []
            async def stored_exclusions():
                values = await db.pool.fetchval(
                    "SELECT excluded_ids FROM support.pending_lookup_target WHERE conversation_id=$1", cid,
                )
                return sorted(values or [])

            if "excluded" in case:
                expected = sorted(case["excluded"])
                assert await stored_exclusions() == expected
                if case.get("outcome") == "general":
                    assert "consent" not in sent.json()
                    assert sent.json()["items"][-1]["text"].startswith("규정 안내 대역")
                    sent = await client.post(path + "/messages", json={"text": f"제 예약 {case['target']}를 조회해 주세요."})
                    assert sent.status_code == 201 and calls == []
                if case.get("outcome") in {"handoff", "third_party"}:
                    assert "consent" not in sent.json() and calls == []
                    if case["outcome"] == "third_party":
                        assert "본인 예약만" in sent.json()["items"][-1]["text"]
                    return
                if expected:
                    unrelated = await client.post("/support/conversations", json={"topic": "제외와 무관한 상담"})
                    other_id = int(unrelated.json()["id"])
                    independent = await client.post(
                        f"/support/conversations/{other_id}/messages",
                        json={"text": f"제 예약 {expected[0]}을 조회해 주세요."},
                    )
                    assert independent.status_code == 201 and "consent" in independent.json()
                    assert await db.pool.fetchval(
                        "SELECT reservation_id FROM support.pending_lookup WHERE conversation_id=$1", other_id,
                    ) == expected[0]
                if "consent" not in sent.json():
                    for excluded in case["excluded"]:
                        rejected = await client.post(path + "/messages", json={"text": excluded})
                        assert rejected.status_code == 201 and "consent" not in rejected.json()
                        assert "제외하신 예약으로 인식했어요" in rejected.json()["items"][-1]["text"]
                        assert all("reservation" not in item for item in rejected.json()["items"])
                        assert not await db.pool.fetchval(
                            "SELECT EXISTS(SELECT 1 FROM support.pending_lookup WHERE conversation_id=$1)", cid,
                        )
                        assert await stored_exclusions() == expected and calls == []
                if "restart" in case:
                    await client.post(path + "/messages", json={"text": "조회하지 말아 주세요."})
                    assert await stored_exclusions() == expected
                    blocked = await client.post(path + "/messages", json={"text": case["restart"]})
                    assert "consent" not in blocked.json() and calls == []
                    await client.post(path + "/messages", json={"text": "제외 취소"})
                    assert await stored_exclusions() == []
                    sent = await client.post(path + "/messages", json={"text": case["restart"]})
                    assert sent.status_code == 201
                else:
                    assert await stored_exclusions() == expected
                if case.get("outcome") == "clarify":
                    assert "consent" not in sent.json()
                    assert "어떤 예약을 확인할까요?" in sent.json()["items"][-1]["text"]
                    if case.get("follow"):
                        continued = await client.post(path + "/messages", json={"text": case["follow"]})
                        assert continued.status_code == 201 and "consent" not in continued.json()
                    if case.get("probeGenericApproval"):
                        surface = uuid4()
                        await db.pool.execute(
                            """INSERT INTO support.pending_lookup
                               SELECT $1,id,$2,NULL,false,clock_timestamp()+interval '5 minutes'
                               FROM support.message WHERE conversation_id=$1 AND role='MEMBER'
                               ORDER BY position DESC LIMIT 1""", cid, surface,
                        )
                        rejected = await client.post(path + "/consent-actions", json={"version": "1.0", "action": {
                            "surfaceId": str(surface), "sourceComponentId": "approve", "name": "lookup.approve",
                            "context": {}, "timestamp": datetime.now(UTC).isoformat(),
                        }})
                        assert rejected.status_code == 409 and calls == []
                    sent = await client.post(path + "/messages", json={"text": case["target"]})
                    assert sent.status_code == 201 and calls == []
            if "reply" in case:
                assert "consent" not in sent.json()
                assert "예약번호를 하나만 알려 주세요" in sent.json()["items"][-1]["text"]
                isolated = await client.post("/support/conversations", json={"topic": "별도 상담"})
                other_path = f"/support/conversations/{isolated.json()['id']}/messages"
                assert "consent" not in (await client.post(other_path, json={"text": case["reply"]})).json()
                foreign = await client.post(path + "/messages", json={"text": case["reply"]},
                                            headers={"Authorization": "Bearer fixture-other"})
                assert foreign.status_code == 404
                if "interrupt" in case:
                    await client.post(path + "/messages", json={"text": case["interrupt"]})
                if case.get("expire"):
                    await db.pool.execute(
                        "UPDATE support.pending_lookup_target SET expires_at=clock_timestamp() WHERE conversation_id=$1",
                        cid,
                    )
                sent = await client.post(path + "/messages", json={"text": case["reply"]})
                assert sent.status_code == 201 and calls == []
            stale = None
            if "correction" in case:
                original = sent.json()["consent"]
                first = case.get("reply", case.get("initial"))
                duplicate = await client.post(path + "/messages", json={"text": first})
                assert duplicate.json()["consent"] == original
                stale = {"version": "1.0", "action": {
                    "surfaceId": original[0]["createSurface"]["surfaceId"], "sourceComponentId": "approve",
                    "name": "lookup.approve", "context": {}, "timestamp": datetime.now(UTC).isoformat(),
                }}
                sent, retry = await asyncio.gather(*(
                    client.post(path + "/messages", json={"text": case["correction"]}) for _ in range(2)
                ))
                assert sent.status_code == retry.status_code == 201
                assert sent.json().get("consent") == retry.json().get("consent")
                assert sent.json().get("consent") != original
                assert calls == []
            if "excluded" in case:
                assert await stored_exclusions() == ([] if "restart" in case else sorted(case["excluded"]))
            pending = await db.pool.fetchrow(
                "SELECT reservation_id, surface_id, confirmation FROM support.pending_lookup WHERE conversation_id=$1", cid
            )
            target = case["target"]
            if target is None:
                assert pending is None and "consent" not in sent.json()
                if "interrupt" not in case and not case.get("expire"):
                    assert "예약번호를 하나만 알려 주세요" in sent.json()["items"][-1]["text"]
                if stale:
                    assert (await client.post(path + "/consent-actions", json=stale)).status_code == 409
                    assert calls == []
                return

            assert pending is not None and pending["reservation_id"] == target
            if case.get("confirmation"):
                assert pending["confirmation"]
            assert sent.json()["consent"][0]["createSurface"]["surfaceId"] == str(pending["surface_id"])
            event = {"version": "1.0", "action": {
                "surfaceId": str(pending["surface_id"]), "sourceComponentId": "approve",
                "name": "lookup.approve", "context": {}, "timestamp": datetime.now(UTC).isoformat(),
            }}
            if "reply" in case or "correction" in case:
                duplicate = await client.post(path + "/messages", json={"text": case.get("correction", case.get("reply"))})
                assert duplicate.json()["consent"] == sent.json()["consent"]
                assert calls == []
            if stale:
                rejected, approved = await asyncio.gather(
                    client.post(path + "/consent-actions", json=stale),
                    client.post(path + "/consent-actions", json=event),
                )
                assert rejected.status_code == 409
            else:
                approved = await client.post(path + "/consent-actions", json=event)
            assert approved.status_code == 200 and calls == [target]
            assert "consent" not in approved.json()
            stored = (await client.get(path + "/messages")).json()["items"][-1]
            assert stored["id"] == approved.json()["items"][-1]["id"]
            if case["found"]:
                assert stored["reservation"]["id"] == target
                if case.get("confirmation"):
                    assert "예약 상세 화면에서 취소 확인" in stored["text"]
            else:
                assert "reservation" not in stored
                assert "찾지 못했어요" in stored["text"]
            assert (await client.post(path + "/consent-actions", json=event)).status_code == 409
            if "reply" in case:
                duplicate = await client.post(path + "/messages", json={"text": case["reply"]})
                assert "consent" not in duplicate.json()
            if "excluded" in case:
                assert await stored_exclusions() == ([] if "restart" in case else sorted(case["excluded"]))
            if case.get("outcome") == "clarify" and case["excluded"]:
                excluded = case["excluded"][0]
                blocked = await client.post(path + "/messages", json={"text": f"제 예약 {excluded}을 조회해 주세요."})
                assert blocked.status_code == 201 and "consent" not in blocked.json()
                assert "제외하신 예약으로 인식했어요" in blocked.json()["items"][-1]["text"]
                reset = await client.post(path + "/messages", json={"text": case.get("resetText", "제외 취소")})
                assert reset.status_code == 201 and "consent" not in reset.json()
                assert await stored_exclusions() == []
                fresh = await client.post(path + "/messages", json={"text": f"제 예약 {excluded}을 조회해 주세요."})
                assert fresh.status_code == 201 and "consent" in fresh.json()
            assert calls == [target]
