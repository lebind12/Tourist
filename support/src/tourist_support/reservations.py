import json
import re
from dataclasses import dataclass
from itertools import pairwise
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
    rf"([{_policy['sentencePunctuation']}{_policy['quoteClausePunctuation']}\r\n]+)"
)
_quoted = re.compile(_policy["quotedSpeech"])
_target_declaration = re.compile(
    rf"{_policy['lookupTargetPrefix']}({RESERVATION_ID.pattern}){_policy['lookupTargetSuffix']}", re.IGNORECASE
)
_verified_target = re.compile(
    rf"({_policy['lookupTargetPrefix']}{RESERVATION_ID.pattern}){_policy['lookupVerifiedTargetSuffix']}$", re.IGNORECASE
)
_target_mention = re.compile(r"(?<![A-Za-z0-9_])R-[0-9]", re.IGNORECASE)
_exclusion_signal = re.compile(_policy["reservationExclusionSignal"], re.IGNORECASE | re.ASCII)
_exclusion_reset = re.compile(_policy["reservationExclusionReset"])
_previous_reservation = re.compile(_policy["reservationPreviousReference"])
_exclusion_reference = re.compile(
    rf"{RESERVATION_ID.pattern}{_policy['reservationExclusionNumberSuffix']}|{_previous_reservation.pattern}",
    re.IGNORECASE,
)
_list_joiner = _policy["reservationExclusionListJoiner"]
_list_label = _policy["reservationExclusionListLabel"]
_list_marker = _policy["reservationExclusionListMarker"]
_exclusion_particles = _policy["reservationExclusionParticles"]
_list_connector = re.compile(rf"{_exclusion_particles}\s*{_list_joiner}(?:\s*{_list_joiner})*\s*")
_exclusion_list_gap = re.compile(rf"(?:(?:도)?\s+|{_list_connector.pattern}){_list_label}")
_list_item_prefix = re.compile(rf"\s*({_list_marker})?(?:{_list_joiner}\s*)*{_policy['lookupTargetPrefix']}")
_blank_line = re.compile(r"\n[^\S\n]*\n")
_paragraph_opener = re.compile(rf"{_blank_line.pattern}\s*(?:{_list_marker})?{_list_joiner}")
_list_item_continuation = re.compile(rf"(?:{_list_connector.pattern}|(?:도)?\s*)")
_list_item_end = re.compile(rf"{_policy['lookupTargetSuffix']}\s*[.!。！]?\s*")
_exclusion_quantity = re.compile(_policy["reservationExclusionQuantity"])
_exclusion_object_tail = rf"(?:{_exclusion_quantity.pattern})?{_exclusion_particles}{_policy['reservationExclusionModifiers']}"
_exclusion_command = _exclusion_object_tail + _policy["reservationExclusionInstruction"]
_exclusion_instruction = re.compile(
    rf"{_exclusion_command}\s*(?={_policy['reservationExclusionBoundary']}|$)"
)
_mixed_exclusion = re.compile(
    rf"{_exclusion_object_tail}{_policy['reservationExclusionStem']}", re.IGNORECASE
)
_list_pointer = _policy["reservationListPointer"]
_forward_reservations = re.compile(_list_pointer + _policy["reservationExclusionListHeader"])
_exclusion_list_lead = re.compile(
    rf"(?:{_forward_reservations.pattern}{_exclusion_command}{_policy['reservationExclusionListLead']}"
    rf"|{_policy['reservationExplicitExclusionHeading']})(?:{_list_marker})?{_list_label}$"
)
_inquiry_boundary = rf"{_policy['sentencePunctuation']}:：;；？\r\n"
_inquiry_text = rf"[^{_inquiry_boundary}]"
_inquiry_request_action = _policy["reservationInquiryRequestAction"]
_inquiry_request_cue = re.compile(
    rf"{_policy['reservationInquiryIndirectQuestion']}\s*(?={_inquiry_request_action})"
    rf"|{_inquiry_request_action}|{_policy['reservationInquiryDirectQuestion']}"
)
_inquiry_list_lead = re.compile(
    rf"(?:^|[{_inquiry_boundary}])"
    rf"(?={_inquiry_text}*(?:{_policy['reservationInquiryTopic']}|비교{_inquiry_text}*{_policy['reservationInquiryContextCue']}))"
    rf"(?={_inquiry_text}*(?:{_policy['reservationInquiryCue']}|{_policy['reservationInquiryContextCue']}"
    rf"|{_inquiry_request_cue.pattern}|[가-힣]면요))"
    rf"({_inquiry_text}+)([{_inquiry_boundary}]+{_list_item_prefix.pattern}{_list_label})$"
)
_included_inquiry_ids = rf"{_list_label}{RESERVATION_ID.pattern}(?:\s*{_list_joiner}\s*{_list_label}{RESERVATION_ID.pattern})*"
_inquiry_target = re.compile(
    rf"(?:({_list_pointer})?{_policy['reservationInquiryCount']}|({_forward_reservations.pattern})|({_included_inquiry_ids}))"
    rf"(?:\s*[(（]\s*({_included_inquiry_ids})(?:\s*포함)?\s*[)）])?{_policy['reservationInquiryTargetTopic']}"
)
_dependent_inquiry_tail = re.compile(_policy["reservationInquiryDependentTail"])
_inquiry_cue = re.compile(_policy["reservationInquiryCue"])
_inquiry_context_cue = re.compile(_policy["reservationInquiryContextCue"])
_inquiry_request_transition = re.compile(_policy["reservationInquiryRequestTransition"])
_comparison_reference = re.compile(_policy["reservationInquiryComparisonReference"])
_inquiry_subject_marker = re.compile(r"[은는이가]")
_inquiry_numbers = _policy["reservationInquiryNumbers"]
_exclusion_list_end = re.compile(
    rf"{_exclusion_object_tail}{_policy['lookupTargetSuffix']}\s*(?=[{_policy['sentencePunctuation']}\r\n]|$)"
)
_reservation_reference = re.compile(_policy["reservationReference"])
_handoff_exclusion = re.compile(
    rf"(?:{_policy['reservationHandoffExclusion']}|"
    rf"{_policy['pastQuoteContext']}{_policy['pastQuoteNoun']}{_policy['pastQuoteDenial']})", re.IGNORECASE,
)
_target_selection = re.compile(_policy["lookupTargetSelection"])
_target_fragment_end = re.compile(_policy["lookupTargetFragmentEnd"])
_comma = re.compile(r"[,，、]+")
LOOKUP_TARGET_CLARIFICATION = _policy["lookupTargetClarification"]
_polite_ending = _policy["politeRequestEnding"]
_information = _policy["lookupInformationObject"]
_booking = _policy["bookingObject"]
_lookup_request = re.compile(
    rf"(?:{_policy['lookupDirective']}\s*{_polite_ending}"
    rf"|{_information}(?:을|를)?\s*알려\s*{_polite_ending}"
    rf"|{_information}(?:이|가|은|는)?\s*{_policy['lookupInformationQuestion']}"
    rf"|{_policy['lookupStatusCheck']}\s*(?:알려|확인해|봐)\s*{_polite_ending}"
    rf"|{_booking}\s*{_policy['lookupFieldQuestion']}"
    rf"|(?:{_information}|{_booking})(?:을|를|만|도)?\s*{_policy['lookupReadWish']}"
    rf"|{_policy['lookupShortRequest']})$"
)
_confirmation_ending = re.compile(rf"(?:{_polite_ending}|하고\s*싶(?:어요|습니다))$")
EXCLUSION_CLARIFICATION = _policy["reservationExclusionClarification"]
EXCLUSION_DENIED = _policy["reservationExclusionDenied"]
EXCLUSION_RESET_REPLY = _policy["reservationExclusionResetReply"]


