from pathlib import Path

from tourist_support.evaluation import EvaluationCase, load_questions, score
from tourist_support.rag import Answer
from tourist_support.regulations import Article


def test_question_bank_and_separate_search_answer_scores():
    root = Path(__file__).resolve().parents[1]
    cases = load_questions(root / "eval/questions.yaml")
    assert len(cases) == 120
    assert sum(case.topic == "cart" for case in cases) == 10

    q = EvaluationCase(
        id="Q-1", topic="holiday", kind="boundary", question="명절표 수수료는?",
        articles=["4.2"], expected="20%", patterns=[r"20\s*%"],
    )
    rule = Article("4.2", "명절표", "20%", None)
    wrong = score(q, Answer("answer", "12%", (rule,), ("4.2",)))
    assert wrong.search_passed is True and wrong.answer_passed is False
    correct = score(q, Answer("answer", "20 퍼센트예요.", (rule,), ("4.2",)))
    assert correct.search_passed is True and correct.answer_passed is True
    fallback = score(q, Answer("fallback", "모릅니다.", retrieved=("4.2",)))
    assert fallback.search_passed is True and fallback.answer_passed is False


def test_no_reference_case_does_not_enter_retrieval_denominator():
    q = EvaluationCase(id="Q-2", topic="out", kind="fallback", question="날씨?", articles=[], expected="연결 제안")
    result = score(q, Answer("fallback", "규정에서 찾지 못했어요. 상담원 연결을 도와드릴까요?"))
    assert result.search_passed is None and result.answer_passed is True
