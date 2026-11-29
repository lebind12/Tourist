import json
from pathlib import Path

import httpx
import pytest

from tourist_support.evaluation import load_questions, score
from tourist_support.rag import FALLBACK, Answer, Rag, lookup_intent
from tourist_support.regulations import Article, load_company, parse_document
from tourist_support.reservations import Reservations


class Model:
    def __init__(self, decision):
        self.decision = decision

    async def embed(self, question):
        return [1.0] * 768

    async def generate(self, prompt, schema):
        assert "private-access-token" not in prompt
        return json.dumps(self.decision)


class Search:
    async def search(self, vector, limit, include_cart):
        assert limit == 5 and include_cart
        return [
            Article("4.2", "명절 승차권 취소", "출발 시각부터 수수료는 20%다.", None),
            Article("1.3", "예약 조회", "로그인한 이용자는 본인 예약만 조회할 수 있다.", None),
            Article("1.4", "예약 확인 화면", "취소나 변경은 이용자가 확인한다.", None),
        ]


def rag(model, transport=None):
    company = load_company(Path(__file__).resolve().parents[1] / "config/company.yaml")
    return Rag(Model(model), Search(), company, Reservations(transport) if transport else None)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("decision", "grounded"),
    [
        ({"kind": "answer", "text": "20%예요.", "evidence": [{"article": "4.2", "quote": "출발 시각부터 수수료는 20%다."}]}, True),
        ({"kind": "answer", "text": "25%예요.", "evidence": [{"article": "4.2", "quote": "출발 시각부터 수수료는 20%다."}]}, False),
        ({"kind": "answer", "text": "20%예요.", "evidence": [{"article": "9.9", "quote": "출발 시각부터 수수료는 20%다."}]}, False),
        ({"kind": "answer", "text": "20%예요.", "evidence": [{"article": "4.2", "quote": "수수료는 없다."}]}, False),
        ({"kind": "answer", "text": "20%예요.", "evidence": [{"article": "4.2", "quote": "20%"}]}, False),
        ({"kind": "answer", "text": "20%예요.", "evidence": []}, False),
        ({"kind": "fallback", "text": "서울 날씨는 맑겠어요.", "evidence": []}, False),
    ],
)
async def test_only_answers_with_real_evidence_are_returned(decision, grounded):
    result = await rag(decision).answer("명절표 열차가 떠난 뒤 수수료는?")
    assert result.retrieved == ("4.2", "1.3", "1.4")
    if grounded:
        assert result.text == "출발 시각부터 수수료는 20%다."
        assert result.citations[0].number == "4.2"
    else:
        assert result.text == FALLBACK
        assert not result.citations


@pytest.mark.parametrize(("question", "requires_consent"), [
    ("본인 숙소 예약 상태를 확인해 주세요.", True),
    ("제 숙소 예약을 조회해 주세요.", True),
    ("제 숙소 예약번호가 뭐예요?", True),
    ("제가 예약한 숙소가 어디예요?", True),
    ("내 숙소 예약 번호를 꼭 입력해야 하나요?", False),
    ("숙소 예약 조회 방법을 알려주세요.", False),
    ("내 숙소 예약을 어디서 확인하나요?", False),
    ("결제 결과를 알 수 없으면 내 예약 상태는 어떻게 표시되나요?", False),
    ("숙소 체크인 규정을 알려주세요.", False),
])
def test_lookup_intent_distinguishes_data_requests_from_guidance(question, requires_consent):
    from tourist_support.rag import lookup_intent

    assert (lookup_intent(question) is not None) is requires_consent


@pytest.mark.asyncio
async def test_reservation_lookup_only_reads_with_original_token():
    def booking(request):
        assert request.headers["authorization"] == "Bearer private-access-token"
        assert request.method == "GET"
        if request.url.params["reservationId"] == "R-9999":
            return httpx.Response(404)
        assert request.url.path == "/cart/reservations/support-summary"
        assert request.url.params["reservationId"] == "R-2291"
        return httpx.Response(200, json={
            "id": "R-2291", "title": "시연 호텔", "kind": "LODGING", "status": "CONFIRMED",
        })

    async with httpx.AsyncClient(base_url="https://booking.invalid", transport=httpx.MockTransport(booking)) as client:
        service = rag({}, client)
        foreign = await service.answer("친구 예약 R-9999 조회해 주세요.", "private-access-token")
        assert foreign.reservation is None
        assert "R-9999" not in foreign.text
        question = "내 예약 R-2291 취소해 주세요."
        assert (await service.answer(question, "private-access-token")).kind == "consent_required"
        own = await service.lookup_after_consent(lookup_intent(question), "private-access-token")
        assert own.reservation.id == "R-2291"
        assert "확인 화면" in own.text
        assert own.citations[0].number == "1.4"


