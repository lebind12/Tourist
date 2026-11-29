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
    ("Q-028", "출발 30분 전이면 수수료는 5%예요.", False),
    ("Q-028", "출발 전은 수수료가 5%입니다.", False),
    ("Q-028", "출발 당일 출발 전에는 5%입니다. 그러므로 출발 30분 전에 취소하면 5%입니다.", False),
    ("Q-028", "출발 당일 출발 30분 전에 취소하시면 수수료는 5%입니다.", True),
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


@pytest.mark.parametrize(("case_id", "text", "passed"), [
    ("Q-006", "입실 사흘(3일) 전에 취소하시면 70%가 환불되며, 이틀(2일) 전에는 50%를 환불받으실 수 있어요.", True),
    ("Q-006", "입실 사흘(3일) 전에 취소하시면 50%가 환불되며, 이틀(2일) 전에는 70%를 환불받으실 수 있어요.", False),
    ("Q-006", "입실 사흘(2일) 전에는 70%이고 이틀(2일) 전에는 50%를 환불해요.", False),
    ("Q-005", "체크인 3~6일 전(나흘 전도 포함)에 취소하시면 70%가 환불됩니다. 환불액은 1,000원 미만을 버리고 1,000원 단위로 계산합니다.", True),
    ("Q-005", "체크인 3~6일 전(나흘 전도 포함)에 취소하시면 70%가 환불됩니다. 환불액은 1,000원 미만을 버리고 2,000원 단위로 계산합니다.", False),
    ("Q-031", "일반 교통편에서 전날까지는 수수료가 없으며, 당일 출발 전에는 5%의 취소 수수료가 부과됩니다. 정각부터는 15%를 부과합니다.", True),
    ("Q-031", "일반 교통편에서 전날까지는 수수료가 없으며, 당일 출발 전에는 15%의 취소 수수료가 부과됩니다. 정각부터는 5%를 부과합니다.", False),
    ("Q-026", "전날까지는 수수료가 없습니다. 따라서 내일 출발 예정인 일반 열차표를 오늘 취소하는 경우에는 수수료가 발생하지 않습니다.", True),
    ("Q-026", "전날까지는 수수료가 없습니다. 따라서 오늘 출발 예정인 일반 열차표를 내일 취소하는 경우에는 수수료가 발생하지 않습니다.", False),
    ("Q-034", "출발 당일 출발 전에는 5%입니다. 오후 4시 버스를 당일 오후 3시에 취소하는 것은 출발 당일 출발 전에 해당하므로 수수료는 5%입니다.", True),
    ("Q-034", "출발 당일 출발 전에는 5%입니다. 오후 3시 버스를 당일 오후 4시에 취소하는 것은 출발 당일 출발 전에 해당하므로 수수료는 5%입니다.", False),
    ("Q-033", "출발 전 5%이며, 출발 시각부터 15%로 모두 동일하므로 수수료는 같아요.", False),
    ("Q-036", "이미 출발한 버스표의 수수료는 15%이며 당일 출발 직전에는 수수료가 5%이므로 수수료 차이는 10%포인트입니다.", True),
    ("Q-036", "이미 출발한 버스표의 수수료는 15%이며 당일 출발 직전에는 수수료가 5%이므로 수수료 차이는 10%입니다.", False),
    ("Q-043", "사흘(3일) 전 취소라면 무료예요.", True),
    ("Q-043", "하루(1일) 전 취소라면 무료예요.", False),
    ("Q-044", "출발 전날과 출발 직전에는 둘 다 10%가 부과됩니다. 차이는 없어요.", True),
    ("Q-044", "출발 전날과 출발 이후에는 둘 다 10%가 부과됩니다. 차이는 없어요.", False),
])
def test_accepts_paraphrases_without_loosening_rate_rules(case_id, text, passed):
    root = Path(__file__).resolve().parents[1]
    case = next(row for row in load_questions(root / "eval/questions.yaml") if row.id == case_id)
    number, = case.articles
    result = score(case, Answer("answer", text, (Article(number, "", "", None),), (number,)))
    assert result.search_passed is True
    assert result.answer_passed is passed


