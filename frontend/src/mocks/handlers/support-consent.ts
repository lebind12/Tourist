import policy from "../../../../support/src/tourist_support/handoff_policy.json";
import type { Schemas } from "./mock-http";

export type PendingLookup = { surfaceId: string; reservationId?: string; confirmation?: boolean; expiresAt: number };
export type PendingLookupTarget = { excluded: string[]; confirmation: boolean; expiresAt: number };

const lookupRequest = /(?:내|제|본인(?:의)?|나의)\s*(?:숙소\s*)?예약|예약(?:을|를)?\s*(?:내역|조회)|예약한\s*숙소/;
const lookupGuidance = /(?:조회|확인|보는)\s*(?:방법|절차|하는\s*법)|(?:어디서|어떻게).{0,12}(?:조회|확인|봐)|(?:어떻게|뭐라고).{0,12}(?:표시|나와|뜨)/;
const lookupData = /예약\s*(?:번호|정보)(?:를|가|는|이|은)?\s*(?:알려|뭐|무엇)|예약한\s*숙소.{0,6}(?:어디|뭐|무엇)/;
const reservationId = /(?<![A-Za-z0-9_])R-[0-9]{1,32}(?![A-Za-z0-9_])/i;
const reservationIds = new RegExp(reservationId.source, "gi");
const targetMention = /(?<![A-Za-z0-9_])R-[0-9]/i;
const targetMentions = new RegExp(targetMention.source, "gi");
const targetDeclaration = new RegExp(`^${policy.lookupTargetPrefix}(${reservationId.source})${policy.lookupTargetSuffix}$`, "i");
const exclusion = policy.lookupTargetExclusionScope + policy.lookupTargetExclusion;
const targetExclusion = new RegExp(`^${exclusion}`);
const targetSelection = new RegExp(`^${policy.lookupTargetSelection}`);
const targetListJoin = new RegExp(`^${policy.lookupTargetListJoin}$`);
const targetFragmentEnd = new RegExp(`^${policy.lookupTargetFragmentEnd}`);
const excludedFragmentEnd = new RegExp(`^${exclusion}\\s*$`);
const verifiedTarget = new RegExp(`(${policy.lookupTargetPrefix}${reservationId.source})${policy.lookupVerifiedTargetSuffix}$`, "i");
const changeAction = /(?:취소|변경|바꿔|옮겨).{0,10}(?:해|주세요|줘|싶)|날짜.{0,12}(?:뒤로|앞으로).{0,7}(?:변경|바꿔)/;
const lookupClauses = new RegExp(`([${policy.sentencePunctuation}${policy.quoteClausePunctuation}\\r\\n]+)`);
const quoted = new RegExp(policy.quotedSpeech, "g");
const wholeQuote = new RegExp(`^(?:${policy.quotedSpeech})$`);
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
const standaloneExclusion = new RegExp(
  `^${policy.lookupTargetPrefix}${reservationId.source}(?:${policy.lookupTargetListJoin}${reservationId.source})*`
    + `${policy.lookupTargetExclusionScope}(?:${policy.lookupTargetExclusion}`
    + `|${policy.lookupTargetExclusionCommand}${politeEnding})$`,
  "i",
);

export const lookupTargetClarification = policy.lookupTargetClarification;

export function reservationNumberReply(text: string): string | undefined {
  const content = text.trim().replace(/[.。！!]+$/, "").trim();
  const number = wholeQuote.test(content) ? content.slice(1, -1).trim() : content;
  return reservationId.exec(number)?.[0] === number ? number.toUpperCase() : undefined;
}

function lookupSpeech(text: string): string {
  return text.replace(quoted, (match) => {
    return targetDeclaration.exec(match.slice(1, -1).trim())?.[1] ?? " ";
  });
}

function lookupTargetDeclaration(clause: string): string | undefined {
  return lookupSpeech(clause).trim().match(targetDeclaration)?.[1].toUpperCase();
}

