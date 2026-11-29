import asyncio
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import asyncpg
import pytest
import yaml
from fastapi.testclient import TestClient
from redis import Redis
from redis.exceptions import RedisError
from test_rag_index import commit, database_url, repo, write

from tourist_support.app import app
from tourist_support.project_rag.index import refresh_index
from tourist_support.project_rag.models import (
    EMBEDDING_DIMENSIONS,
    VertexEmbedder,
    VertexSettings,
)
from tourist_support.project_rag.search import retrieve

__all__ = ["database_url", "repo"]

QUEUE = "docs/adr/0008-holiday-queue.md"
SUPPORT = "docs/adr/0011-support-llm.md"
PARAPHRASE = "연휴에 이용자가 몰리면 어떻게 처리해?"
CONTRACT = Path(__file__).resolve().parents[2] / "contracts/project-rag.yaml"


def vector(x, y):
    return [x, y] + [0.0] * (EMBEDDING_DIMENSIONS - 2)


async def embed_documents(texts, purpose):
    assert purpose == "document"
    embeddings = {"순번표": vector(1, 0), "폴링": vector(0, 1)}
    return [
        next(
            (value for term, value in embeddings.items() if term in text), vector(-1, 0)
        )
        for text in texts
    ]


def assert_contract(response, method, path, status):
    assert response.status_code == status, response.text
    contract = yaml.safe_load(CONTRACT.read_text())

    def resolve(schema):
        if "$ref" not in schema:
            return schema
        value = contract
        for part in schema["$ref"][2:].split("/"):
            value = value[part]
        return value

    def validate(schema, value):
        schema = resolve(schema)
        assert isinstance(
            value, {"string": str, "object": dict, "array": list}[schema["type"]]
        )
        if isinstance(value, dict):
            assert set(schema["required"]) <= value.keys()
            for key, item in value.items():
                validate(schema["properties"][key], item)
        if isinstance(value, list):
            assert len(value) >= schema.get("minItems", 0)
            for item in value:
                validate(schema["items"], item)
        if isinstance(value, str):
            assert len(value) >= schema.get("minLength", 0)
            if "pattern" in schema:
                assert re.search(schema["pattern"], value)

    spec = resolve(contract["paths"][path][method]["responses"][str(status)])
    payload = response.json()
    validate(spec["content"]["application/json"]["schema"], payload)
    return payload


def query_params(url):
    parsed = urlsplit(url)
    assert parsed.path == "/project/source"
    return {key: value[0] for key, value in parse_qs(parsed.query).items()}


@pytest.fixture
def indexed(repo, database_url, monkeypatch):
    write(
        repo,
        "0008-holiday-queue.md",
        "## 대기열\n\n먼저 순번표를 발급한다.\n\n## 입장\n\n폴링으로 순번을 확인한다.",
    )
    write(repo, "0011-support-llm.md", "## 설정\n\nFastAPI와 모델을 선택한다.")
    write(
        repo, "9999-related.md", "## 참고\n\nADR 0011과 0011-support-llm.md를 참고한다."
    )
    private = repo / "docs/conversations/private.md"
    private.parent.mkdir()
    private.write_text("# 비공개\n\n기록 원문")

    def refresh():
        asyncio.run(refresh_index(repo, commit(repo), database_url, embed_documents))

    refresh()
    role_url = (
        urlsplit(database_url)._replace(query="role=tourist_project_rag_web").geturl()
    )
    monkeypatch.setenv("PROJECT_RAG_WEB_DATABASE_URL", role_url)

    @asynccontextmanager
    async def vertex_client(settings, location):
        yield None

    async def embed_query(self, texts, purpose):
        assert purpose == "query"
        [query] = texts
        if query == "임베딩 실패":
            raise TimeoutError("private model error")
        return [vector(1, 0)]

    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", "test-project")
    monkeypatch.setattr(VertexSettings, "client", vertex_client)
    monkeypatch.setattr(VertexEmbedder, "embed", embed_query)
    return refresh