def test_grounding_accepts_korean_clock_notation():
    from tourist_support.rag import Decision, grounded_citations

    article = Article("4.2", "명절 승차권 취소", "출발 2일 전 23:59까지는 무료다.", None)
    decision = Decision.model_validate({
        "kind": "answer", "text": "출발 2일 전 23시 59분까지 무료예요.",
        "evidence": [{"article": article.number, "quote": article.text}],
    })
    detail = {}
    assert grounded_citations(decision, [article], detail, "무료 마감은 언제예요?") == (article,)
    assert detail["numbersMatch"]


@pytest.mark.asyncio
async def test_cart_price_question_does_not_trigger_booking_lookup():
    result = await rag({
        "kind": "fallback", "text": "관련 조항이 없어요.", "evidence": [],
    }).answer("오래전에 담은 숙소는 어떤 가격을 보여줘요?", "private-access-token")
    assert result.kind == "fallback"


@pytest.mark.asyncio
async def test_clarification_does_not_depend_on_punctuation():
    result = await rag({
        "kind": "clarify", "text": "어떤 예약인지 알려주시면 정확한 수수료를 안내해 드리겠습니다.", "evidence": [],
    }).answer("취소 수수료가 몇 퍼센트예요?")
    assert result.kind == "clarify" and result.text.endswith("?")


@pytest.mark.asyncio
async def test_clarification_asks_for_conditions_without_repeating_model_claims():
    result = await rag({
        "kind": "clarify", "text": "모든 예약은 무료예요. 어떤 예약인가요?", "evidence": [],
    }).answer("취소 수수료가 얼마예요?")
    assert result.kind == "clarify"
    assert result.text == "어떤 예약인지와 이용 시각을 알려주시겠어요?"


@pytest.mark.asyncio
async def test_holiday_schedule_uses_verified_rule_sentences_even_if_model_swaps_rates():
    root = Path(__file__).resolve().parents[1]
    company = load_company(root / "config/company.yaml")
    article = next(a for a in parse_document((root / "regulations/policy.md").read_text(), company) if a.number == "4.2")

    class HolidayIndex:
        async def search(self, *_):
            return [article]

    model = Model({
        "kind": "answer", "text": "출발 2일 전 23:59까지 무료이고 이후 출발 전 20%, 출발 시각부터 10%예요.",
        "evidence": [{"article": "4.2", "quote": article.text}],
    })
    result = await Rag(model, HolidayIndex(), company).answer("설 열차표 취소하면 수수료 있어요?")
    assert result.kind == "answer"
    assert result.text == article.text
    assert result.citations == (article,)


@pytest.mark.asyncio
@pytest.mark.parametrize(("number", "question", "text", "fact_keys", "addition"), [
    ("3.1", "일반 버스 취소 수수료는?", "전날은 무료이고 당일 출발 전 15%, 출발 이후 5%예요.",
     ("free", "before", "after"), ""),
    ("3.1", "일반 버스 취소 수수료는?", "출발 뒤 15퍼센트를 환불해요.",
     ("after",), ""),
    ("3.1", "일반 버스의 출발 전후 수수료 차이는?", "출발 전 5%, 출발 뒤 15%로 10%포인트 차이예요.",
     ("before", "after"), " 수수료율 차이는 10%포인트예요."),
    ("3.1", "일반 열차를 출발 30분 전에 취소하면 수수료는요?", "출발 30분 전이라 5%예요.",
     ("before",), ""),
    ("2.3", "체크인 사흘 전과 이틀 전 숙소 취소 환불률은?", "체크인 3일 전은 70%, 2일 전은 50%예요.",
     ("partial70", "partial50"), ""),
    ("2.3", "체크인 5일 전 숙소 취소 환불률은?", "70퍼센트 수수료예요.",
     ("partial70",), ""),
    ("2.3", "5일 뒤 입실하는 101,000원 객실을 취소하면 얼마를 받죠?",
     "체크인 5일 전이면 7만 원을 환불해요.", ("partial70", "rounding"), " 계산한 환불액은 70,000원이에요."),
])
async def test_rag_renders_supported_cancellation_terms_and_calculations(number, question, text, fact_keys, addition):
    root = Path(__file__).resolve().parents[1]
    company = load_company(root / "config/company.yaml")
    article = next(a for a in parse_document((root / "regulations/policy.md").read_text(), company) if a.number == number)
    quote = " ".join(company.articles[number].facts[key] for key in fact_keys)

    class PolicyIndex:
        async def search(self, *_):
            return [article]

    model = Model({"kind": "answer", "text": text, "evidence": [{"article": number, "quote": quote}]})
    result = await Rag(model, PolicyIndex(), company).answer(question)
    assert result.kind == "answer"
    assert result.text == quote + addition


