from typing import Any

_OMIT = {"details", "reservationId", "reservationTitle", "reservationStatus"}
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
            if key in _OMIT:
                continue
            if key == "citations":
                projected[key] = item
            elif key == "author" and value.get("role") == "MEMBER":
                projected[key] = "회원"
            elif key in _HIDDEN and isinstance(item, str):
                projected[key] = _HIDDEN[key]
            else:
                projected[key] = admin_view(item, full=False)
        return projected
    return value
