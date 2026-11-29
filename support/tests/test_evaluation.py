from pathlib import Path

import pytest

from tourist_support.evaluation import EvaluationCase, load_questions, score
from tourist_support.rag import Answer
from tourist_support.regulations import Article, load_company, parse_document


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


@pytest.mark.parametrize(("case_id", "answer"), [
    ("Q-025", "일반 열차표는 출발 1일 전까지 수수료 없이 취소할 수 있어요."),
    ("Q-059", "숙소 리뷰는 체크아웃이 지난 뒤 작성할 수 있어요."),
    ("Q-060", "취소된 예약은 안 되고 본인의 ‘확정’ 예약이 필요해요."),
    ("Q-074", "로그인한 본인의 예약만 조회할 수 있어요."),
    ("Q-111", "객실을 담을 때는 잡지 않아요. 예약을 시작할 때 홀드돼요."),
    ("Q-115", "장바구니에 담아두는 것만으로는 객실이 확보되지 않아요."),
    ("Q-118", "이미 지난 항목은 삭제하는 것만 가능합니다."),
])
def test_scores_equivalent_wording_without_changing_the_expected_answer(case_id, answer):
    root = Path(__file__).resolve().parents[1]
    case = next(row for row in load_questions(root / "eval/questions.yaml") if row.id == case_id)
    citation = Article(case.articles[0], "", "", None)
    assert score(case, Answer("answer", answer, (citation,), tuple(case.articles))).answer_passed


def test_grading_rejects_reversed_rates():
    case = next(row for row in load_questions(Path(__file__).resolve().parents[1] / "eval/questions.yaml")
                if row.id == "Q-006")
    rule = Article("2.3", "", "", None)
    assert score(case, Answer("answer", "3일 전은 70%, 2일 전은 50%예요.", (rule,), ("2.3",))).answer_passed
    assert not score(case, Answer("answer", "3일 전은 50%, 2일 전은 70%예요.", (rule,), ("2.3",))).answer_passed


def test_clarification_requires_both_missing_conditions():
    case = next(row for row in load_questions(Path(__file__).resolve().parents[1] / "eval/questions.yaml")
                if row.id == "Q-079")
    assert not score(case, Answer("clarify", "어떤 종류의 예약인가요?")).answer_passed
    assert score(case, Answer("clarify", "예약 종류와 이용 시각을 알려주시겠어요?")).answer_passed


@pytest.mark.parametrize(("text", "passed"), [
    ("출발 2일 전 23:59까지 무료이고 이후 출발 전 10%, 출발 시각부터 20%예요.", True),
    (("출발 2일 전 23:59까지 수수료가 없다. 출발 1일 전 00:00부터 출발 시각 직전까지 수수료는 10%다. "
      "출발 시각부터 수수료는 20%다."), True),
    ("출발 2일 전 23:59까지 무료이고 이후 출발 전 20%, 출발 시각부터 10%예요.", False),
    ("출발 2일 전 23:59까지 무료이고 이후 출발 전 10%, 출발 시각부터 20%가 아니에요.", False),
    ("출발 2일 전 23:59까지 무료가 아니고 이후 출발 전 10%, 출발 시각부터 20%예요.", False),
])
def test_holiday_schedule_scores_period_and_rate_together(text, passed):
    case = next(row for row in load_questions(Path(__file__).resolve().parents[1] / "eval/questions.yaml")
                if row.id == "Q-037")
    result = score(case, Answer("answer", text, (Article("4.2", "", "", None),), ("4.2",)))
    assert result.search_passed is True
    assert result.answer_passed is passed