@pytest.mark.asyncio
@pytest.mark.parametrize(("case_id", "model_text", "raw_passes", "expected_suffix"), [
    ("Q-036", "출발 전 5%, 출발 후 15%예요. 차이는 10%포인트예요.", True, " 수수료율 차이는 10%포인트예요."),
    ("Q-027", "출발 48시간 전 수수료는 5%다.", False, None),
    ("Q-031", "설 특별 예매 승차권은 전날 무료, 당일 출발 전 5%, 출발 이후 15%예요.", False, ""),
    ("Q-037", "일반 고속버스는 출발 2일 전 23:59까지 무료, 출발 전 10%, 출발 시각부터 20%예요.", False, ""),
    ("Q-037", "일반 KTX 승차권 기준입니다. 출발 2일 전 23:59까지 무료, 출발 전 10%, 출발 시각부터 20%예요.", False, ""),
    ("Q-031", "명절 승차권과는 다른 규정입니다. 일반 교통편은 전날 무료, 당일 출발 전 5%, 출발 후 15%예요.", True, ""),
    ("Q-031", "일반 KTX는 명절 승차권과 달리, 전날 무료, 당일 출발 전 5%, 출발 후 15%예요.", True, ""),
    ("Q-031", "명절 승차권은 일반 KTX와 달리, 전날 무료, 당일 출발 전 5%, 출발 후 15%예요.", False, ""),
    ("Q-027", "숙소 예약 취소 시 환불률은 당일 출발 전 5%입니다.", False, ""),
])
async def test_full_transport_policy_answer_scores_after_grounding(case_id, model_text, raw_passes, expected_suffix):
    root = Path(__file__).resolve().parents[1]
    company = load_company(root / "config/company.yaml")
    case = next(case for case in load_questions(root / "eval/questions.yaml", company) if case.id == case_id)
    number, = case.articles
    article = next(a for a in parse_document((root / "regulations/policy.md").read_text(), company) if a.number == number)

    class PolicyIndex:
        async def search(self, *_):
            return [article]

    model = Model({
        "kind": "answer", "text": model_text,
        "evidence": [{"article": article.number, "quote": article.text}],
    })
    raw_grade = score(case, Answer("answer", model_text, (article,), (article.number,)))
    assert raw_grade.search_passed is True and raw_grade.answer_passed is raw_passes
    result = await Rag(model, PolicyIndex(), company).answer(case.question)
    assert result.text == (article.text + expected_suffix if expected_suffix is not None else FALLBACK)
    grade = score(case, result)
    assert grade.search_passed is True
    assert grade.answer_passed is (expected_suffix is not None)


@pytest.mark.asyncio
async def test_grounding_accepts_full_source_title():
    result = await rag({
        "kind": "answer", "text": "출발 시각부터 20%예요.",
        "evidence": [{"article": "4.2", "quote": "명절 승차권 취소\n출발 시각부터 수수료는 20%다."}],
    }).answer("명절 열차가 이미 출발했어요. 취소 수수료는요?")
    assert result.kind == "answer"



def test_grounding_accepts_day_within_the_cited_range():
    from tourist_support.rag import Decision, grounded_citations

    article = Article("2.3", "숙소 예약 취소", "체크인 3~6일 전 취소는 70% 환불한다.", None)
    decision = Decision.model_validate({
        "kind": "answer", "text": "체크인 4일 전이면 70%예요.",
        "evidence": [{"article": article.number, "quote": article.text}],
    })
    assert grounded_citations(decision, [article], {}, "나흘 전에 취소하면요?") == (article,)


@pytest.mark.asyncio
async def test_korean_particle_after_id_preserves_specific_reservation_lookup():
    def booking(request):
        assert request.url.path == "/cart/reservations/support-summary"
        assert request.url.params["reservationId"] == "R-2291"
        return httpx.Response(200, json={
            "id": "R-2291", "title": "시연 호텔", "kind": "LODGING", "status": "CONFIRMED",
        })

    async with httpx.AsyncClient(base_url="https://booking.invalid", transport=httpx.MockTransport(booking)) as client:
        result = await rag({}, client).lookup_after_consent(
            lookup_intent("제 예약 R-2291이 확정인지 봐주세요."), "private-access-token",
        )
        assert result.reservation and result.reservation.id == "R-2291"


