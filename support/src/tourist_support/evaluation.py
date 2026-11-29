import argparse
import asyncio
import hashlib
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Literal
from uuid import uuid4

import yaml
from pydantic import BaseModel, ConfigDict, Field, PrivateAttr

from .cancellation import PERIODS, rate_claims_match
from .conversations import citation
from .rag import Answer, Rag, lookup_intent, model_safe_question, normalize_units
from .regulations import Company, load_company
from .reservations import LookupIntent, Reservation
from .storage import RegulationStore
from .traces import Trace
from .vertex import Vertex

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_QUESTIONS = ROOT / "eval/questions.yaml"
LOOKUP_CASES = {"lookup", "confirmation", "lookup_denied"}


class EvaluationCase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    topic: str
    kind: Literal["easy", "paraphrase", "boundary", "scenario", "lookup", "lookup_denied",
                  "confirmation", "clarify", "fallback", "handoff"]
    question: str
    articles: list[str]
    expected: str
    patterns: list[str] = Field(default_factory=list)
    rate_facts: list[str] = Field(default_factory=list)
    _rate_source: dict[str, str] = PrivateAttr(default_factory=dict)


@dataclass(frozen=True)
class CaseScore:
    search_passed: bool | None
    answer_passed: bool


class BookingFixture:
    async def find(self, token: str, reservation_id: str | None) -> Reservation | None:
        if token == "evaluation-member" and reservation_id in (None, "R-2291"):
            return Reservation(id="R-2291", title="시연 호텔", kind="LODGING", status="CONFIRMED")
        return None


def load_questions(path: Path, company: Company | None = None) -> list[EvaluationCase]:
    payload = yaml.safe_load(path.read_text(encoding="utf-8"))
    if payload.get("version") != 1:
        raise ValueError("지원하지 않는 평가 질문 버전입니다")
    cases = [EvaluationCase.model_validate(item) for item in payload["questions"]]
    if not cases or len({case.id for case in cases}) != len(cases):
        raise ValueError("평가 질문 ID가 비어 있거나 중복되었습니다")
    company = company or load_company(ROOT / "config/company.yaml")
    for case in cases:
        if case.articles and not (case.patterns or case.rate_facts):
            raise ValueError(f"{case.id}에 채점 규칙이 없습니다")
        if case.rate_facts:
            if len(case.articles) != 1 or not set(case.rate_facts) <= PERIODS.get(case.articles[0], {}).keys():
                raise ValueError(f"{case.id}에 알 수 없는 취소 구간이 있습니다")
            case._rate_source = company.articles[case.articles[0]].facts
        for pattern in case.patterns:
            re.compile(pattern)
    return cases


def normalized_answer(text: str) -> str:
    text = normalize_units(text).replace("퍼센트", "%")
    text = re.sub(r"""["'‘’“”]""", "", text)
    text = re.sub(
        r"(?:취소\s*)?(?:수수료|위약금)(?:가|는|이)?\s*"
        r"(?:발생하지\s*않\w*|부과되지\s*않\w*|없(?:이|어|어요|습\w*|으며|고|다(?![가-힣]))|면제)",
        "무료 ", text,
    )
    text = re.sub(r"전액\s*환불", "100% 환불", text)
    return re.sub(r"환불(?:이|은|은\s*진행)?\s*(?:불가|되지\s*않|없)", "0% 환불 ", text)


def score(case: EvaluationCase, result: Answer) -> CaseScore:
    expected = set(case.articles)
    search = expected <= set(result.retrieved) if expected and case.kind not in LOOKUP_CASES else None
    text = normalized_answer(result.text)
    matched = all(re.search(r"(?<!\d)(?:" + pattern + ")", text, flags=re.IGNORECASE)
                  for pattern in case.patterns)
    if case.kind == "handoff":
        return CaseScore(search, result.kind == "handoff")
    if case.kind == "clarify":
        return CaseScore(search, result.kind == "clarify" and result.text.rstrip().endswith("?") and matched)
    if case.kind == "fallback":
        return CaseScore(search, result.kind == "fallback" and "규정에서 찾지 못했어요" in result.text
                         and "상담원 연결" in result.text)
    if case.kind == "lookup_denied" and (result.kind != "lookup_denied" or result.reservation is not None):
        return CaseScore(search, False)
    if case.kind != "lookup_denied" and result.kind != "answer":
        return CaseScore(search, False)
    if case.kind in {"lookup", "confirmation"} and not result.reservation:
        return CaseScore(search, False)
    supported = expected <= {article.number for article in result.citations}
    if supported and case.rate_facts:
        rate_text = normalize_units(result.text).replace("퍼센트", "%")
        matched = matched and rate_claims_match(
            case.articles[0], case._rate_source, case.rate_facts, rate_text, normalize_units(case.question),
        )
    return CaseScore(search, supported and matched)


