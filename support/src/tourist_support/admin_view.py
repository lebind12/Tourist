from typing import Any

_PUBLIC_FIELDS = {
    "id", "conversationId", "messageId", "revision", "messageCount", "status", "role", "agent", "author",
    "createdAt", "updatedAt", "at", "reaction", "type", "source", "name", "durationMs", "kind",
    "rank", "number", "title", "score", "model", "region", "thinkingLevel", "temperature", "maxOutputTokens",
    "blocking", "dimensions", "k", "tool", "inputTokens", "outputTokens", "thoughtTokens", "calls",
    "finishReason", "passed", "found", "evidenceInSearch", "numbersMatch",
}
_CONTAINERS = {"items", "conversation", "messages", "message", "stages", "rankings", "summary", "handoff"}
_HANDOFF_REASONS = {"같은 질문 반복", "사용자 요청", "연속 근거 없음", "싫어요 2회"}
_HIDDEN = {
    "customer": "회원",
    "topic": "비공개 상담",
    "question": "비공개 상담 질문",
    "text": "비공개 메시지",
    "lastMessage": "비공개 메시지",
    "summary": "비공개 인계 내용",
}


def admin_view(value: Any, *, full: bool) -> Any:
    if full:
        return value
    if isinstance(value, list):
        return [admin_view(item, full=False) for item in value]
    if isinstance(value, dict):
        projected = {}
        for key, item in value.items():
            if key == "citations" and isinstance(item, list):
                projected[key] = [
                    {field: quote[field] for field in ("id", "article", "text")}
                    for quote in item
                    if isinstance(quote, dict) and all(isinstance(quote.get(field), str) for field in ("id", "article", "text"))
                ]
            elif key == "author" and value.get("role") == "MEMBER":
                projected[key] = "회원"
            elif key in _HIDDEN and (item is None or isinstance(item, str)):
                projected[key] = None if item is None else _HIDDEN[key]
            elif key in {"reason", "handoff"} and isinstance(item, str):
                projected[key] = item if item in _HANDOFF_REASONS else "비공개 인계 사유"
            elif key in _CONTAINERS and isinstance(item, (dict, list)):
                projected[key] = admin_view(item, full=False)
            elif key in _PUBLIC_FIELDS and not isinstance(item, (dict, list)):
                projected[key] = item
            elif key == "citationNumbers" and isinstance(item, list):
                projected[key] = [number for number in item if isinstance(number, str)]
        return projected
    return value
