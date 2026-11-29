import json
import re
from pathlib import Path
from typing import Literal

_policy = json.loads(Path(__file__).with_name("handoff_policy.json").read_text(encoding="utf-8"))
_target = _policy["target"]
_short_request = re.compile(rf"{_target}\s*{_policy['shortRequest']}")
_request_phrase = rf"{_policy['targetBoundary']}{_target}\s*(?:{'|'.join(_policy['requestEndings'])})"
_request = re.compile(rf"{_request_phrase}$")
_sentence_punctuation = _policy["sentencePunctuation"]
_sentence_end = rf"[{_sentence_punctuation}]"
_speech_boundary = rf"{_sentence_end}|{_policy['currentTurnBoundary']}"
_clauses = re.compile(rf"{_speech_boundary}|{_policy['clauseSeparator']}")
_delimited_quote = _policy["quotedSpeech"]
_quote_boundary = rf"{_sentence_end}|{_policy['unmarkedQuoteBoundary']}"
_sentence_content = rf"[^{_sentence_punctuation}]*"
_past_quote_label = rf"{_sentence_end}+\s*{_policy['pastQuoteLabel']}"
_past_quote_denial = rf"{_past_quote_label}{_policy['pastQuoteDenial']}"
_current_confirmation = rf"{_policy['currentQuoteTime']}{_policy['currentQuoteConfirmation']}"
_quote_correction = rf"{_past_quote_denial}{_policy['quoteCorrectionSeparator']}{_current_confirmation}"
_current_handoff = rf"(?<![^\s,，:：])(?={_policy['currentQuoteTime']}){_sentence_content}{_request_phrase}"
_corrected_quote = rf"{_sentence_content}?(?={_current_handoff}\s*{_quote_correction})"
_past_quote_attribution = rf"{_past_quote_label}{_policy['pastQuoteNominalPredicate']}"
_referenced_quote = rf"{_sentence_content}(?={_past_quote_attribution}|{_past_quote_denial})"
_unmarked_quote = rf"{_corrected_quote}|{_referenced_quote}|[\s\S]*?(?={_quote_boundary}|$)"
_introduced_quote = rf"{_policy['quoteIntro']}\s*(?:{_delimited_quote}|{_unmarked_quote})"
_quoted = re.compile(rf"{_introduced_quote}|{_delimited_quote}")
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


def handoff_intent(question: str) -> Literal["request", "clarify", "none"]:
    if _short_request.fullmatch(question.strip()):
        return "request"

    intent: Literal["request", "clarify", "none"] = "none"
    clauses = [clause for part in _clauses.split(_quoted.sub("[인용]", question)) if (clause := part.strip())]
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
