import os
from pathlib import Path

import pytest

from tourist_support.regulations import (
    DIMENSIONS,
    Article,
    load_company,
    parse_document,
    vector_literal,
)
from tourist_support.storage import RegulationStore

ROOT = Path(__file__).resolve().parents[1]


def test_regulation_preserves_every_rule_and_rejects_changed_percentages():
    company = load_company(ROOT / "config/company.yaml")
    doc = (ROOT / "regulations/policy.md").read_text()
    articles = parse_document(doc, company)
    assert len(articles) == 15
    with pytest.raises(ValueError, match="2.3"):
        parse_document(doc.replace("70%", "75%"), company)
    with pytest.raises(ValueError, match="4.2"):
        parse_document(doc.replace("출발 시각부터 수수료는 20%", "당일 자정부터 수수료는 20%"), company)


def test_regulation_rejects_prose_before_first_article():
    company = load_company(ROOT / "config/company.yaml")
    doc = (ROOT / "regulations/policy.md").read_text()
    assert parse_document("\n \n" + doc, company) == parse_document(doc, company)
    with pytest.raises(ValueError):
        parse_document("모든 예약은 무료입니다.\n\n" + doc, company)


@pytest.mark.parametrize("vector", [[1.0] * 767, [float("nan")] * 768, [0.0] * 768])
def test_invalid_embedding_is_rejected(vector):
    with pytest.raises(ValueError):
        vector_literal(vector)


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SUPPORT_TEST_DATABASE_URL"), reason="requires pgvector test DB")
async def test_load_is_idempotent_and_searches_active_version():
    calls = []

    async def embed(text):
        calls.append(text)
        return [1.0] * DIMENSIONS

    async with RegulationStore(os.environ["SUPPORT_TEST_DATABASE_URL"]) as store:
        await store.migrate()
        article = Article("2.3", "숙소 예약 취소", "숙소를 취소하면 환불한다.", None)
        before = await store.load([article], embed)
        after = await store.load([article], embed)
        assert before == after
        assert len(calls) <= 1
        assert await store.search([1.0] * DIMENSIONS, 5) == [article]
        async with store.pool.acquire() as conn:
            assert await conn.fetchval(
                "SELECT count(*) FROM support.regulation_article WHERE version = $1", before
            ) == 1
