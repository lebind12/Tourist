import math
import re
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field

DIMENSIONS = 768
HEADER = re.compile(r"^## 규정 (\d+\.\d+) (.+)$", re.MULTILINE)


class Rule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str
    facts: dict[str, str]
    scope: str | None = None


class Company(BaseModel):
    model_config = ConfigDict(extra="forbid")
    company: str
    timezone: str
    notice: str
    articles: dict[str, Rule] = Field(min_length=1)


@dataclass(frozen=True)
class Article:
    number: str
    title: str
    text: str
    scope: str | None

    @property
    def label(self) -> str:
        return f"규정 {self.number} {self.title}"


def load_company(path: Path) -> Company:
    return Company.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))


def parse_document(text: str, company: Company) -> list[Article]:
    headers = list(HEADER.finditer(text))
    if [header[1] for header in headers] != list(company.articles):
        raise ValueError("규정 문서 조항 순서 또는 번호가 기준값과 다릅니다")
    if text[:headers[0].start()].strip():
        raise ValueError("첫 조항 앞에는 공백만 올 수 있습니다")
    articles = []
    for index, header in enumerate(headers):
        number, title = header.groups()
        end = headers[index + 1].start() if index + 1 < len(headers) else len(text)
        body = text[header.end():end].strip()
        rule = company.articles[number]
        remaining = " ".join(body.split())
        for fact in rule.facts.values():
            if fact not in remaining:
                raise ValueError(f"규정 {number}의 기준값이 바뀌었거나 누락되었습니다")
            remaining = remaining.replace(fact, "", 1)
        if remaining.strip() or title != rule.title:
            raise ValueError(f"규정 {number}에 기준값과 다른 문장이 있습니다")
        articles.append(Article(number, title, body, rule.scope))
    return articles


def vector_literal(values: Sequence[float]) -> str:
    if len(values) != DIMENSIONS or not all(map(math.isfinite, values)) or not any(values):
        raise ValueError(f"임베딩은 유효한 {DIMENSIONS}차원 벡터여야 합니다")
    return "[" + ",".join(map(str, values)) + "]"