@pytest.mark.parametrize(("case_id", "opening", "claims", "passed"), [
    ("Q-031", "일반 교통편은", "전날까지 무료, 당일 출발 전 5%, 출발 후 15%예요.", True),
    ("Q-031", "설 특별 예매 승차권은", "전날까지 무료, 당일 출발 전 5%, 출발 후 15%예요.", False),
    ("Q-031", "명절 열차표의 경우", "전날까지 무료, 당일 출발 전 5%, 출발 후 15%예요.", False),
    ("Q-031", "명절 **열차표**는", "전날까지 무료, 당일 출발 전 5%, 출발 후 15%예요.", False),
    ("Q-031", "일반 고속버스의 경우", "전날까지 무료, 명절 승차권은 당일 출발 전 5%, 출발 후 15%예요.", False),
    ("Q-037", "설 특별 예매 승차권은", "출발 2일 전 23:59까지 무료, 출발 전 10%, 출발 시각부터 20%예요.", True),
    ("Q-037", "**설** 특별 예매 승차권은", "출발 2일 전 23:59까지 무료, 출발 전 10%, 출발 시각부터 20%예요.", True),
    ("Q-037", "일반 고속버스는", "출발 2일 전 23:59까지 무료, 출발 전 10%, 출발 시각부터 20%예요.", False),
    ("Q-037", "일반 철도 승차권의 경우", "출발 2일 전 23:59까지 무료, 출발 전 10%, 출발 시각부터 20%예요.", False),
    ("Q-027", "일반 버스는", "당일 출발 전 5%입니다.", True),
    ("Q-027", "일반 철도 취소 시 수수료율은", "당일 출발 전 5%입니다.", True),
    ("Q-027", "숙소 예약 취소 시 환불률은", "당일 출발 전 5%입니다.", False),
    ("Q-027", "일반 버스 취소 시 환불률은", "당일 출발 전 5%입니다.", False),
    ("Q-027", "숙소 예약 취소 시 수수료율은", "당일 출발 전 5%입니다.", False),
    ("Q-006", "숙소 예약 취소 시 환불률은", "체크인 3일 전 70%, 2일 전 50%예요.", True),
    ("Q-006", "일반 철도는", "체크인 3일 전 70%, 2일 전 50%예요.", False),
    ("Q-006", "숙소 예약 취소 시 수수료율은", "체크인 3일 전 70%, 2일 전 50%예요.", False),
])
def test_rate_claims_keep_the_product_and_meaning_of_the_heading(case_id, opening, claims, passed):
    root = Path(__file__).resolve().parents[1]
    company = load_company(root / "config/company.yaml")
    case = next(row for row in load_questions(root / "eval/questions.yaml", company) if row.id == case_id)
    number, = case.articles
    article = next(
        article for article in parse_document((root / "regulations/policy.md").read_text(), company)
        if article.number == number
    )
    result = score(case, Answer("answer", f"{opening} {claims}", (article,), (number,)))
    assert result.search_passed is True
    assert result.answer_passed is passed


@pytest.mark.parametrize(("case_id", "opening", "passed"), [
    ("Q-037", "명절 KTX 승차권 기준입니다.", True),
    ("Q-037", "일반 KTX 승차권 기준입니다.", False),
    ("Q-037", "일반 SRT 승차권 기준입니다.", False),
    ("Q-037", "KTX 일반 승차권 기준입니다.", False),
    ("Q-037", "SRT 명절 특별 예매 승차권 기준입니다.", True),
    ("Q-037", "일반 KTX와 달리 명절 SRT는", True),
    ("Q-037", "명절 SRT와 달리 일반 KTX는", False),
    ("Q-031", "명절 승차권과는 다른 규정입니다. 일반 교통편은", True),
    ("Q-031", "일반 KTX는 명절 승차권과 규정이 다릅니다.", True),
    ("Q-031", "명절 승차권과는 일반 KTX 규정이 다릅니다.", True),
    ("Q-031", "명절표가 아닌 일반 KTX는", True),
    ("Q-031", "일반 KTX가 아닌 명절표는", False),
    ("Q-031", "명절 승차권 기준이 아닙니다. 일반 KTX는", True),
    ("Q-031", "일반 KTX 기준이 아닙니다.", False),
    ("Q-031", "일반 KTX의 규정이 아니에요.", False),
    ("Q-031", "명절 KTX 규정은 아니에요. 일반 교통 규정입니다.", True),
    ("Q-031", "일반 KTX 규정은 명절 승차권과는 같지 않습니다.", True),
    ("Q-031", "명절표와 일반 KTX에 모두 적용합니다.", False),
    ("Q-031", "명절 승차권과는 다른 규정입니다. 명절 SRT는", False),
])
def test_rate_claims_distinguish_applicable_and_compared_products(case_id, opening, passed):
    root = Path(__file__).resolve().parents[1]
    company = load_company(root / "config/company.yaml")
    case = next(row for row in load_questions(root / "eval/questions.yaml", company) if row.id == case_id)
    number, = case.articles
    article = next(
        article for article in parse_document((root / "regulations/policy.md").read_text(), company)
        if article.number == number
    )
    result = score(case, Answer("answer", f"{opening} {article.text}", (article,), (number,)))
    assert result.search_passed is True
    assert result.answer_passed is passed


@pytest.mark.parametrize(("case_id", "correct_product", "other_product"), [
    ("Q-031", "일반 KTX", "명절 승차권"),
    ("Q-037", "명절 SRT", "일반 KTX"),
])
@pytest.mark.parametrize("subject_first", [False, True])
@pytest.mark.parametrize("comma", ["", ","])
@pytest.mark.parametrize("wrong_product", [False, True])
def test_contrast_scope_is_independent_of_subject_order_and_comma(
    case_id, correct_product, other_product, subject_first, comma, wrong_product,
):
    root = Path(__file__).resolve().parents[1]
    company = load_company(root / "config/company.yaml")
    case = next(row for row in load_questions(root / "eval/questions.yaml", company) if row.id == case_id)
    number, = case.articles
    article = next(
        article for article in parse_document((root / "regulations/policy.md").read_text(), company)
        if article.number == number
    )
    subject, reference = (other_product, correct_product) if wrong_product else (correct_product, other_product)
    contrast = f"{reference}{'과' if reference.endswith('권') else '와'} 달리{comma}"
    opening = f"{subject}는 {contrast}" if subject_first else f"{contrast} {subject}는"
    result = score(case, Answer("answer", f"{opening} {article.text}", (article,), (number,)))
    assert result.search_passed is True
    assert result.answer_passed is not wrong_product
