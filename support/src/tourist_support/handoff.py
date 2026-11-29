import json
import re
from pathlib import Path
from typing import Literal

from .reservations import lookup_intent

_policy = json.loads(Path(__file__).with_name("handoff_policy.json").read_text(encoding="utf-8"))
_target = _policy["target"]
_short_request = re.compile(rf"{_target}\s*{_policy['shortRequest']}")
_polite_ending = _policy["politeRequestEnding"]
_handoff_command = rf"{_target}\s*(?:{_policy['handoffDirective']}\s*{_polite_ending}|{_policy['handoffOtherRequest']})"
_request_phrase = rf"{_policy['targetBoundary']}{_handoff_command}"
_request = re.compile(rf"{_request_phrase}$")
_sentence_punctuation = _policy["sentencePunctuation"]
_sentence_end = rf"[{_sentence_punctuation}]"
_clause_punctuation = _policy["quoteClausePunctuation"]
_quote_boundary_mark = rf"[{_sentence_punctuation}{_clause_punctuation}]"
_statement_boundary_mark = rf"[.!。！{_clause_punctuation}]"
_clause_end = rf"[ \t]*(?:{_quote_boundary_mark}|[\r\n]|$)"
_past_quote_label = rf"{_policy['pastQuoteContext']}{_policy['pastQuoteNoun']}"
_attribution_end = rf"(?={_clause_end}|\s+{_policy['currentQuoteTime']}|{_policy['clauseSeparator']})"
_current_confirmation = rf"{_policy['currentQuoteTime']}{_policy['currentQuoteConfirmation']}(?=\s*(?:{_statement_boundary_mark}|$))"
_following_separator = rf"[\s{_clause_punctuation}]+"
_following_handoff = rf"(?:{_policy['currentQuoteTime']})?{_handoff_command}(?={_clause_end})"
_connective_end = rf"(?=[ \t]*(?:{_sentence_end}|[\r\n]|$)|{_following_separator}(?:{_following_handoff}|{_current_confirmation}))"
_past_connective = rf"{_past_quote_label}\s*{_policy['pastQuoteNominalConnective']}"
_after_past_connective = re.compile(
    rf"({_past_connective}){_following_separator}(?=([^{_sentence_punctuation}{_clause_punctuation}\r\n]+))"
)
_lookup_information = _policy["lookupInformationObject"]
_lookup_request_act = re.compile(
    rf"(?:(?:{_policy['lookupDirective']})\s*{_polite_ending}"
    rf"|{_lookup_information}(?:을|를)?\s*알려\s*{_polite_ending}"
    rf"|{_lookup_information}(?:이|가|은|는)?\s*{_policy['lookupInformationQuestion']}"
    rf"|{_policy['lookupShortRequest']})$"
)
_past_quote_attribution = (
    rf"{_past_quote_label}(?:\s*(?:{_policy['pastQuoteNominalStatement']}{_attribution_end}"
    rf"|{_policy['pastQuoteNominalConnective']}{_connective_end})|(?={_clause_end}))"
)
_past_quote_denial = rf"{_past_quote_label}{_policy['pastQuoteDenial']}(?=\s|{_quote_boundary_mark}|$)"
_past_quote_reference = rf"(?:{_past_quote_attribution}|{_past_quote_denial})"
_speech_boundary = rf"{_sentence_end}|{_policy['currentTurnBoundary']}"
_clauses = re.compile(rf"{_speech_boundary}|{_policy['clauseSeparator']}")
_delimited_quote = _policy["quotedSpeech"]
_quote_boundary = rf"{_sentence_end}|{_policy['unmarkedQuoteBoundary']}"
_sentence_content = rf"[^{_sentence_punctuation}]*"
_correction_separator = rf"(?:\s*{_statement_boundary_mark}+\s*|\s+)"
_reaffirmed_reference = rf"{_past_quote_reference}{_correction_separator}{_current_confirmation}"
_quote_correction = rf"{_quote_boundary_mark}+\s*{_reaffirmed_reference}"
_quoted_handoff = rf"(?<![^\s,，:：])(?:(?={_policy['currentQuoteTime']}){_sentence_content}{_request_phrase}|{_handoff_command})"
_corrected_quote = rf"{_sentence_content}?(?={_quoted_handoff}\s*{_quote_correction})"
_referenced_quote = rf"{_sentence_content}(?={_quote_boundary_mark}+\s*{_past_quote_reference})"
_unmarked_quote = rf"{_corrected_quote}|{_referenced_quote}|[\s\S]*?(?={_quote_boundary}|$)"
_introduced_quote = rf"{_policy['quoteIntro']}\s*(?:{_delimited_quote}|{_unmarked_quote})"
_quoted = re.compile(rf"{_introduced_quote}|{_delimited_quote}")
_request_before_past_context = re.compile(
    rf"({_request_phrase})\s*(?:{_quote_boundary_mark}+|[\r\n]+)\s*(?={_policy['pastQuoteContext']})"
)
_past_reference = re.compile(_past_quote_reference)
_reaffirmation = re.compile(_reaffirmed_reference)
_quote_tail = re.compile(_policy["quoteTail"])
_contact = re.compile(rf"{_target}.{{0,25}}{_policy['contactMention']}")
_withdrawal = re.compile(
    rf"{_policy['handoffAction']}(?:{_policy['withdrawal']}|{_policy['handoffCancellation']})"
    rf"|{_policy['targetBoundary']}{_target}{_policy['targetDecline']}"
)
_withdrawal_cue = re.compile(_policy["withdrawalCue"], re.IGNORECASE)
_booking_object = re.compile(rf"{_policy['bookingObject']}요?")
_booking_cancellation = re.compile(rf"{_policy['bookingObject']}\s*{_policy['bookingCancellation']}")
HANDOFF_CLARIFICATION = _policy["clarification"]


def _separate_lookup(match: re.Match[str]) -> str:
    following = match[2].strip()
    if _lookup_request_act.search(following) and lookup_intent(following):
        return f"{match[1]}. "
    return match[0]


def _scope_request(match: re.Match[str]) -> str:
    text, following = match.string, match.end()
    if _past_reference.match(text, following) and not _reaffirmation.match(text, following):
        return "[인용]. "
    return f"{match[1]}. "


def handoff_intent(question: str) -> Literal["request", "clarify", "none"]:
    if _short_request.fullmatch(question.strip()):
        return "request"

    intent: Literal["request", "clarify", "none"] = "none"
    speech = _after_past_connective.sub(_separate_lookup, question)
    current_speech = _request_before_past_context.sub(_scope_request, _quoted.sub("[인용] ", speech))
    clauses = [clause for part in _clauses.split(current_speech) if (clause := part.strip())]
    for clause, following in zip(clauses, clauses[1:] + [""]):
        if _quote_tail.match(following):
            continue
        if _withdrawal.search(clause):
            intent = "clarify"
        elif _request.search(clause):
            intent = "request"
        elif intent == "request" and (cue := _withdrawal_cue.match(clause)):
            remainder = clause[cue.end():]
            if not (_booking_object.fullmatch(remainder or following) or _booking_cancellation.match(remainder)):
                intent = "clarify"
    return "clarify" if intent == "none" and _contact.search(question) else intent
