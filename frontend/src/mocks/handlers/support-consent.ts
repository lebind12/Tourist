import type { Schemas } from "./mock-http";

export type PendingLookup = { surfaceId: string; reservationId?: string; expiresAt: number };

const lookupRequest = /(?:내|제|본인(?:의)?|나의)\s*(?:숙소\s*)?예약|예약(?:을|를)?\s*(?:내역|조회)|예약한\s*숙소/;
const lookupGuidance = /(?:조회|확인|보는)\s*(?:방법|절차|하는\s*법)|(?:어디서|어떻게).{0,12}(?:조회|확인|봐)|(?:어떻게|뭐라고).{0,12}(?:표시|나와|뜨)/;
const lookupData = /예약\s*(?:번호|정보)(?:를|가|는|이|은)?\s*(?:알려|뭐|무엇)|예약한\s*숙소.{0,6}(?:어디|뭐|무엇)/;
const lookupAction = /조회|내역|보여|확정인지|확인|찾아|상태/;

export function requestsLookup(text: string) {
  if (/R-\d+/i.test(text)) return lookupAction.test(text) || /(?:취소|변경|바꿔|옮겨).{0,10}(?:해|주세요|줘|싶)/.test(text);
  return !lookupGuidance.test(text) && (lookupData.test(text) || (lookupRequest.test(text) && lookupAction.test(text)));
}

export function mockConsent(surfaceId: string): NonNullable<Schemas["SupportMessages"]["consent"]> {
  return [
    { version: "1.0", createSurface: {
      surfaceId, catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
    } },
    { version: "1.0", updateComponents: { surfaceId, components: [
      { id: "root", component: "Card", child: "layout" },
      { id: "layout", component: "Column", children: ["title", "fields", "scope", "approve", "decline"] },
      { id: "title", component: "Text", text: "본인 숙소 예약을 조회할까요?" },
      { id: "fields", component: "Text", text: "상담에서 읽는 정보는 예약번호, 종류, 상태, 숙소명입니다." },
      { id: "scope", component: "Text", text: "동의는 이번 요청의 조회 1회에만 적용됩니다." },
      { id: "approve", component: "Button", child: "yes", variant: "primary",
        action: { event: { name: "lookup.approve", context: {} } } },
      { id: "decline", component: "Button", child: "no", variant: "borderless",
        action: { event: { name: "lookup.decline", context: {} } } },
      { id: "yes", component: "Text", text: "동의하고 조회" },
      { id: "no", component: "Text", text: "조회하지 않기" },
    ] } },
  ];
}
