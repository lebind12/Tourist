from datetime import timedelta
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict

CATALOG = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
CONSENT_LIFETIME = timedelta(minutes=5)


class EmptyContext(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ConsentAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    surfaceId: UUID
    sourceComponentId: Literal["approve", "decline"]
    name: Literal["lookup.approve", "lookup.decline"]
    timestamp: AwareDatetime
    context: EmptyContext


class ConsentEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Literal["1.0"]
    action: ConsentAction


def consent_surface(surface: UUID) -> list[dict]:
    sid = str(surface)
    components = [
        {"id": "root", "component": "Card", "child": "layout"},
        {"id": "layout", "component": "Column", "children": ["title", "fields", "scope", "approve", "decline"]},
        {"id": "title", "component": "Text", "text": "본인 숙소 예약을 조회할까요?"},
        {"id": "fields", "component": "Text", "text": "상담에서 읽는 정보는 예약번호, 종류, 상태, 숙소명입니다."},
        {"id": "scope", "component": "Text", "text": "동의는 이번 요청의 조회 1회에만 적용됩니다."},
    ]
    for key, label, variant in (("approve", "동의하고 조회", "primary"), ("decline", "조회하지 않기", "borderless")):
        components.extend([
            {"id": key, "component": "Button", "child": key + "_label", "variant": variant,
             "action": {"event": {"name": f"lookup.{key}", "context": {}}}},
            {"id": key + "_label", "component": "Text", "text": label},
        ])
    return [
        {"version": "1.0", "createSurface": {"surfaceId": sid, "catalogId": CATALOG}},
        {"version": "1.0", "updateComponents": {"surfaceId": sid, "components": components}},
    ]
