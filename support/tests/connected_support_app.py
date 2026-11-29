import json
import os
from pathlib import Path

from tourist_support.app import create_app
from tourist_support.regulations import load_company, parse_document
from tourist_support.storage import RegulationStore

ROOT = Path(__file__).resolve().parents[1]
COMPANY = load_company(ROOT / "config/company.yaml")
ARTICLES = parse_document((ROOT / "regulations/policy.md").read_text(), COMPANY)
HOLIDAY_POLICY = next(article for article in ARTICLES if article.number == "4.2")
HOLIDAY_VECTOR = [1.0, 0.0] + [0.0] * 766
OTHER_VECTOR = [0.0, 1.0] + [0.0] * 766


class FixtureVertex:
    async def __aenter__(self):
        async def embed_article(text):
            return HOLIDAY_VECTOR if text.startswith(HOLIDAY_POLICY.label) else OTHER_VECTOR

        async with RegulationStore(os.environ["SUPPORT_DATABASE_URL"]) as store:
            await store.load(ARTICLES, embed_article)
        return self

    async def __aexit__(self, *_):
        return None

    async def embed(self, question):
        return HOLIDAY_VECTOR

    async def generate(self, prompt, schema):
        return json.dumps({
            "kind": "answer", "text": HOLIDAY_POLICY.text,
            "evidence": [{"article": HOLIDAY_POLICY.number, "quote": HOLIDAY_POLICY.text}],
        })


app = create_app(model_factory=FixtureVertex)
