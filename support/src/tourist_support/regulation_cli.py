import argparse
import asyncio
import os
from pathlib import Path

from .regulations import load_company, parse_document
from .storage import RegulationStore
from .vertex import Vertex

ROOT = Path(__file__).resolve().parents[2]


async def run(args):
    company = load_company(args.company)
    async with Vertex() as model:
        try:
            if args.command == "generate":
                source = "\n\n".join(
                    f"## 규정 {number} {article.title}\n"
                    + " ".join(article.facts.values())
                    for number, article in company.articles.items()
                )
                document = await model.generate(
                    "다음 Tourist 데모 규정 조항을 읽기 쉬운 Markdown 단락으로 작성하세요. "
                    "조항 제목, 각 문장, 숫자, 조건, 구두점을 그대로 유지하세요. "
                    "문단 줄바꿈만 조정하고 코드펜스나 다른 문구 없이 출력하세요.\n\n" + source
                )
                parse_document(document, company)
                args.document.write_text(document.strip() + "\n", encoding="utf-8")
                return

            articles = parse_document(args.document.read_text(encoding="utf-8"), company)

            async def embed(text):
                return await model.embed(text, document=True)

            async with RegulationStore(os.environ["SUPPORT_DATABASE_URL"]) as store:
                version = await store.load(articles, embed)
            print(f"Active regulation version: {version} ({len(articles)} articles)")
        finally:
            print(f"Vertex requests: generation={model.calls.generation}, embedding={model.calls.embedding}")


def main():
    parser = argparse.ArgumentParser(description="Generate and load Tourist regulations")
    parser.add_argument("command", choices=["generate", "load"])
    parser.add_argument("--company", type=Path, default=ROOT / "config/company.yaml")
    parser.add_argument("--document", type=Path, default=ROOT / "regulations/policy.md")
    asyncio.run(run(parser.parse_args()))


if __name__ == "__main__":
    main()
