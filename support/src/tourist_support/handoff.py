import json
import re
from pathlib import Path
from typing import Literal

_policy = json.loads(Path(__file__).with_name("handoff_policy.json").read_text(encoding="utf-8"))
_target = _policy["target"]
_short_request = re.compile(rf"{_target}\s*{_policy['shortRequest']}")
_request = re.compile(rf"{_policy['targetBoundary']}{_target}\s*(?:{'|'.join(_policy['requestEndings'])})$")
_clauses = re.compile(_policy["clauseSeparator"])
_quoted = re.compile(_policy["quotedSpeech"])
_quote_intro = re.compile(_policy["quoteIntro"])
_quote_tail = re.compile(_policy["quoteTail"])
_contact = re.compile(rf"{_target}.{{0,25}}{_policy['contactMention']}")
_withdrawal = re.compile(rf"{_policy['withdrawal']}|{_policy['targetBoundary']}{_target}{_policy['targetDecline']}")
_withdrawal_cue = re.compile(_policy["withdrawalCue"], re.IGNORECASE)
HANDOFF_CLARIFICATION = _policy["clarification"]


def handoff_intent(question: str) -> Literal["request", "clarify", "none"]:
    if _short_request.fullmatch(question.strip()):
        return "request"

    requested = withdrawn = False
    clauses = [clause.strip() for clause in _clauses.split(_quoted.sub("[인용]", question))]
    for clause, following in zip(clauses, clauses[1:] + [""]):
        if _quote_intro.search(clause) or _quote_tail.match(following):
            continue
        if _withdrawal.search(clause) or (requested and _withdrawal_cue.match(clause)):
            requested, withdrawn = False, True
        elif _request.search(clause):
            requested = True
    if requested:
        return "request"
    return "clarify" if withdrawn or _contact.search(question) else "none"