def _has_exclusion_signal(text: str) -> bool:
    speech = text if _reservation_reference.search(text) else _handoff_exclusion.sub(" ", text)
    return _exclusion_signal.search(speech) is not None


def normalize_lookup_references(text: str) -> str:
    return _reservation_reference.sub(lambda match: f"{match[1] or ''}R-{match[2]}", text)


def anonymize_lookup_references(text: str) -> str:
    return _reservation_reference.sub("[예약번호]", text)


def _mentioned_reservation_ids(text: str) -> frozenset[str]:
    return frozenset(f"R-{match[2]}" for match in _reservation_reference.finditer(text))


@dataclass(frozen=True)
class ReservationExclusionReset:
    reservation_id: str | None


def reservation_exclusion_reset(text: str) -> ReservationExclusionReset | None:
    match = _exclusion_reset.fullmatch(normalize_lookup_references(text.strip()))
    return ReservationExclusionReset(match[1]) if match else None


@dataclass(frozen=True)
class LookupIntent:
    reservation_id: str | None
    confirmation: bool
    third_party: bool = False


@dataclass(frozen=True)
class ReservationExclusion:
    named_ids: frozenset[str]
    references_previous: bool


@dataclass(frozen=True)
class LookupTargetRequired:
    confirmation: bool
    third_party: bool = False
    exclusion: ReservationExclusion | None = None