@pytest.mark.parametrize(("case_id", "text", "passed"), [
    ("Q-031", "전날은 무료이고 당일 출발 전 5%, 출발 이후 15%예요.", True),
    ("Q-031", "일반 버스는 출발 뒤 수수료가 15퍼센트이며, 전날까지 수수료가 없고, 출발 직전까지 5%예요.", True),
    ("Q-031", "전날은 무료이고 당일 출발 전 15%, 출발 이후 5%예요.", False),
    ("Q-031", "출발 3일 전은 무료, 출발 전 5%, 출발 후 15%예요.", False),
    ("Q-031", "전날은 무료, 출발 48시간 전 5%, 출발 후 15%예요.", False),
    ("Q-031", "전날까지 무료, 당일 출발 24시간 전 5%, 출발 시각부터 15%예요.", False),
    ("Q-031", "전날까지 무료, 출발 30분 전 5%, 출발 시각부터 15%예요.", False),
    ("Q-031", "전날은 무료이고 출발 전 5%, 출발 이후 15% 환불이에요.", False),
    ("Q-031", "전날은 무료이고 출발 전 5%, 출발 이후 15%가 아니에요.", False),
    ("Q-036", "출발 후 15%, 출발 전 5%예요. 차이는 10%포인트예요.", True),
    ("Q-036", "출발 후 15퍼센트, 전날까지 무료, 출발 전 5퍼센트. 차이는 10퍼센트포인트예요.", True),
    ("Q-036", "출발 후 15%, 전날까지 무료, 출발 전 5%. 차이는 15%포인트예요.", False),
    ("Q-036", "출발 후 15%, 전날까지 무료, 출발 전 5%. 무료 구간과 출발 후 차이는 10%포인트예요.", False),
    ("Q-036", "출발 후 15%, 출발 전 5%예요. 차이는 5%포인트예요.", False),
    ("Q-036", "출발 후 5%, 출발 전 15%예요.", False),
    ("Q-036", "출발 후 15%, 출발 전 5%가 아니에요.", False),
    ("Q-006", "입실 이틀 전에는 50퍼센트를 돌려드리고, 사흘 전에는 70퍼센트를 환불해요.", True),
    ("Q-006", "체크인 4일 전은 70%, 1일 전은 50%예요.", False),
    ("Q-006", "체크인 3일 전까지 70%, 2일 전은 50%예요.", False),
    ("Q-006", "3일 전은 70% 수수료, 2일 전은 50%예요.", False),
    ("Q-006", "체크인 3일 전은 70%가 아니고, 2일 전은 50%예요.", False),
    ("Q-027", "출발 후 5%예요.", False),
    ("Q-027", "출발 48시간 전 수수료는 5%다.", False),
    ("Q-027", "출발 1440분 전에는 5퍼센트예요.", False),
    ("Q-027", "당일 출발 30분 전이면 수수료는 5%예요.", True),
    ("Q-028", "출발 30분 전이면 수수료는 5%예요.", True),
    ("Q-028", "출발 30분 전까지 수수료는 5%예요.", False),
    ("Q-032", "출발 72시간 전은 수수료가 없어요.", True),
    ("Q-027", "5퍼센트예요.", True),
    ("Q-037", "출발 시각부터 20%예요. 출발 직전까지 10%이고, 이틀 전 23시 59분까지 무료예요.", True),
])
def test_scores_rate_claims_with_their_conditions(case_id, text, passed):
    case = next(row for row in load_questions(Path(__file__).resolve().parents[1] / "eval/questions.yaml")
                if row.id == case_id)
    rule = Article(case.articles[0], "", "", None)
    result = score(case, Answer("answer", text, (rule,), tuple(case.articles)))
    assert result.search_passed is True
    assert result.answer_passed is passed


def test_canonical_cancellation_facts_pass_all_rate_cases():
    root = Path(__file__).resolve().parents[1]
    company = load_company(root / "config/company.yaml")
    articles = {
        article.number: article
        for article in parse_document((root / "regulations/policy.md").read_text(), company)
    }
    for case in load_questions(root / "eval/questions.yaml", company):
        if case.rate_facts:
            number, = case.articles
            text = " ".join(company.articles[number].facts[key] for key in case.rate_facts)
            result = score(case, Answer("answer", text, (articles[number],), (number,)))
            assert result.search_passed is True and result.answer_passed is True, case.id