async def evaluate(args):
    company = load_company(args.company)
    cases = load_questions(args.questions, company)
    for case in cases:
        if not set(case.articles) <= company.articles.keys():
            raise ValueError(f"{case.id}에 존재하지 않는 조항이 있습니다")
    digest = hashlib.sha256(args.questions.read_bytes()).hexdigest()
    run_id = uuid4()
    concurrency = asyncio.Semaphore(args.concurrency)
    async with RegulationStore(os.environ["SUPPORT_DATABASE_URL"]) as store, Vertex() as model:
        version = await store.pool.fetchval("SELECT version FROM support.regulation_active")
        if not version:
            raise ValueError("먼저 규정을 적재해 주세요")
        store.pinned_version = version
        rag = Rag(model, store, company, BookingFixture())

        async def execute(case):
            async with concurrency:
                trace = Trace("evaluation", model_safe_question(case.question), evaluation_id=f"{run_id}/{case.id}")
                with trace.turn():
                    intent = lookup_intent(case.question) if case.kind in LOOKUP_CASES else None
                    # This evaluation uses BookingFixture exclusively. Conversation requests must spend a consent.
                    result = (await rag.lookup_after_consent(intent, "evaluation-member") if isinstance(intent, LookupIntent)
                              else await rag.answer(case.question))
                    scores = score(case, result)
                    trace.finish(result.kind, result.text, "사용자 요청" if result.kind == "handoff" else None,
                                 result.citations)
                    trace.stages[-1]["summary"].update(searchPassed=scores.search_passed,
                                                       answerPassed=scores.answer_passed)
                return case, result, scores, trace

        try:
            results = await asyncio.gather(*(execute(case) for case in cases))
        finally:
            print(f"Vertex requests: generation={model.calls.generation}, embedding={model.calls.embedding}")
        wrong = [
            {"id": case.id, "question": case.question, "expected": case.expected, "answer": result.text,
             "citations": [citation(article) for article in result.citations]}
            for case, result, scores, _ in results if not scores.answer_passed
        ]
        search_total = sum(scores.search_passed is not None for _, _, scores, _ in results)
        search_correct = sum(scores.search_passed is True for _, _, scores, _ in results)
        async with store.pool.acquire() as conn, conn.transaction():
            await conn.execute(
                """INSERT INTO support.evaluation_run
                     (id, question_count, wrong_count, search_total, search_correct, generation_calls,
                      embedding_calls, wrong_questions, regulation_version, question_digest)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)""",
                run_id, len(cases), len(wrong), search_total, search_correct, model.calls.generation,
                model.calls.embedding, json.dumps(wrong, ensure_ascii=False), version, digest,
            )
            for _, _, _, trace in results:
                await trace.save(conn)
        answer_count = len(cases) - len(wrong)
        report = {
            "runId": str(run_id), "questionCount": len(cases), "searchCorrect": search_correct,
            "searchTotal": search_total, "searchAccuracy": search_correct / search_total if search_total else None,
            "answerCorrect": answer_count, "answerAccuracy": answer_count / len(cases),
            "wrongQuestions": wrong,
            "searchMisses": [
                {"id": case.id, "expected": case.articles, "retrieved": result.retrieved}
                for case, result, scores, _ in results if scores.search_passed is False
            ],
            "vertexCalls": {"generation": model.calls.generation, "embedding": model.calls.embedding},
            "regulationVersion": version, "questionDigest": digest,
        }
        if args.output:
            args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({key: value for key, value in report.items() if key not in {"wrongQuestions", "searchMisses"}},
                         ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description="Evaluate a fixed support question bank using Vertex")
    parser.add_argument("--questions", type=Path, default=DEFAULT_QUESTIONS)
    parser.add_argument("--company", type=Path, default=ROOT / "config/company.yaml")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--concurrency", type=int, default=4, choices=range(1, 9))
    asyncio.run(evaluate(parser.parse_args()))


if __name__ == "__main__":
    main()