@pytest.fixture
def rate_redis(monkeypatch):
    url = os.getenv("PROJECT_RAG_TEST_REDIS_URL")
    if not url:
        pytest.skip("Set PROJECT_RAG_TEST_REDIS_URL for Redis integration tests")
    monkeypatch.setenv("PROJECT_RAG_REDIS_URL", url)
    prefix = f"project-rag-test:{uuid4().hex}:"
    monkeypatch.setattr("tourist_support.project_rag.limits.RATE_KEY_PREFIX", prefix)
    try:
        with Redis.from_url(url, socket_connect_timeout=2, socket_timeout=2) as redis:
            redis.ping()
            try:
                yield redis, prefix
            finally:
                keys = list(redis.scan_iter(match=f"{prefix}*"))
                if keys:
                    redis.delete(*keys)
    except (RedisError, OSError, ValueError):
        pytest.fail("Disposable Redis setup or cleanup failed", pytrace=False)


@pytest.mark.usefixtures("rate_redis")
def test_paraphrase_opens_exact_indexed_citations_with_distinct_hit_ids(indexed):
    with TestClient(app) as client:
        response = client.post("/project/search", json={"query": PARAPHRASE})
        hits = assert_contract(response, "post", "/project/search", 200)["hits"]
        assert query_params(hits[0]["url"])["path"] == QUEUE
        assert len(hits) == len({hit["id"] for hit in hits}) == 4
        assert len({hit["url"] for hit in hits}) == 4
        # Parsed section IDs are local to the document.
        assert [query_params(hit["url"])["section"] for hit in hits].count(
            "section-3-1"
        ) == 3
        for hit in hits:
            params = query_params(hit["url"])
            source = assert_contract(
                client.get(hit["url"]), "get", "/project/source", 200
            )
            assert source["title"] == hit["title"]
            section = next(
                item for item in source["sections"] if item["id"] == params["section"]
            )
            assert section["heading"] == hit["heading"]
            assert hit["excerpt"] in section["text"]


@pytest.mark.parametrize(
    "query",
    [
        "ADR 0011",
        "ADR 0011에서 선택한 모델",
        "0011-SUPPORT-LLM.MD",
        "docs/adr/0011-support-llm.md",
    ],
)
def test_literal_document_identifiers_outrank_vector_neighbors(indexed, query):
    hits = asyncio.run(retrieve(query))
    assert query_params(hits[0].url)["path"] == SUPPORT


@pytest.mark.parametrize("duplicate_sections", [1, 21])
def test_full_path_outranks_duplicate_basename(repo, indexed, duplicate_sections):
    filename = "shared-name.md"
    decoy = "\n\n".join(
        f"## 참고 {number}\n\n순번표 guides" for number in range(duplicate_sections)
    )
    write(repo, filename, decoy)
    target = f"docs/guides/{filename}"
    (repo / target).parent.mkdir()
    (repo / target).write_text("# 운영 지침\n\n문서 작성 규칙")
    indexed()

    hits = asyncio.run(retrieve(target))
    assert query_params(hits[0].url)["path"] == target


def test_korean_keyword_rank_fuses_with_vector_rank_instead_of_appending(indexed):
    hits = asyncio.run(retrieve("폴링으로"))
    assert [hit.heading for hit in hits[:2]] == ["입장", "대기열"]


def test_adr_number_in_title_uses_identifier_boundaries(repo, indexed):
    (repo / "docs/adr/named-adr.md").write_text("# ADR 0012 · 운영 환경\n\n선택한 기술")
    (repo / "docs/adr/decimal-adr.md").write_text("# ADR 00120 · 다른 문서\n\n순번표")
    indexed()
    hits = asyncio.run(retrieve("ADR 0012를 열어 줘"))
    assert query_params(hits[0].url)["path"] == "docs/adr/named-adr.md"


@pytest.mark.usefixtures("rate_redis")
def test_search_limits_results_and_preserves_a_keyword_beyond_vector_candidates(
    repo, indexed
):
    for n in range(21):
        write(repo, f"filler-{n:02}.md", "## 설명\n\n순번표 안내")
    write(repo, "특수한 & 값 + 공개.md", "## 확인\n\n혼잡제어기 적용")
    indexed()
    hits = asyncio.run(retrieve("혼잡제어기"))
    assert len(hits) == 6
    # The first vector and first lexical candidate tie. The lexical hit is outside
    # the vector top 20, so it cannot outrank the vector hit via a second score.
    assert query_params(hits[0].url)["path"] == QUEUE
    hit = hits[1]
    assert query_params(hit.url)["path"] == "docs/adr/특수한 & 값 + 공개.md"
    with TestClient(app) as client:
        assert_contract(client.get(hit.url), "get", "/project/source", 200)


