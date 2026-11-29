import policy from "../../../../support/src/tourist_support/handoff_policy.json";
import type { Schemas } from "./mock-http";

export type PendingLookup = { surfaceId: string; reservationId?: string; expiresAt: number };

const lookupRequest = /(?:내|제|본인(?:의)?|나의)\s*(?:숙소\s*)?예약|예약(?:을|를)?\s*(?:내역|조회)|예약한\s*숙소/;
const lookupGuidance = /(?:조회|확인|보는)\s*(?:방법|절차|하는\s*법)|(?:어디서|어떻게).{0,12}(?:조회|확인|봐)|(?:어떻게|뭐라고).{0,12}(?:표시|나와|뜨)/;
const lookupData = /예약\s*(?:번호|정보)(?:를|가|는|이|은)?\s*(?:알려|뭐|무엇)|예약한\s*숙소.{0,6}(?:어디|뭐|무엇)/;
const reservationId = /(?<![A-Za-z0-9_])R-[0-9]{1,32}(?![A-Za-z0-9_])/i;
const reservationIds = new RegExp(reservationId.source, "gi");
const targetMention = /(?<![A-Za-z0-9_])R-[0-9]/i;
const targetDeclaration = new RegExp(`^${policy.lookupTargetPrefix}(${reservationId.source})${policy.lookupTargetSuffix}$`, "i");
const verifiedTarget = new RegExp(`(${policy.lookupTargetPrefix}${reservationId.source})${policy.lookupVerifiedTargetSuffix}$`, "i");
const changeAction = /(?:취소|변경|바꿔|옮겨).{0,10}(?:해|주세요|줘|싶)|날짜.{0,12}(?:뒤로|앞으로).{0,7}(?:변경|바꿔)/;
const lookupClauses = new RegExp(`[${policy.sentencePunctuation}${policy.quoteClausePunctuation}\\r\\n]+`);
const quoted = new RegExp(policy.quotedSpeech, "g");
const politeEnding = policy.politeRequestEnding;
const information = policy.lookupInformationObject;
const booking = policy.bookingObject;
const lookupRequestAct = new RegExp(
  `(?:${policy.lookupDirective}\\s*${politeEnding}`
    + `|${information}(?:을|를)?\\s*알려\\s*${politeEnding}`
    + `|${information}(?:이|가|은|는)?\\s*${policy.lookupInformationQuestion}`
    + `|${policy.lookupStatusCheck}\\s*(?:알려|확인해|봐)\\s*${politeEnding}`
    + `|${booking}\\s*${policy.lookupFieldQuestion}`
    + `|(?:${information}|${booking})(?:을|를|만|도)?\\s*${policy.lookupReadWish}`
    + `|${policy.lookupShortRequest})$`,
);
const confirmationEnding = new RegExp(`(?:${politeEnding}|하고\\s*싶(?:어요|습니다))$`);

export const lookupTargetClarification = policy.lookupTargetClarification;

function lookupSpeech(text: string): string {
  return text.replace(quoted, (match) => {
    const inner = match.slice(1, -1).trim();
    return reservationId.exec(inner)?.[0] === inner ? inner : " ";
  });
}

export function lookupTargetDeclaration(clause: string): string | undefined {
  return lookupSpeech(clause).trim().match(targetDeclaration)?.[1].toUpperCase();
}

type LookupDecision = { kind: "ready"; reservationId?: string } | { kind: "target_required" };

export function lookupIntent(text: string): LookupDecision | null {
  const clauses = lookupSpeech(text).split(lookupClauses).map((clause) => clause.trim()).filter(Boolean);
  for (let index = clauses.length - 1; index >= 0; index--) {
    const clause = clauses[index];
    const identifiers = new Set([...clause.matchAll(reservationIds)].map(([id]) => id.toUpperCase()));
    const declared = index > 0 ? lookupTargetDeclaration(clauses[index - 1]) : undefined;
    const hasTarget = identifiers.size > 0 || declared !== undefined || targetMention.test(clause);
    if (!hasTarget && lookupGuidance.test(clause)) continue;
    const confirmation = hasTarget && changeAction.test(clause) && confirmationEnding.test(clause);
    if (confirmation || ((hasTarget || lookupData.test(clause) || lookupRequest.test(clause)) && lookupRequestAct.test(clause))) {
      if (identifiers.size > 1 || (identifiers.size === 0 && targetMention.test(clause))) {
        return { kind: "target_required" };
      }
      const verified = index > 0 ? verifiedTarget.exec(clauses[index - 1]) : null;
      const id = [...identifiers][0] ?? declared ?? (verified ? lookupTargetDeclaration(verified[1]) : undefined);
      if (!id && targetMention.test(text)) return { kind: "target_required" };
      return { kind: "ready", reservationId: id };
    }
  }
  return null;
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
