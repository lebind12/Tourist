import json
import os
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import httpx
import httpx2
import pytest

from tourist_support.auth import Member
from tourist_support.conversations import Conversations
from tourist_support.rag import UNAVAILABLE, Rag
from tourist_support.regulations import Article, load_company
from tourist_support.storage import RegulationStore
from tourist_support.vertex import Vertex


@pytest.mark.asyncio
@pytest.mark.parametrize("timeout", [httpx.ReadTimeout, httpx2.ReadTimeout])
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_transport_exhaustion_preserves_user_notice_and_trace(timeout):
    class Unreachable(Vertex):
        async def embed(self, text):
            return [1.0] * 768

    async def fail(**_):
        raise timeout("internal transport details")

    class Index:
        async def search(self, *_):
            return [Article("2.1", "체크인", "체크인은 15:00이다.", None)]

    model = Unreachable()
    model.generation = SimpleNamespace(models=SimpleNamespace(generate_content=fail))
    root = Path(__file__).resolve().parents[1]
    company = load_company(root / "config/company.yaml")

    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as store:
        await store.migrate()
        conversations = Conversations(store.pool, Rag(model, Index(), company))
        identity = Member(uuid4(), "visitor")
        entry = await conversations.create(identity.id, "이용자", "체크인")
        messages = await conversations.send(int(entry["id"]), identity, "숙소에 언제 가나요?")
        assert model.calls.generation == 2
        assert UNAVAILABLE in messages[-1]["text"]
        stages = json.loads(await store.pool.fetchval(
            "SELECT stages FROM support.turn_trace WHERE conversation_id=$1", int(entry["id"]),
        ))
        failed = next(stage for stage in stages if stage["name"] == "model")
        assert failed["status"] == "error" and failed["summary"]["calls"] == 2
        assert "internal transport details" not in json.dumps(stages)
