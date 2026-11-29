import asyncio
import hashlib
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import httpx
import pytest

from tourist_support.app import Runtime, create_app
from tourist_support.auth import Member
from tourist_support.conversations import Conversations
from tourist_support.loop_metrics import LoopMonitor
from tourist_support.metric_routes import aggregate
from tourist_support.rag import Answer, Rag
from tourist_support.regulations import Article, load_company
from tourist_support.reservations import Reservation
from tourist_support.storage import RegulationStore


class Answers:
    notice = "시연 안내"

    async def answer(self, text, token, previous):
        return Answer(
            "answer", "김테스트 님의 예약 R-2291이에요.", (Article("4.2", "명절", "본문", None),),
            reservation=Reservation(id="R-2291", title="시연 호텔", kind="LODGING", status="CONFIRMED"),
        )


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_admin_metrics_use_separate_accuracy_and_reaction_denominators():
    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as db:
        await db.migrate()
        owner = Member(uuid4(), "visitor")
        admin = Member(uuid4(), "demo", "DEMO")
        operator = Member(uuid4(), "operator", "OWNER")

        async def verify(token):
            return {"visitor": owner, "demo": admin, "operator": operator}.get(token)

        async def profile(token):
            return "테스트"

        service = Conversations(db.pool, Answers())
        cid = int((await service.create(owner.id, "테스트", "지표"))["id"])
        question = "김테스트의 예약 R-2291이 궁금해요."
        messages = await service.send(cid, owner, question)
        await service.react(cid, owner.id, messages[-1]["id"], "DISLIKE")
        bank = Path(__file__).resolve().parents[1] / "eval/questions.yaml"
        digest = hashlib.sha256(bank.read_bytes()).hexdigest()
        await db.pool.execute(
            """INSERT INTO support.evaluation_run
                (id, question_count, wrong_count, search_total, search_correct, generation_calls, embedding_calls,
                 wrong_questions, question_digest, finished_at)
               VALUES ($1,10,3,8,7,10,10,'[]',$3,clock_timestamp()-interval '1 second'),
                      ($2,10,1,8,7,10,10,'[]','old-bank',clock_timestamp())""",
            uuid4(), uuid4(), digest,
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=create_app(Runtime(service, verify, profile))), base_url="http://test",
        ) as cli:
            assert (await cli.get("/admin/bot-metrics", headers={"Authorization": "Bearer visitor"})).status_code == 401
            response = await cli.get("/admin/bot-metrics", headers={"Authorization": "Bearer demo"})
            assert response.status_code == 200
            data = response.json()
            assert "김테스트" not in response.text
            assert "R-2291" not in response.text
            assert "reservationId" not in response.text
            public = next(item for item in data["dislikedAnswers"] if item["conversationId"] == str(cid))
            assert public == {
                "conversationId": str(cid), "question": "비공개 상담 질문", "messageId": messages[-1]["id"],
            }
            response = await cli.get("/admin/bot-metrics", headers={"Authorization": "Bearer operator"})
            assert response.status_code == 200
            private = next(item for item in response.json()["dislikedAnswers"] if item["conversationId"] == str(cid))
            assert private["question"] == question
            assert "김테스트" in private["message"]["text"]
            assert private["message"]["reservationId"] == "R-2291"
            assert data["evaluation"]["errorRate"] == 0.3
            assert data["reactions"]["dislikes"] >= 1
            assert len(data["trend"]) == 7
            assert data["trend"][-1]["evaluationErrorRate"] == 0.3


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_second_dislike_counts_handoff_in_a_later_window_without_messages():
    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as db:
        await db.migrate()
        service = Conversations(db.pool, Answers())
        owner = Member(uuid4(), "visitor")
        cid = int((await service.create(owner.id, "테스트", "인계"))["id"])
        first = await service.send(cid, owner, "첫 질문")
        second = await service.send(cid, owner, "둘째 질문")
        await service.react(cid, owner.id, first[-1]["id"], "DISLIKE")
        start = datetime(2020, 1, 1, tzinfo=UTC)
        end = start + timedelta(days=1)
        await db.pool.execute(
            "UPDATE support.message SET created_at=$1 WHERE conversation_id=$2", start - timedelta(days=1), cid,
        )
        await service.react(cid, owner.id, second[-1]["id"], "DISLIKE")
        status = await db.pool.fetchrow("SELECT status, handoff FROM support.conversation WHERE id=$1", cid)
        assert status["status"] == "WAITING_AGENT" and status["handoff"] is not None
        await db.pool.execute(
            "UPDATE support.conversation SET handoff=jsonb_set(handoff, '{at}', to_jsonb($1::text)) WHERE id=$2",
            start.isoformat(), cid,
        )
        empty = await aggregate(db.pool, start, end)
        assert empty["conversations"] == 0
        assert empty["handoffRate"] == 0

        active = int((await service.create(owner.id, "테스트", "새 문의"))["id"])
        await service.send(active, owner, "새 질문")
        await db.pool.execute("UPDATE support.message SET created_at=$1 WHERE conversation_id=$2", start, active)
        stats = await aggregate(db.pool, start, end)
        assert stats["conversations"] == 1
        assert stats["handoffRate"] == 1
        assert stats["autoResolutionRate"] == 1


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_concurrent_turns_above_pool_size_do_not_deadlock_during_search():
    class Embed:
        async def embed(self, question):
            await asyncio.sleep(0.04)
            return [1.0] * 768

        async def generate(self, prompt, schema):
            return '{"kind":"answer","text":"근거","evidence":[]}'

    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as db:
        await db.migrate()
        company = load_company(Path(__file__).resolve().parents[1] / "config/company.yaml")
        service = Conversations(db.pool, Rag(Embed(), db, company))
        member = Member(uuid4(), "visitor")
        threads = [await service.create(member.id, "테스트", "동시 요청") for _ in range(db.pool.get_max_size() + 2)]
        async with asyncio.timeout(5):
            results = await asyncio.gather(*[
                service.send(int(thread["id"]), member, "규정 안내") for thread in threads
            ])
            assert all(len(result) == 2 for result in results)


