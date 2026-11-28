import asyncio
import os
from pathlib import Path
from uuid import uuid4

import httpx
import pytest

from tourist_support.app import Runtime, create_app
from tourist_support.auth import Member
from tourist_support.conversations import Conversations
from tourist_support.loop_metrics import LoopMonitor
from tourist_support.rag import Answer, Rag
from tourist_support.regulations import Article, load_company
from tourist_support.storage import RegulationStore


class Answers:
    notice = "시연 안내"

    async def answer(self, text, token, previous):
        return Answer("answer", "근거 답변", (Article("4.2", "명절", "본문", None),))


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_admin_metrics_use_separate_accuracy_and_reaction_denominators():
    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as db:
        await db.migrate()
        owner = Member(uuid4(), "visitor")
        admin = Member(uuid4(), "demo", "DEMO")

        async def verify(token):
            return {"visitor": owner, "demo": admin}.get(token)

        async def profile(token):
            return "테스트"

        service = Conversations(db.pool, Answers())
        cid = int((await service.create(owner.id, "테스트", "지표"))["id"])
        messages = await service.send(cid, owner, "규정이 궁금해요.")
        await service.react(cid, owner.id, messages[-1]["id"], "DISLIKE")
        run_id = uuid4()
        await db.pool.execute(
            """INSERT INTO support.evaluation_run
                (id, question_count, wrong_count, search_total, search_correct, generation_calls, embedding_calls, wrong_questions)
               VALUES ($1,10,3,8,7,10,10,'[]')""", run_id,
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=create_app(Runtime(service, verify, profile))), base_url="http://test",
        ) as cli:
            assert (await cli.get("/admin/bot-metrics", headers={"Authorization": "Bearer visitor"})).status_code == 401
            response = await cli.get("/admin/bot-metrics", headers={"Authorization": "Bearer demo"})
            assert response.status_code == 200
            data = response.json()
            assert data["evaluation"]["errorRate"] == 0.3
            assert data["reactions"]["dislikes"] >= 1
            assert next(item for item in data["dislikedAnswers"] if item["conversationId"] == str(cid))[
                "question"
            ] == "규정이 궁금해요."
            assert len(data["trend"]) == 7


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
async def test_vertex_blocking_switch_delays_monitor_without_a_network_call():
    import time
    from types import SimpleNamespace

    from google.genai import types

    from tourist_support.traces import RunOptions, run_options
    from tourist_support.vertex import Vertex

    response = types.GenerateContentResponse(candidates=[
        types.Candidate(content=types.Content(parts=[types.Part(text="답변")]))
    ])

    def blocking(**_):
        time.sleep(0.04)
        return response

    async def nonblocking(**_):
        await asyncio.sleep(0.04)
        return response

    async def verify(enabled, api):
        monitor = LoopMonitor(interval=0.005)
        task = asyncio.create_task(monitor.record())
        model = Vertex()
        client = SimpleNamespace(models=SimpleNamespace(generate_content=api))
        if enabled:
            model._generation = client
        else:
            model.generation = client
        marker = run_options.set(RunOptions(blocking=enabled))
        try:
            await asyncio.sleep(0)
            assert await model.generate("테스트") == "답변"
            await asyncio.sleep(0.012)
            return monitor.report()["maxSeconds"]
        finally:
            run_options.reset(marker)
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    normal = await verify(False, nonblocking)
    blocked = await verify(True, blocking)
    assert blocked >= 0.025
    assert blocked > normal