def reservation_number_reply(text: str) -> str | None:
    content = text.strip().rstrip(".。！!").strip()
    if _quoted.fullmatch(content):
        content = content[1:-1].strip()
    match = _reservation_reference.fullmatch(content)
    return f"R-{match[2]}" if match else None


def _lookup_speech(question: str, *, quoted_text: str = " ") -> str:
    def keep_identifier(quote: re.Match[str]) -> str:
        content = quote[0][1:-1].strip()
        declaration = _target_declaration.fullmatch(content)
        return declaration[1] if declaration else quoted_text

    return _quoted.sub(keep_identifier, question)


def lookup_target_declaration(clause: str) -> str | None:
    declaration = _target_declaration.fullmatch(_lookup_speech(clause).strip())
    return declaration[1].upper() if declaration else None


def _lookup_scopes(question: str) -> list[str]:
    parts = _lookup_clauses.split(_lookup_speech(question))
    clauses: list[str] = []
    for index in range(0, len(parts), 2):
        part = parts[index].strip()
        if not part:
            continue
        # A comma may separate targets or an exclusion from the request that uses them.
        if clauses and index and _comma.fullmatch(parts[index - 1]):
            previous = list(RESERVATION_ID.finditer(clauses[-1]))
            if previous:
                suffix = clauses[-1][previous[-1].end():]
                if _target_fragment_end.fullmatch(suffix) or _exclusion_signal.search(suffix):
                    clauses[-1] += ", " + part
                    continue
        clauses.append(part)
    return clauses


def starts_with_lookup_request(question: str) -> bool:
    clauses = _lookup_scopes(normalize_lookup_references(question))
    for index, clause in enumerate(clauses):
        if _target_declaration.fullmatch(clause):
            continue
        if _lookup_request_intent(". ".join(clauses[:index + 1])) is not None:
            return True
        if not (_has_exclusion_signal(clause) and _mentioned_reservation_ids(clause)):
            break
    return False


def _same_line_list_groups(speech: str) -> list[tuple[int, int]]:
    groups: list[tuple[int, int]] = []
    for reference in _exclusion_reference.finditer(speech):
        start, end = reference.span()
        gap = speech[groups[-1][1]:start] if groups else ""
        if groups and "\n" not in gap and _exclusion_list_gap.fullmatch(gap):
            groups[-1] = groups[-1][0], end
        else:
            groups.append((start, end))
    return groups


_ListOwner = Literal["implicit", "exclusion", "inquiry"]


@dataclass
class _ReservationList:
    start: int
    end: int
    owner: _ListOwner
    remaining: int | None = 0


def _inquiry_target_count(speech: str, start: int) -> int | None:
    skipping_context = False
    while header := _inquiry_list_lead.search(speech, 0, start):
        boundary = header[2]
        if _paragraph_opener.search(boundary) or (skipping_context and _blank_line.search(boundary)):
            break
        clause = header[1]
        scope, contextual = _current_inquiry_scope(clause, boundary[0] in "?？")
        if scope:
            counts = [_remaining_inquiry_targets(clause, phrase) for phrase in scope]
            return None if None in counts else sum(count or 0 for count in counts)
        if not contextual:
            return 0 if RESERVATION_ID.search(clause) else None
        start = header.start(1)
        skipping_context = True
    return 0


def _current_inquiry_scope(clause: str, question: bool) -> tuple[list[re.Match[str]], bool]:
    scopes: list[list[re.Match[str]]] = []
    for phrase in _inquiry_target.finditer(clause):
        if scopes:
            gap = clause[scopes[-1][-1].end():phrase.start()].strip()
            if _list_connector.fullmatch(gap) or (
                gap.startswith(("을", "를")) and _comparison_reference.match(clause, phrase.end())
                and (not gap[1:].strip() or _dependent_inquiry_tail.fullmatch(gap[1:].strip()))
            ):
                scopes[-1].append(phrase)
                continue
        scopes.append([phrase])

    selected = []
    contextual = not scopes and bool(_inquiry_context_cue.search(clause))
    governing_subject = False
    ends = [scope[0].start() for scope in scopes[1:]] + [len(clause)]
    for scope, end in zip(scopes, ends):
        topic_end = scope[-1].end()
        tail = clause[topic_end:end]
        if end == len(clause) and question:
            tail += "?"
        condition = _dependent_inquiry_tail.match(tail)
        predicate = tail[condition.end():] if condition else tail
        contexts = list(_inquiry_context_cue.finditer(predicate))
        context = contexts[0] if contexts else None
        request = next((
            candidate for candidate in _inquiry_request_cue.finditer(predicate)
            if not any(background.start() < candidate.start() and candidate.end() <= background.end()
                       for background in contexts)
        ), None)
        if context and (not request or (
            context.start() < request.start()
            and not _inquiry_request_transition.search(predicate[context.end():request.start()])
        )):
            contextual = True
            continue
        if condition and (
            end != len(clause) or governing_subject
            or not (_inquiry_subject_marker.match(tail) or (tail.startswith(("을", "를")) and request))
            or not _inquiry_cue.search(predicate)
        ):
            contextual = True
            continue
        selected = scope
        governing_subject = bool(_inquiry_subject_marker.fullmatch(tail.strip()))
    return selected, contextual