@pytest.mark.asyncio
async def test_loop_monitor_samples_a_delayed_callback():
    monitor = LoopMonitor(interval=0.005)
    task = asyncio.create_task(monitor.record())
    try:
        await asyncio.sleep(0)
        deadline = asyncio.get_running_loop().time() + 0.030
        while asyncio.get_running_loop().time() < deadline:
            pass
        await asyncio.sleep(0.02)
        assert monitor.report()["maxSeconds"] >= 0.010
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


@pytest.mark.asyncio
@pytest.mark.parametrize("enabled", [False, True])
async def test_model_blocking_switch_controls_when_the_event_loop_can_run(enabled):
    from types import SimpleNamespace

    from google.genai import types

    from tourist_support.traces import RunOptions, run_options
    from tourist_support.vertex import Vertex

    response = types.GenerateContentResponse(candidates=[
        types.Candidate(content=types.Content(parts=[types.Part(text="답변")]))
    ])
    loop = asyncio.get_running_loop()
    callback = loop.create_future()
    order = []

    def scheduled():
        order.append("callback")
        callback.set_result(None)

    def blocking(**_):
        loop.call_soon(scheduled)
        order.append("model returned")
        return response

    async def nonblocking(**_):
        loop.call_soon(scheduled)
        await callback
        order.append("model returned")
        return response

    model = Vertex()
    model._generation = SimpleNamespace(models=SimpleNamespace(generate_content=blocking))
    model.generation = SimpleNamespace(models=SimpleNamespace(generate_content=nonblocking))
    marker = run_options.set(RunOptions(blocking=enabled))
    try:
        async with asyncio.timeout(2):
            assert await model.generate("테스트") == "답변"
            await callback
        expected = ["model returned", "callback"] if enabled else ["callback", "model returned"]
        assert order == expected
    finally:
        run_options.reset(marker)


def test_loop_report_after_cursor_excludes_previous_load():
    monitor = LoopMonitor()
    monitor.observe(0.8)
    cursor = monitor.report()["sequence"]
    monitor.observe(0.01)
    monitor.observe(0.02)
    current = monitor.report(after=cursor)
    assert current["maxSeconds"] == 0.02
    assert current["samples"] == 2