function lookupScopes(text: string): string[] {
  const parts = lookupSpeech(text).split(lookupClauses);
  const clauses: string[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    const part = parts[index].trim();
    if (!part) continue;
    const previous = clauses.at(-1);
    if (previous && /^[,，、]+$/.test(parts[index - 1])) {
      const last = [...previous.matchAll(reservationIds)].at(-1);
      if (last) {
        const suffix = previous.slice(last.index + last[0].length);
        if (targetFragmentEnd.test(suffix) || excludedFragmentEnd.test(suffix)) {
          clauses[clauses.length - 1] += ", " + part;
          continue;
        }
      }
    }
    clauses.push(part);
  }
  return clauses;
}

export function startsWithLookupRequest(text: string): boolean {
  const clauses = lookupScopes(text);
  const index = clauses.findIndex((clause) => !targetDeclaration.test(clause) && !standaloneExclusion.test(clause));
  return index >= 0 && lookupIntent(clauses.slice(0, index + 1).join(". ")) !== null;
}

function lookupTargets(clause: string, mentions: RegExpMatchArray[]) {
  const included = new Set<string>();
  const selected = new Set<string>();
  const excluded = new Set<string>();
  let inExcludedList = false;
  for (let index = mentions.length - 1; index >= 0; index--) {
    const mention = mentions[index];
    const following = clause.slice((mention.index ?? 0) + mention[0].length, mentions[index + 1]?.index);
    const id = mention[0].toUpperCase();
    if (targetExclusion.test(following.replace(/^[ ,，、]+/, "")) || (inExcludedList && targetListJoin.test(following))) {
      excluded.add(id);
      inExcludedList = true;
    } else {
      inExcludedList = false;
      included.add(id);
      if (targetSelection.test(following)) selected.add(id);
    }
  }
  return { candidates: selected.size ? selected : included, excluded };
}

export type LookupDecision =
  | { kind: "ready"; reservationId?: string; confirmation: boolean; excluded: string[] }
  | { kind: "target_required"; excluded: string[]; confirmation: boolean };

export function lookupIntent(text: string): LookupDecision | null {
  const clauses = lookupScopes(text);
  for (let index = clauses.length - 1; index >= 0; index--) {
    const clause = clauses[index];
    const mentions = [...clause.matchAll(reservationIds)];
    const declared = index > 0 ? lookupTargetDeclaration(clauses[index - 1]) : undefined;
    const hasTarget = mentions.length > 0 || declared !== undefined || targetMention.test(clause);
    if (!hasTarget && lookupGuidance.test(clause)) continue;
    const confirmation = hasTarget && changeAction.test(clause) && confirmationEnding.test(clause);
    if (confirmation || ((hasTarget || lookupData.test(clause) || lookupRequest.test(clause)) && lookupRequestAct.test(clause))) {
      const { candidates, excluded } = lookupTargets(clause, mentions);
      for (let prior = index - (declared ? 2 : 1); prior >= 0; prior--) {
        if (!standaloneExclusion.test(clauses[prior])) break;
        for (const [id] of clauses[prior].matchAll(reservationIds)) excluded.add(id.toUpperCase());
      }
      const included = [...candidates].filter((id) => !excluded.has(id));
      if (included.length > 1 || [...clause.matchAll(targetMentions)].length !== mentions.length) {
        return { kind: "target_required", excluded: [...excluded], confirmation };
      }
      const verified = index > 0 ? verifiedTarget.exec(clauses[index - 1]) : null;
      const id = included[0] ?? declared ?? (verified ? lookupTargetDeclaration(verified[1]) : undefined);
      if (id ? excluded.has(id) : targetMention.test(text)) {
        return { kind: "target_required", excluded: [...excluded], confirmation };
      }
      return { kind: "ready", reservationId: id, confirmation, excluded: [...excluded] };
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
