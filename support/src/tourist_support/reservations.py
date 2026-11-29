import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import httpx
from pydantic import BaseModel, ValidationError

RESERVATION_ID = re.compile(r"(?<![A-Za-z0-9_])R-[0-9]{1,32}(?![A-Za-z0-9_])", re.IGNORECASE)

ACTION = re.compile(r"(취소|변경|바꿔|옮겨).{0,10}(해|주세요|줘|싶)|날짜.{0,12}(뒤로|앞으로).{0,7}(변경|바꿔)")
LOOKUP = re.compile(
    r"(?<!\w)(?:내|제|본인(?:의)?|나의)\s*(?:숙소\s*)?예약|"
    r"(?:숙소\s*)?예약(?:을|를)?\s*(?:내역|조회)|예약한\s*숙소"
)
LOOKUP_GUIDANCE = re.compile(
    r"(?:조회|확인|보는)\s*(?:방법|절차|하는\s*법)|(?:어디서|어떻게).{0,12}(?:조회|확인|봐)|"
    r"(?:어떻게|뭐라고).{0,12}(?:표시|나와|뜨)"
)
LOOKUP_DATA = re.compile(
    r"예약\s*(?:번호|정보)(?:를|가|는|이|은)?\s*(?:알려|뭐|무엇)|예약한\s*숙소.{0,6}(?:어디|뭐|무엇)"
)
THIRD_PARTY = re.compile(r"(친구|가족|타인|다른\s*사람|남의|다른\s*계정)")

_policy = json.loads(Path(__file__).with_name("handoff_policy.json").read_text(encoding="utf-8"))
_lookup_clauses = re.compile(
    rf"[{_policy['sentencePunctuation']}{_policy['quoteClausePunctuation']}\r\n]+"
)
_quoted = re.compile(_policy["quotedSpeech"])
_polite_ending = _policy["politeRequestEnding"]
_information = _policy["lookupInformationObject"]
_booking = _policy["bookingObject"]
_lookup_request = re.compile(
    rf"(?:{_policy['lookupDirective']}\s*{_polite_ending}"
    rf"|{_information}(?:을|를)?\s*알려\s*{_polite_ending}"
    rf"|{_information}(?:이|가|은|는)?\s*{_policy['lookupInformationQuestion']}"
    rf"|{_booking}\s*{_policy['lookupFieldQuestion']}"
    rf"|(?:{_information}|{_booking})(?:을|를|만|도)?\s*{_policy['lookupReadWish']}"
    rf"|{_policy['lookupShortRequest']})$"
)
_confirmation_ending = re.compile(rf"(?:{_polite_ending}|하고\s*싶(?:어요|습니다))$")


@dataclass(frozen=True)
class LookupIntent:
    reservation_id: str | None
    confirmation: bool
    third_party: bool = False


def lookup_intent(question: str) -> LookupIntent | None:
    clauses = _lookup_clauses.split(_quoted.sub(" ", question))
    for part in reversed(clauses):
        clause = part.strip()
        identifier = RESERVATION_ID.search(clause)
        if not identifier and LOOKUP_GUIDANCE.search(clause):
            continue
        confirmation = bool(identifier and ACTION.search(clause) and _confirmation_ending.search(clause))
        if confirmation or (
            (identifier or LOOKUP.search(clause) or LOOKUP_DATA.search(clause)) and _lookup_request.search(clause)
        ):
            return LookupIntent(
                identifier[0].upper() if identifier else None, confirmation, bool(THIRD_PARTY.search(question))
            )
    return None


class ReservationUnavailable(RuntimeError):
    pass


class ReservationLoginRequired(RuntimeError):
    pass


class Reservation(BaseModel):
    id: str
    kind: Literal["LODGING"]
    status: Literal["CONFIRMED", "PAYMENT_CHECKING", "EXPIRED", "CANCELLED"]
    title: str


class Reservations:
    def __init__(self, client: httpx.AsyncClient):
        self.client = client

    async def find(self, token: str, reservation_id: str | None) -> Reservation | None:
        headers = {"Authorization": f"Bearer {token}"}
        try:
            if reservation_id and not RESERVATION_ID.fullmatch(reservation_id):
                return None
            response = await self.client.get(
                "/cart/reservations/support-summary", params={"reservationId": reservation_id} if reservation_id else {},
                headers=headers, follow_redirects=False,
            )
            if response.status_code == 401:
                raise ReservationLoginRequired
            if response.is_server_error or response.status_code == 429:
                raise ReservationUnavailable
            if response.status_code != 200:
                return None
            reservation = Reservation.model_validate(response.json())
            if RESERVATION_ID.fullmatch(reservation.id) and (not reservation_id or reservation.id == reservation_id):
                return reservation
        except httpx.RequestError as exc:
            raise ReservationUnavailable from exc
        except (ValidationError, KeyError, ValueError, AttributeError, TypeError):
            return None
        return None