@pytest.mark.usefixtures("rate_redis")
def test_retrieval_preserves_full_grounding_text_beyond_the_public_excerpt(
    repo, indexed
):
    body = "긴 설명 " * 75 + "요약 이후에 있는 근거"
    write(repo, "detailed-notes.md", body)
    indexed()
    hit = asyncio.run(retrieve("detailed-notes.md"))[0]
    assert hit.text == body
    assert "요약 이후에 있는 근거" not in hit.excerpt
    with TestClient(app) as client:
        response = client.post("/project/search", json={"query": "detailed-notes.md"})
        public_hit = assert_contract(response, "post", "/project/search", 200)["hits"][
            0
        ]
        assert public_hit["id"] == hit.id
        assert public_hit["excerpt"] == hit.excerpt


@pytest.mark.usefixtures("rate_redis")
def test_document_versions_and_removed_sections_follow_public_index(repo, indexed):
    with TestClient(app) as client:
        hits = client.post("/project/search", json={"query": "ADR 0008"}).json()["hits"]
        queue = next(hit for hit in hits if hit["heading"] == "입장")
        params = query_params(queue["url"])
        original = assert_contract(
            client.get(queue["url"]), "get", "/project/source", 200
        )
        assert [item["heading"] for item in original["sections"]] == ["대기열", "입장"]

        write(repo, "0011-support-llm.md", "## 설정\n\n모델 변경")
        indexed()
        assert client.get(queue["url"]).json() == original

        write(
            repo,
            "0008-holiday-queue.md",
            "## 대기열\n\n새 순번표\n\n## 입장\n\n폴링 간격 변경",
        )
        indexed()
        changed = assert_contract(
            client.get(queue["url"]), "get", "/project/source", 409
        )
        revised = query_params(changed["latestUrl"])
        assert revised["section"] == params["section"]
        response = assert_contract(
            client.get(changed["latestUrl"]), "get", "/project/source", 200
        )
        assert response["sections"][1]["text"] == "폴링 간격 변경"

        write(repo, "0008-holiday-queue.md", "## 대기열\n\n새 순번표")
        indexed()
        changed = assert_contract(
            client.get(queue["url"]), "get", "/project/source", 409
        )
        latest = assert_contract(
            client.get(changed["latestUrl"]), "get", "/project/source", 200
        )
        current = query_params(changed["latestUrl"])
        assert current["version"] != params["version"]
        assert current["section"] == latest["sections"][0]["id"]
        missing_section = client.get(
            "/project/source", params={**params, "version": current["version"]}
        )
        assert_contract(missing_section, "get", "/project/source", 404)

        (repo / QUEUE).unlink()
        indexed()
        assert_contract(client.get(queue["url"]), "get", "/project/source", 404)
        for path in [
            "docs/conversations/private.md",
            "docs/adr/../conversations/private.md",
        ]:
            excluded = client.get("/project/source", params={**params, "path": path})
            assert_contract(excluded, "get", "/project/source", 404)


@pytest.mark.usefixtures("rate_redis")
def test_invalid_inputs_and_unavailable_search_return_contract_problems(
    indexed, monkeypatch
):
    with TestClient(app) as client:
        for body in [{}, {"query": "\t \n"}, {"query": "가" * 1001}]:
            response = client.post("/project/search", json=body)
            assert_contract(response, "post", "/project/search", 422)
        response = client.get("/project/source", params={"path": QUEUE, "version": "v"})
        assert_contract(response, "get", "/project/source", 422)
        response = client.post("/project/search", json={"query": "임베딩 실패"})
        assert_contract(response, "post", "/project/search", 503)
        assert "private model error" not in response.text

        monkeypatch.delenv("PROJECT_RAG_WEB_DATABASE_URL")
        response = client.get(
            "/project/source", params={"path": QUEUE, "version": "v", "section": "s"}
        )
        assert_contract(response, "get", "/project/source", 503)


@pytest.mark.usefixtures("rate_redis")
def test_search_rejects_an_index_in_a_different_embedding_space(indexed, request):
    async def change_index_model():
        conn = await asyncpg.connect(request.getfixturevalue("database_url"))
        try:
            await conn.execute(
                "UPDATE project_rag.index_state SET embedding_model = 'other'"
            )
        finally:
            await conn.close()

    asyncio.run(change_index_model())
    with TestClient(app) as client:
        response = client.post("/project/search", json={"query": PARAPHRASE})
        assert_contract(response, "post", "/project/search", 503)