def _remaining_inquiry_targets(clause: str, target: re.Match[str]) -> int | None:
    pointer, before, after, uncounted, inline_ids, annotation = target.groups()
    included = _mentioned_reservation_ids(annotation or "")
    if inline_ids:
        return 0
    numeral = before or after
    if not numeral:
        if included:
            return 0
        preceding = list(RESERVATION_ID.finditer(clause, 0, target.start()))
        return 1 if preceding and _list_connector.fullmatch(clause, preceding[-1].end(), target.start()) else None
    if not (pointer or uncounted):
        preceding = _same_line_list_groups(clause[:target.start()])
        if preceding:
            first, last = preceding[-1]
            gap = clause[last:target.start()]
            if not gap.strip() or _list_connector.fullmatch(gap):
                included |= _mentioned_reservation_ids(clause[first:last])
    count = _inquiry_numbers.get(numeral)
    return max(0, (count if count is not None else int(numeral)) - len(included))


def _exclusion_lists(
    speech: str, predicate: re.Pattern[str], paragraph_operands: frozenset[int] = frozenset(),
) -> list[_ReservationList]:
    lists: list[_ReservationList] = []
    next_item_start: int | None = None
    previous_tail = ""
    previous_marker = False
    for start, end in _same_line_list_groups(speech):
        line_start = speech.rfind("\n", 0, start) + 1
        newline = speech.find("\n", end)
        line_end = len(speech) if newline == -1 else newline
        prefix = _list_item_prefix.fullmatch(speech, line_start, start)
        header = _exclusion_list_lead.search(speech, 0, start)
        tail = speech[end:line_end]
        plain_end = _list_item_continuation.fullmatch(tail)
        complete = _list_item_end.fullmatch(tail)
        instruction = predicate.match(speech, end)
        eligible = plain_end or complete or instruction
        paragraph_operand = start in paragraph_operands
        inquiry_count = _inquiry_target_count(speech, start) if not paragraph_operand and not header and not instruction and eligible else 0
        previous = lists[-1] if lists else None
        gap = speech[next_item_start:line_start] if next_item_start is not None else ""
        between = gap.strip()
        connector = bool(between and _list_connector.fullmatch(between))
        adjacent = (
            previous is not None and prefix and not paragraph_operand and not header and inquiry_count == 0 and eligible
            and next_item_start is not None and next_item_start <= line_start and (not between or connector)
        )
        if adjacent and previous.owner == "inquiry":
            boundary = speech[next_item_start - 1:start]
            linked_inquiry_items = (
                _list_connector.fullmatch(previous_tail) or connector
                or (previous_marker and prefix[1] and not _blank_line.search(boundary))
            )
            has_room = linked_inquiry_items if previous.remaining is None else previous.remaining > 0
            marked_continuation = previous.remaining and previous_marker and prefix[1] and not between
            adjacent = not instruction and has_room and (marked_continuation or not _paragraph_opener.search(boundary))
        if adjacent:
            current = previous
            current.end = end
        else:
            owner = "exclusion" if header else "implicit" if inquiry_count == 0 else "inquiry"
            current = _ReservationList(start, end, owner, inquiry_count)
            lists.append(current)
        if current.remaining:
            item_count = sum(1 for _ in _exclusion_reference.finditer(speech, start, end))
            current.remaining = max(0, current.remaining - item_count)
        continuation = (prefix or header or current.owner == "inquiry") and (
            plain_end or (complete and (current.owner != "implicit" or (prefix and prefix[1])))
        )
        next_item_start = line_end + 1 if continuation else None
        previous_tail, previous_marker = tail, bool(prefix and prefix[1])
    return [entry for entry in lists if entry.owner != "inquiry"]


