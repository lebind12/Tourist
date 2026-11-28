import asyncio
import os
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
import yaml
from openapi_schema_validator import OAS30Validator

from tourist_support.app import Runtime, create_app
from tourist_support.auth import Member
from tourist_support.conversations import Conversations, SupportError
from tourist_support.rag import FALLBACK, HANDOFF, Answer
from tourist_support.regulations import Article
from tourist_support.storage import RegulationStore

CONTRACT = yaml.safe_load((Path(__file__).resolve().parents[2] / "contracts/support.yaml").read_text())


def check(response, path, method, status):
    assert response.status_code == status, response.text
    content = CONTRACT["paths"][path][method]["responses"][str(status)]["content"]
    schema = next(iter(content.values()))["schema"]

    def resolve(node):
        if isinstance(node, list):
            return [resolve(part) for part in node]
        if isinstance(node, dict):
            if "$ref" in node:
                return resolve(CONTRACT["components"]["schemas"][node["$ref"].rsplit("/", 1)[-1]])
            return {key: resolve(value) for key, value in node.items()}
        return node

    OAS30Validator(resolve(schema), format_checker=OAS30Validator.FORMAT_CHECKER).validate(response.json())
    return response.json()


class Answers:
    notice = "공개 관리자 화면에 표시돼요."

    async def answer(self, text, token, previous):
        await asyncio.sleep(0)
        if "상담원" in text:
            return Answer("handoff", HANDOFF)
        if "규정 밖" in text:
            return Answer("fallback", FALLBACK)
        return Answer("answer", "20%예요.", (Article("4.2", "명절 승차권 취소", "출발 시각부터 20%다.", None),))


@pytest_asyncio.fixture
async def runtime():
    dsn = os.getenv("SUPPORT_TEST_DATABASE_URL")
    if not dsn:
        pytest.skip("requires pgvector test DB")
    async with RegulationStore(dsn) as store:
        await store.migrate()
        owner = Member(uuid4(), "owner")
        foreign = Member(uuid4(), "foreign")

        async def verify(token):
            return {"owner": owner, "foreign": foreign}.get(token)

        async def profile(token):
            return "테스트 이용자"

        service = Conversations(store.pool, Answers())
        yield Runtime(service, verify, profile), owner, foreign


@pytest.mark.asyncio
async def test_member_rest_matches_contract_and_keeps_user_threads_private(runtime):
    state, _, _ = runtime
    paths = "/support/conversations"
    thread = paths + "/{conversationId}"
    messages = thread + "/messages"
    reactions = messages + "/{messageId}/reaction"
    owner = {"Authorization": "Bearer owner"}
    foreign = {"Authorization": "Bearer foreign"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app(state)), base_url="http://test") as cli:
        check(await cli.get(paths), paths, "get", 401)
        check(await cli.post(paths, json={"topic": " "}, headers=owner), paths, "post", 400)
        row = check(await cli.post(paths, json={"topic": "명절 승차권"}, headers=owner), paths, "post", 201)
        url = f"{paths}/{row['id']}"
        assert check(await cli.get(paths, headers=foreign), paths, "get", 200) == {"items": []}
        check(await cli.get(url, headers=foreign), thread, "get", 404)
        check(await cli.get(url, headers=owner), thread, "get", 200)
        entries = check(await cli.post(url + "/messages", json={"text": "명절표 수수료?"}, headers=owner),
                        messages, "post", 201)["items"]
        assert [entry["role"] for entry in entries] == ["MEMBER", "BOT"]
        assert "공개 관리자 화면" in entries[1]["text"]
        assert entries[1]["citations"][0]["id"] == "4.2"
        check(await cli.get(url + "/messages", headers=owner), messages, "get", 200)
        reaction = url + f"/messages/{entries[1]['id']}/reaction"
        check(await cli.put(reaction, headers=foreign, json={"reaction": "DISLIKE"}), reactions, "put", 404)
        assert check(await cli.put(reaction, headers=owner, json={"reaction": "DISLIKE"}), reactions, "put", 200)[
            "reaction"
        ] == "DISLIKE"


@pytest.mark.asyncio
async def test_concurrent_handoffs_and_assignments_transition_once(runtime):
    state, owner, _ = runtime
    row = await state.conversations.create(owner.id, "회원", "취소")
    cid = int(row["id"])
    await asyncio.gather(*[
        state.conversations.send(cid, owner, "상담원 연결해 주세요.") for _ in range(2)
    ])
    snapshot = await state.conversations.get(cid, owner.id)
    assert snapshot["status"] == "WAITING_AGENT"
    assert snapshot["handoff"]["reason"] == "사용자 요청"

    first, second = uuid4(), uuid4()
    assignments = await asyncio.gather(
        state.conversations.assign(cid, first, "첫째"),
        state.conversations.assign(cid, second, "둘째"),
        return_exceptions=True,
    )
    assert sum(isinstance(result, SupportError) for result in assignments) == 1
    assigned = first if not isinstance(assignments[0], SupportError) else second
    await state.conversations.resolve(cid, assigned)
    with pytest.raises(SupportError, match="CONVERSATION_RESOLVED"):
        await state.conversations.send(cid, owner, "다시 보냅니다")


@pytest.mark.asyncio
@pytest.mark.parametrize(("texts", "reason"), [
    (["규정 밖 하나", "규정 밖 둘"], "연속 근거 없음"),
    (["똑같은 질문", "똑같은 질문? "], "같은 질문 반복"),
    (["첫 질문", "두 번째 질문"], "싫어요 2회"),
])
async def test_handoff_rules(runtime, texts, reason):
    state, owner, _ = runtime
    row = await state.conversations.create(owner.id, "회원", "문의")
    cid = int(row["id"])
    for text in texts:
        entries = await state.conversations.send(cid, owner, text)
        if reason == "싫어요 2회":
            message_id = entries[-1]["id"]
            await state.conversations.react(cid, owner.id, message_id, "DISLIKE")
            await state.conversations.react(cid, owner.id, message_id, "DISLIKE")
    row = await state.conversations.get(cid, owner.id)
    assert row["status"] == "WAITING_AGENT"
    assert row["handoff"]["reason"] == reason
