import json
import re
from pathlib import Path
from typing import Literal

_policy = json.loads(Path(__file__).with_name("handoff_policy.json").read_text(encoding="utf-8"))
_target = _policy["target"]
_short_request = re.compile(rf"{_target}\s*{_policy['shortRequest']}")
_request = re.compile(rf"{_policy['targetBoundary']}{_target}\s*(?:{'|'.join(_policy['requestEndings'])})$")
_clauses = re.compile(_policy["clauseSeparator"])
_contact = re.compile(rf"{_target}.{{0,25}}{_policy['contactMention']}")
_withdrawal = re.compile(rf"{_policy['withdrawal']}|{_policy['targetBoundary']}{_target}{_policy['targetDecline']}")
HANDOFF_CLARIFICATION = _policy["clarification"]


def handoff_intent(question: str) -> Literal["request", "clarify", "none"]:
    withdrawn = _withdrawal.search(question)
    if not withdrawn:
        if _short_request.fullmatch(question.strip()):
            return "request"
        if any(_request.search(clause.strip()) for clause in _clauses.split(question)):
            return "request"
    return "clarify" if withdrawn or _contact.search(question) else "none"