def _paragraph_exclusion_operands(speech: str) -> frozenset[int]:
    candidates = list(_blank_line.finditer(speech))
    breaks = []
    refs = list(_exclusion_reference.finditer(speech))
    ref_index = 0
    ends = [line.start() for line in candidates[1:]] + [len(speech)]
    for boundary, end in zip(candidates, ends):
        while ref_index < len(refs) and refs[ref_index].end() <= boundary.start():
            ref_index += 1
        linked = ref_index and _list_connector.fullmatch(speech, refs[ref_index - 1].end(), boundary.start())
        if not linked or _paragraph_exclusion_starts(speech[boundary.end():end], counted_only=True):
            breaks.append(boundary)
    ends = [line.start() for line in breaks[1:]] + [len(speech)]
    return frozenset(
        boundary.end() + start
        for boundary, end in zip(breaks, ends)
        for start in _paragraph_exclusion_starts(speech[boundary.end():end])
    )


def _paragraph_exclusion_starts(paragraph: str, *, counted_only: bool = False) -> set[int]:
    starts = set()
    for scope in _exclusion_lists(paragraph, _exclusion_instruction):
        if not _list_item_prefix.fullmatch(paragraph, 0, scope.start) or not _exclusion_instruction.match(paragraph, scope.end):
            continue
        quantity = _exclusion_quantity.match(paragraph, scope.end)
        if counted_only and not quantity:
            continue
        refs = list(_exclusion_reference.finditer(paragraph, scope.start, scope.end))
        if quantity:
            numeral = quantity[1]
            complete = _inquiry_numbers.get(numeral) == len(refs) or numeral.lstrip("0") == str(len(refs))
        else:
            last_only = paragraph[scope.end:].lstrip().startswith("만")
            gaps = [paragraph[first.end():second.start()] for first, second in pairwise(refs)]
            if last_only:
                for index, gap in enumerate(gaps):
                    gap_break = _blank_line.search(gap)
                    gaps[index] = gap[:gap_break.start()] if gap_break else gap.partition("\n")[0]
            complete = all(_list_connector.fullmatch(gap) for gap in gaps)
        if complete:
            starts.add(scope.start)
    return starts


def lookup_intent(question: str) -> LookupIntent | LookupTargetRequired | None:
    normalized = normalize_lookup_references(question)
    signal = _has_exclusion_signal(normalized)
    intent = _lookup_request_intent(normalized, allow_confirmation=not signal)
    if not signal:
        return intent
    speech = _lookup_speech(normalized, quoted_text="\0").replace("\r\n", "\n").replace("\r", "\n")
    predicate = _mixed_exclusion if intent else _exclusion_instruction
    paragraph_operands = frozenset() if intent else _paragraph_exclusion_operands(speech)
    objects = [
        speech[entry.start:entry.end] for entry in _exclusion_lists(speech, predicate, paragraph_operands)
        if predicate.match(speech, entry.end) or (
            not intent and _exclusion_list_end.match(speech, entry.end) and entry.owner == "exclusion"
        )
    ]
    if not intent and not objects:
        return None
    named_ids = _mentioned_reservation_ids(normalized if intent else " ".join(objects))
    references_previous = any(_previous_reservation.search(obj) for obj in objects)
    return LookupTargetRequired(
        bool(intent and intent.confirmation), bool(THIRD_PARTY.search(question)),
        ReservationExclusion(named_ids, references_previous),
    )


def _lookup_request_intent(question: str, *, allow_confirmation: bool = True) -> LookupIntent | LookupTargetRequired | None:
    clauses = _lookup_scopes(question)
    for index in range(len(clauses) - 1, -1, -1):
        clause = clauses[index]
        mentions = list(RESERVATION_ID.finditer(clause))
        declared = lookup_target_declaration(clauses[index - 1]) if index else None
        has_target = bool(mentions or declared or _target_mention.search(clause))
        if not has_target and LOOKUP_GUIDANCE.search(clause):
            continue
        confirmation = bool(allow_confirmation and has_target and ACTION.search(clause) and _confirmation_ending.search(clause))
        if confirmation or (
            (has_target or LOOKUP.search(clause) or LOOKUP_DATA.search(clause)) and _lookup_request.search(clause)
        ):
            mentioned = {mention[0].upper() for mention in mentions}
            selected = {
                mention[0].upper() for mention in mentions if _target_selection.match(clause, mention.end())
            }
            identifiers = selected or mentioned
            third_party = bool(THIRD_PARTY.search(question))
            if len(identifiers) > 1 or len(_target_mention.findall(clause)) != len(mentions):
                return LookupTargetRequired(confirmation, third_party)
            target = next(iter(identifiers), declared)
            if target is None and index:
                verified = _verified_target.search(clauses[index - 1])
                if verified:
                    target = lookup_target_declaration(verified[1])
            if target is None and _target_mention.search(question):
                return LookupTargetRequired(confirmation, third_party)
            return LookupIntent(target, confirmation, third_party)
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