@pytest.mark.parametrize(("text", "quote", "question", "accepted"), [
    ("4일 전 취소는 70%이며 1,000원 미만은 버려요.",
     "체크인 3~6일 전 취소는 70% 환불한다. 환불액은 1,000원 미만을 버리고 1,000원 단위로 계산한다.",
     "숙소 들어가기 나흘 전에 취소하면요?", True),
    ("체크인 5일 전이면 7만 원을 환불해요.",
     "체크인 3~6일 전 취소는 70% 환불한다.",
     "5일 뒤 입실하는 10만 원 객실을 취소하면 얼마를 받죠?", True),
    ("체크인 5일 전이면 8만 원을 환불해요.",
     "체크인 3~6일 전 취소는 70% 환불한다.",
     "5일 뒤 입실하는 10만 원 객실을 취소하면 얼마를 받죠?", False),
    ("체크인 5일 전이면 5만 원을 환불해요.",
     "체크인 1~2일 전 취소는 50% 환불한다.",
     "5일 뒤 입실하는 10만 원 객실을 취소하면 얼마를 받죠?", False),
    ("체크인 5일 전이면 70%를 환불해요.",
     "체크인 3~6일 전 취소는 80% 환불한다.",
     "5일 뒤 입실하는 객실을 취소하면 얼마를 받죠?", False),
])
def test_checks_each_cited_statement_and_calculates_supported_refund(text, quote, question, accepted):
    from tourist_support.rag import Decision, grounded_citations

    article = Article("2.3", "숙소 예약 취소",
                      "체크인 3~6일 전 취소는 70% 환불한다. 체크인 1~2일 전 취소는 50% 환불한다. "
                      "환불액은 1,000원 미만을 버리고 1,000원 단위로 계산한다.", None)
    decision = Decision.model_validate({
        "kind": "answer", "text": text, "evidence": [{"article": article.number, "quote": quote}],
    })
    assert bool(grounded_citations(decision, [article], {}, question)) is accepted


@pytest.mark.parametrize(("text", "accepted"), [
    ("출발 전 5%, 출발 시각부터 15%이므로 10%포인트 차이예요.", True),
    ("출발 전 5%, 출발 시각부터 15%이므로 20%포인트 차이예요.", False),
    ("출발 전 5%, 출발 시각부터 15%이므로 10% 차이예요.", False),
])
def test_percentage_point_difference_requires_two_cited_rates(text, accepted):
    from tourist_support.rag import Decision, grounded_citations

    article = Article("3.1", "일반 교통편 취소", "출발 당일 출발 전 수수료는 5%다. 출발 시각부터 수수료는 15%다.", None)
    decision = Decision.model_validate({
        "kind": "answer", "text": text, "evidence": [{"article": article.number, "quote": article.text}],
    })
    assert bool(grounded_citations(decision, [article], {}, "두 수수료가 얼마나 달라요?")) is accepted


def test_grounding_accepts_numeric_equivalent_of_korean_day_in_question():
    from tourist_support.rag import Decision, grounded_citations

    article = Article("4.2", "명절 승차권 취소", "출발 2일 전 23:59까지 수수료가 없다.", None)
    decision = Decision.model_validate({
        "kind": "answer", "text": "출발 3일 전이라 무료예요.",
        "evidence": [{"article": article.number, "quote": article.text}],
    })
    assert grounded_citations(decision, [article], {}, "출발 사흘 전에 취소해도 공짜인가요?") == (article,)


@pytest.mark.asyncio
@pytest.mark.parametrize(("text", "accepted"), [
    ("체크인 3일 전에는 50%, 2일 전에는 70% 환불합니다.", False),
    ("50%는 체크인 3일 전, 70%는 2일 전이에요.", False),
    ("체크인 3일 전과 2일 전은 각각 50%, 70%예요.", False),
    ("70%는 체크인 3일 전, 50%는 2일 전이에요.", True),
    ("체크인 3일 전과 2일 전은 각각 70%, 50%예요.", True),
])
async def test_rejects_swapped_refund_period_and_rate_in_service(text, accepted):
    root = Path(__file__).resolve().parents[1]
    company = load_company(root / "config/company.yaml")
    article = next(a for a in parse_document((root / "regulations/policy.md").read_text(), company) if a.number == "2.3")

    class PolicyIndex:
        async def search(self, *_):
            return [article]

    model = Model({"kind": "answer", "text": text,
                   "evidence": [{"article": article.number, "quote": article.text}]})
    result = await Rag(model, PolicyIndex(), company).answer("체크인 사흘 전과 이틀 전에 취소하면 각각 몇 퍼센트인가요?")
    assert result.kind == ("answer" if accepted else "fallback")
    assert bool(result.citations) is accepted
