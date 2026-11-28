import json
from pathlib import Path

import httpx
import pytest

from tourist_support.rag import FALLBACK, Rag
from tourist_support.regulations import Article, load_company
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
        ({"kind": "answer", "text": "20%예요.", "evidence": []}, False),
        ({"kind": "fallback", "text": "서울 날씨는 맑겠어요.", "evidence": []}, False),
    ],
)
async def test_only_answers_with_real_evidence_are_returned(decision, grounded):
    result = await rag(decision).answer("명절표 열차가 떠난 뒤 수수료는?")
    assert result.retrieved == ("4.2", "1.3", "1.4")
    if grounded:
        assert result.text == "20%예요."
        assert result.citations[0].number == "4.2"
    else:
        assert result.text == FALLBACK
        assert not result.citations


@pytest.mark.asyncio
async def test_reservation_lookup_only_reads_with_original_token():
    def booking(request):
        assert request.headers["authorization"] == "Bearer private-access-token"
        assert request.method == "GET"
        if request.url.path.endswith("/R-9999"):
            return httpx.Response(404)
        assert request.url.path == "/cart/reservations/R-2291"
        return httpx.Response(200, json={
            "id": "R-2291", "title": "시연 호텔", "kind": "LODGING", "status": "CONFIRMED",
        })

    async with httpx.AsyncClient(base_url="https://booking.invalid", transport=httpx.MockTransport(booking)) as client:
        service = rag({}, client)
        foreign = await service.answer("친구 예약 R-9999 조회해 주세요.", "private-access-token")
        assert foreign.reservation is None
        assert "R-9999" not in foreign.text
        own = await service.answer("내 예약 R-2291 취소해 주세요.", "private-access-token")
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
        assert request.url.path == "/cart/reservations/R-2291"
        return httpx.Response(200, json={
            "id": "R-2291", "title": "시연 호텔", "kind": "LODGING", "status": "CONFIRMED",
        })

    async with httpx.AsyncClient(base_url="https://booking.invalid", transport=httpx.MockTransport(booking)) as client:
        result = await rag({}, client).answer("제 예약 R-2291이 확정인지 봐주세요.", "private-access-token")
        assert result.reservation and result.reservation.id == "R-2291"
