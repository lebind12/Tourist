import json
import os
from pathlib import Path
from uuid import uuid4

import httpx
import pytest

from tourist_support.app import Runtime, create_app
from tourist_support.auth import Member
from tourist_support.conversations import Conversations
from tourist_support.rag import Rag
from tourist_support.regulations import Article, load_company
from tourist_support.storage import RegulationStore
from tourist_support.traces import STAGES, model_observation


class Model:
    async def embed(self, text):
        return [1.0] * 768

    async def generate(self, prompt, schema):
        model_observation(inputTokens=258)
        return json.dumps({
            "kind": "answer", "text": "출발 시각부터 20%예요.",
            "evidence": [{"article": "4.2", "quote": "출발 시각부터 수수료는 20%다."}],
        })


class Index:
    async def search(self, vector, limit, cart):
        return [Article("4.2", "명절 승차권 취소", "출발 시각부터 수수료는 20%다.", None)]


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_lab_stream_and_public_view_enforce_visibility():
    company = load_company(Path(__file__).resolve().parents[1] / "config/company.yaml")
    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as store:
        await store.migrate()

        async def verify(token):
            return Member(uuid4(), token, token) if token else None

        async def profile(token):
            return "이름"

        service = Conversations(store.pool, Rag(Model(), Index(), company))
        runtime = Runtime(service, verify, profile)
        payload = {"question": "예약 R-1234 김테스트가 물었어요. 명절표 수수료는?"}
        owner = {"Authorization": "Bearer OWNER"}
        demo = {"Authorization": "Bearer DEMO"}
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=create_app(runtime)), base_url="http://test",
        ) as client:
            url = "/admin/support-lab/runs"
            assert (await client.post(url, json=payload)).status_code == 401
            assert (await client.post(url, headers=demo, json=payload)).status_code == 403
            response = await client.post(url, headers=owner, json=payload)
            assert response.status_code == 200, response.text
            events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
            assert events[0]["type"] == "start"
            assert events[-1]["type"] == "done"
            assert tuple(event["stage"]["name"] for event in events[1:-1]) == STAGES
            trace_id = events[0]["traceId"]
            detail = f"/admin/support-traces/{trace_id}"
            assert (await client.get(detail, headers=demo)).status_code == 404
            saved = (await client.get(detail, headers=owner)).json()["stages"]
            assert events[-1]["stages"] == saved
            assert next(stage for stage in saved if stage["name"] == "prompt")["summary"]["inputTokens"] == 258

            lookup = await client.post(url, headers=owner, json={"question": "제 숙소 예약 R-9876을 조회해 주세요."})
            assert lookup.status_code == 200
            assert "R-9876" not in lookup.text
            lookup_events = [json.loads(line[6:]) for line in lookup.text.splitlines() if line.startswith("data: ")]
            assert lookup_events[-1]["type"] == "done"
            stages = {stage["name"]: stage for stage in lookup_events[-1]["stages"]}
            assert stages["outcome"]["summary"]["kind"] == "consent_required"
            assert stages["embedding"]["status"] == stages["prompt"]["status"] == "skipped"

            member = Member(uuid4(), "MEMBER")
            row = await service.create(member.id, "김테스트", "기존 상담")
            items = await service.send(int(row["id"]), member, payload["question"])
            found = await client.get("/admin/support-traces", params={"messageId": items[-1]["id"]}, headers=demo)
            public_id = found.json()["items"][0]["id"]
            public = await client.get(f"/admin/support-traces/{public_id}", headers=demo)
            assert "R-1234" not in public.text and "김테스트" not in public.text
            assert "finalPrompt" not in public.text
            private = await client.get(f"/admin/support-traces/{public_id}", headers=owner)
            assert "R-1234" in private.text and "finalPrompt" in private.text
