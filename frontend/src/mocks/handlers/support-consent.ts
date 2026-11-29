import policy from "../../../../support/src/tourist_support/handoff_policy.json";
import type { Schemas } from "./mock-http";

export type PendingLookup = { surfaceId: string; reservationId?: string; confirmation?: boolean; expiresAt: number };
export type PendingLookupTarget = {
  excluded: string[]; unresolvedExclusion?: boolean; confirmation: boolean; expiresAt: number | null;
};

const lookupRequest = /(?:내|제|본인(?:의)?|나의)\s*(?:숙소\s*)?예약|예약(?:을|를)?\s*(?:내역|조회)|예약한\s*숙소/;
const lookupGuidance = /(?:조회|확인|보는)\s*(?:방법|절차|하는\s*법)|(?:어디서|어떻게).{0,12}(?:조회|확인|봐)|(?:어떻게|뭐라고).{0,12}(?:표시|나와|뜨)/;
const lookupData = /예약\s*(?:번호|정보)(?:를|가|는|이|은)?\s*(?:알려|뭐|무엇)|예약한\s*숙소.{0,6}(?:어디|뭐|무엇)/;
const reservationId = /(?<![A-Za-z0-9_])R-[0-9]{1,32}(?![A-Za-z0-9_])/i;
const reservationIds = new RegExp(reservationId.source, "gi");
const targetMention = /(?<![A-Za-z0-9_])R-[0-9]/i;
const targetMentions = new RegExp(targetMention.source, "gi");
const targetDeclaration = new RegExp(`^${policy.lookupTargetPrefix}(${reservationId.source})${policy.lookupTargetSuffix}$`, "i");
const exclusionSignal = new RegExp(policy.reservationExclusionSignal, "i");
const exclusionReset = new RegExp(`^${policy.reservationExclusionReset}$`);
const previousReservation = new RegExp(policy.reservationPreviousReference);
const exclusionReference = new RegExp(
  `${reservationId.source}${policy.reservationExclusionNumberSuffix}|${previousReservation.source}`, "gi",
);
const listJoiner = policy.reservationExclusionListJoiner;
const listLabel = policy.reservationExclusionListLabel;
const listMarker = policy.reservationExclusionListMarker;
const exclusionParticles = policy.reservationExclusionParticles;
const listConnectorPattern = `${exclusionParticles}\\s*${listJoiner}(?:\\s*${listJoiner})*\\s*`;
const listConnector = new RegExp(`^${listConnectorPattern}$`);
const exclusionListGap = new RegExp(`^(?:(?:도)?\\s+|${listConnectorPattern})${listLabel}$`);
const listItemPrefixPattern = `\\s*(${listMarker})?(?:${listJoiner}\\s*)*${policy.lookupTargetPrefix}`;
const listItemPrefix = new RegExp(`^${listItemPrefixPattern}$`);
const blankLine = /\n[^\S\n]*\n/;
const paragraphOpener = new RegExp(`${blankLine.source}\\s*(?:${listMarker})?${listJoiner}`);
const listItemContinuation = new RegExp(`^(?:${listConnectorPattern}|(?:도)?\\s*)$`);
const listItemEnd = new RegExp(`^${policy.lookupTargetSuffix}\\s*[.!。！]?\\s*$`);
const exclusionQuantity = new RegExp(`^${policy.reservationExclusionQuantity}`);
const exclusionObjectTail = `(?:${policy.reservationExclusionQuantity})?${exclusionParticles}${policy.reservationExclusionModifiers}`;
const exclusionCommand = exclusionObjectTail + policy.reservationExclusionInstruction;
const exclusionInstruction = new RegExp(
  `^${exclusionCommand}\\s*(?=${policy.reservationExclusionBoundary}|$)`,
);
const mixedExclusion = new RegExp(
  `^${exclusionObjectTail}${policy.reservationExclusionStem}`, "i",
);
const forwardReservations = new RegExp(policy.reservationListPointer + policy.reservationExclusionListHeader);
const exclusionListLead = new RegExp(
  `(?:${forwardReservations.source}${exclusionCommand}${policy.reservationExclusionListLead}`
  + `|${policy.reservationExplicitExclusionHeading})(?:${listMarker})?${listLabel}$`,
);
const inquiryBoundary = `${policy.sentencePunctuation}:：;；？\\r\\n`;
const inquiryText = `[^${inquiryBoundary}]`;
const inquiryRequestAction = policy.reservationInquiryRequestAction;
const inquiryRequestCue = new RegExp(
  `${policy.reservationInquiryIndirectQuestion}\\s*(?=${inquiryRequestAction})`
  + `|${inquiryRequestAction}|${policy.reservationInquiryDirectQuestion}`, "g",
);
const inquiryListLead = new RegExp(
  `(?:^|[${inquiryBoundary}])`
  + `(?=${inquiryText}*(?:${policy.reservationInquiryTopic}|비교${inquiryText}*${policy.reservationInquiryContextCue}))`
  + `(?=${inquiryText}*(?:${policy.reservationInquiryCue}|${policy.reservationInquiryContextCue}`
  + `|${inquiryRequestCue.source}|[가-힣]면요))`
  + `(${inquiryText}+)([${inquiryBoundary}]+${listItemPrefixPattern}${listLabel})$`,
);
const includedInquiryIds = `${listLabel}${reservationId.source}(?:\\s*${listJoiner}\\s*${listLabel}${reservationId.source})*`;
const inquiryTarget = new RegExp(
  `(?:(${policy.reservationListPointer})?${policy.reservationInquiryCount}|(${forwardReservations.source})|(${includedInquiryIds}))`
  + `(?:\\s*[(（]\\s*(${includedInquiryIds})(?:\\s*포함)?\\s*[)）])?${policy.reservationInquiryTargetTopic}`,
  "g",
);
const dependentInquiryTail = new RegExp(`^${policy.reservationInquiryDependentTail}`);
const inquiryCue = new RegExp(policy.reservationInquiryCue);
const inquiryContextCue = new RegExp(policy.reservationInquiryContextCue, "g");
const inquiryRequestTransition = new RegExp(policy.reservationInquiryRequestTransition);
const comparisonReference = new RegExp(`^${policy.reservationInquiryComparisonReference}`);
const inquirySubjectMarker = /^[은는이가]/;
const inquiryNumbers: Readonly<Record<string, number | undefined>> = policy.reservationInquiryNumbers;
const exclusionListEnd = new RegExp(
  `^${exclusionObjectTail}${policy.lookupTargetSuffix}\\s*(?=[${policy.sentencePunctuation}\\r\\n]|$)`,
);
const reservationReferences = new RegExp(policy.reservationReference, "g");
const reservationReference = new RegExp(policy.reservationReference);
const wholeReservationReference = new RegExp(`^${policy.reservationReference}$`);
const handoffExclusion = new RegExp(
  `(?:${policy.reservationHandoffExclusion}|${policy.pastQuoteContext}${policy.pastQuoteNoun}${policy.pastQuoteDenial})`, "gi",
);
const targetSelection = new RegExp(`^${policy.lookupTargetSelection}`);
const targetFragmentEnd = new RegExp(`^${policy.lookupTargetFragmentEnd}`);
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
export const lookupTargetClarification = policy.lookupTargetClarification;
export const exclusionClarification = policy.reservationExclusionClarification;
export const exclusionDenied = policy.reservationExclusionDenied;
export const exclusionResetReply = policy.reservationExclusionResetReply;

function hasExclusionSignal(text: string): boolean {
  const speech = reservationReference.test(text) ? text : text.replace(handoffExclusion, " ");
  return exclusionSignal.test(speech);
}

function normalizeLookupReferences(text: string): string {
  return text.replace(reservationReferences, (_match, label: string | undefined, digits: string) => `${label ?? ""}R-${digits}`);
}

export function anonymizeLookupReferences(text: string): string {
  return text.replace(reservationReferences, "[예약번호]");
}

function mentionedReservationIds(text: string): string[] {
  return [...new Set([...text.matchAll(reservationReferences)].map((match) => `R-${match[2]}`))];
}

export function reservationExclusionReset(text: string): { reservationId?: string } | null {
  const match = exclusionReset.exec(normalizeLookupReferences(text.trim()));
  return match ? { reservationId: match[1] } : null;
}

export function reservationNumberReply(text: string): string | undefined {
  const content = text.trim().replace(/[.。！!]+$/, "").trim();
  const number = wholeQuote.test(content) ? content.slice(1, -1).trim() : content;
  const match = wholeReservationReference.exec(number);
  return match ? `R-${match[2]}` : undefined;
}

function lookupSpeech(text: string, quotedText = " "): string {
  return text.replace(quoted, (match) => {
    return targetDeclaration.exec(match.slice(1, -1).trim())?.[1] ?? quotedText;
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
        if (targetFragmentEnd.test(suffix) || exclusionSignal.test(suffix)) {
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
  const clauses = lookupScopes(normalizeLookupReferences(text));
  for (const [index, clause] of clauses.entries()) {
    if (targetDeclaration.test(clause)) continue;
    if (lookupRequestIntent(clauses.slice(0, index + 1).join(". "))) return true;
    if (!hasExclusionSignal(clause) || !mentionedReservationIds(clause).length) break;
  }
  return false;
}

type ReservationExclusion = { namedIds: string[]; referencesPrevious: boolean };

export type LookupDecision =
  | { kind: "ready"; reservationId?: string; confirmation: boolean }
  | { kind: "target_required"; confirmation: boolean; exclusion?: ReservationExclusion };

type ReservationListRange = { start: number; end: number };

function sameLineListGroups(speech: string): ReservationListRange[] {
  const groups: ReservationListRange[] = [];
  for (const match of speech.matchAll(exclusionReference)) {
    const start = match.index;
    const end = start + match[0].length;
    const previous = groups.at(-1);
    const gap = previous ? speech.slice(previous.end, start) : "";
    if (previous && !gap.includes("\n") && exclusionListGap.test(gap)) {
      previous.end = end;
    } else {
      groups.push({ start, end });
    }
  }
  return groups;
}

type ListOwner = "implicit" | "exclusion" | "inquiry";
type ReservationList = ReservationListRange & { owner: ListOwner; remaining: number | null };

function inquiryTargetCount(speech: string, start: number): number | null {
  let skippingContext = false;
  let end = start;
  let header = inquiryListLead.exec(speech.slice(0, end));
  while (header) {
    const [, clause, boundary] = header;
    if (paragraphOpener.test(boundary) || (skippingContext && blankLine.test(boundary))) break;
    const { selected, contextual } = currentInquiryScope(clause, /^[?？]/.test(boundary));
    if (selected.length) {
      const counts = selected.map((phrase) => remainingInquiryTargets(clause, phrase));
      return counts.includes(null) ? null : counts.reduce<number>((total, count) => total + (count ?? 0), 0);
    }
    if (!contextual) return reservationId.test(clause) ? 0 : null;
    end = header.index + header[0].length - clause.length - boundary.length;
    header = inquiryListLead.exec(speech.slice(0, end));
    skippingContext = true;
  }
  return 0;
}

function currentInquiryScope(clause: string, question: boolean): { selected: RegExpExecArray[]; contextual: boolean } {
  const scopes: RegExpExecArray[][] = [];
  for (const phrase of clause.matchAll(inquiryTarget)) {
    const previous = scopes.at(-1);
    const priorPhrase = previous?.at(-1);
    if (previous && priorPhrase) {
      const gap = clause.slice(priorPhrase.index + priorPhrase[0].length, phrase.index).trim();
      const adjunct = gap.slice(1).trim();
      const reference = comparisonReference.test(clause.slice(phrase.index + phrase[0].length));
      const compared = /^[을를]/.test(gap) && reference
        && (!adjunct || dependentInquiryTail.exec(adjunct)?.[0] === adjunct);
      if (listConnector.test(gap) || compared) {
        previous.push(phrase);
        continue;
      }
    }
    scopes.push([phrase]);
  }

  let selected: RegExpExecArray[] = [];
  let contextual = !scopes.length && clause.search(inquiryContextCue) !== -1;
  let governingSubject = false;
  for (const [index, scope] of scopes.entries()) {
    const last = scope[scope.length - 1];
    const finalScope = index + 1 === scopes.length;
    const tail = clause.slice(last.index + last[0].length, scopes[index + 1]?.[0].index)
      + (finalScope && question ? "?" : "");
    const condition = dependentInquiryTail.exec(tail);
    const predicate = condition ? tail.slice(condition[0].length) : tail;
    const contexts = [...predicate.matchAll(inquiryContextCue)];
    const [context] = contexts;
    const request = [...predicate.matchAll(inquiryRequestCue)].find((candidate) => !contexts.some((background) =>
      background.index < candidate.index
      && candidate.index + candidate[0].length <= background.index + background[0].length));
    if (context && (!request || (
      context.index < request.index
      && !inquiryRequestTransition.test(predicate.slice(context.index + context[0].length, request.index))
    ))) {
      contextual = true;
      continue;
    }
    if (condition && (!finalScope || governingSubject
        || !(inquirySubjectMarker.test(tail) || (/^[을를]/.test(tail) && request))
        || !inquiryCue.test(predicate))) {
      contextual = true;
      continue;
    }
    selected = scope;
    const particle = tail.trim();
    governingSubject = particle.length === 1 && inquirySubjectMarker.test(particle);
  }
  return { selected, contextual };
}

function remainingInquiryTargets(clause: string, target: RegExpExecArray): number | null {
  const [, pointer, before, after, uncounted, inlineIds, annotation] = target;
  const included = new Set(mentionedReservationIds(annotation ?? ""));
  if (inlineIds) return 0;
  const numeral = before ?? after;
  if (!numeral) {
    if (included.size) return 0;
    const preceding = [...clause.slice(0, target.index).matchAll(reservationIds)].at(-1);
    return preceding && listConnector.test(clause.slice(preceding.index + preceding[0].length, target.index)) ? 1 : null;
  }
  if (!pointer && !uncounted) {
    const preceding = sameLineListGroups(clause.slice(0, target.index)).at(-1);
    if (preceding) {
      const gap = clause.slice(preceding.end, target.index);
      if (!gap.trim() || listConnector.test(gap)) {
        for (const id of mentionedReservationIds(clause.slice(preceding.start, preceding.end))) included.add(id);
      }
    }
  }
  return Math.max(0, (inquiryNumbers[numeral] ?? Number(numeral)) - included.size);
}

function exclusionLists(speech: string, predicate: RegExp, paragraphOperands: ReadonlySet<number> = new Set()): ReservationList[] {
  const lists: ReservationList[] = [];
  let nextItemStart: number | undefined;
  let previousTail = "";
  let previousMarker = false;
  for (const { start, end } of sameLineListGroups(speech)) {
    const lineStart = speech.lastIndexOf("\n", start - 1) + 1;
    const newline = speech.indexOf("\n", end);
    const lineEnd = newline === -1 ? speech.length : newline;
    const prefix = listItemPrefix.exec(speech.slice(lineStart, start));
    const header = exclusionListLead.test(speech.slice(0, start));
    const tail = speech.slice(end, lineEnd);
    const plainEnd = listItemContinuation.test(tail);
    const complete = listItemEnd.test(tail);
    const instruction = predicate.test(speech.slice(end));
    const eligible = plainEnd || complete || instruction;
    const paragraphOperand = paragraphOperands.has(start);
    const inquiryCount = !paragraphOperand && !header && !instruction && eligible ? inquiryTargetCount(speech, start) : 0;
    const previous = lists.at(-1);
    const gap = nextItemStart === undefined ? "" : speech.slice(nextItemStart, lineStart);
    const between = gap.trim();
    const connector = Boolean(between) && listConnector.test(between);
    let adjacent = Boolean(prefix) && !paragraphOperand && !header && inquiryCount === 0 && eligible
      && nextItemStart !== undefined && nextItemStart <= lineStart && (!between || connector);
    if (adjacent && previous?.owner === "inquiry" && nextItemStart !== undefined) {
      const boundary = speech.slice(nextItemStart - 1, start);
      const linkedInquiryItems = listConnector.test(previousTail) || connector
        || (previousMarker && Boolean(prefix?.[1]) && !blankLine.test(boundary));
      const hasRoom = previous.remaining === null ? linkedInquiryItems : previous.remaining > 0;
      const markedContinuation = Boolean(previous.remaining && previousMarker && prefix?.[1] && !between);
      adjacent = !instruction && hasRoom && (markedContinuation || !paragraphOpener.test(boundary));
    }
    const owner = header ? "exclusion" : inquiryCount === 0 ? "implicit" : "inquiry";
    const current: ReservationList = adjacent && previous ? previous : { start, end, owner, remaining: inquiryCount };
    if (current === previous) current.end = end;
    else lists.push(current);
    if (current.remaining) {
      const itemCount = [...speech.slice(start, end).matchAll(exclusionReference)].length;
      current.remaining = Math.max(0, current.remaining - itemCount);
    }
    const continuation = (prefix || header || current.owner === "inquiry")
      && (plainEnd || (complete && (current.owner !== "implicit" || prefix?.[1])));
    nextItemStart = continuation ? lineEnd + 1 : undefined;
    previousTail = tail;
    previousMarker = Boolean(prefix?.[1]);
  }
  return lists.filter(({ owner }) => owner !== "inquiry");
}

function paragraphExclusionOperands(speech: string): ReadonlySet<number> {
  const refs = [...speech.matchAll(exclusionReference)];
  let refIndex = 0;
  const candidates = [...speech.matchAll(new RegExp(blankLine.source, "g"))];
  const breaks = candidates.filter((boundary, index) => {
    while (refs[refIndex] && refs[refIndex].index + refs[refIndex][0].length <= boundary.index) refIndex++;
    const previous = refs[refIndex - 1];
    if (!previous || !listConnector.test(speech.slice(previous.index + previous[0].length, boundary.index))) return true;
    const right = speech.slice(boundary.index + boundary[0].length, candidates[index + 1]?.index);
    return paragraphExclusionStarts(right, true).length > 0;
  });
  const starts = new Set<number>();
  for (const [index, boundary] of breaks.entries()) {
    const paragraphStart = boundary.index + boundary[0].length;
    const paragraph = speech.slice(paragraphStart, breaks[index + 1]?.index);
    for (const start of paragraphExclusionStarts(paragraph)) starts.add(paragraphStart + start);
  }
  return starts;
}

function paragraphExclusionStarts(paragraph: string, countedOnly = false): number[] {
  const starts: number[] = [];
  for (const { start, end } of exclusionLists(paragraph, exclusionInstruction)) {
    const tail = paragraph.slice(end);
    if (!listItemPrefix.test(paragraph.slice(0, start)) || !exclusionInstruction.test(tail)) continue;
    const quantity = exclusionQuantity.exec(tail);
    if (countedOnly && !quantity) continue;
    const operands = paragraph.slice(start, end);
    const refs = [...operands.matchAll(exclusionReference)];
    const complete = quantity
      ? (inquiryNumbers[quantity[1]] ?? Number(quantity[1])) === refs.length
      : refs.slice(1).every((next, offset) => {
        const previous = refs[offset];
        const gap = operands.slice(previous.index + previous[0].length, next.index);
        const boundary = blankLine.exec(gap);
        const outgoing = boundary ? gap.slice(0, boundary.index) : gap.split("\n", 1)[0];
        return listConnector.test(tail.trimStart().startsWith("만") ? outgoing : gap);
      });
    if (complete) starts.push(start);
  }
  return starts;
}

export function lookupIntent(text: string): LookupDecision | null {
  const normalized = normalizeLookupReferences(text);
  const signal = hasExclusionSignal(normalized);
  const intent = lookupRequestIntent(normalized, !signal);
  if (!signal) return intent;
  const speech = lookupSpeech(normalized, "\0").replace(/\r\n?/g, "\n");
  const predicate = intent ? mixedExclusion : exclusionInstruction;
  const objects = exclusionLists(speech, predicate, intent ? undefined : paragraphExclusionOperands(speech)).filter(({ end, owner }) => {
    const tail = speech.slice(end);
    return predicate.test(tail)
      || (!intent && exclusionListEnd.test(tail) && owner === "exclusion");
  }).map(({ start, end }) => speech.slice(start, end));
  if (!intent && !objects.length) return null;
  const namedIds = mentionedReservationIds(intent ? normalized : objects.join(" "));
  const referencesPrevious = objects.some((object) => previousReservation.test(object));
  return {
    kind: "target_required", confirmation: intent?.confirmation ?? false, exclusion: { namedIds, referencesPrevious },
  };
}

function lookupRequestIntent(text: string, allowConfirmation = true): LookupDecision | null {
  const clauses = lookupScopes(text);
  for (let index = clauses.length - 1; index >= 0; index--) {
    const clause = clauses[index];
    const mentions = [...clause.matchAll(reservationIds)];
    const declared = index > 0 ? lookupTargetDeclaration(clauses[index - 1]) : undefined;
    const hasTarget = mentions.length > 0 || declared !== undefined || targetMention.test(clause);
    if (!hasTarget && lookupGuidance.test(clause)) continue;
    const confirmation = allowConfirmation && hasTarget && changeAction.test(clause) && confirmationEnding.test(clause);
    if (confirmation || ((hasTarget || lookupData.test(clause) || lookupRequest.test(clause)) && lookupRequestAct.test(clause))) {
      const selected = mentions.filter((mention) => targetSelection.test(clause.slice((mention.index ?? 0) + mention[0].length)));
      const included = [...new Set((selected.length ? selected : mentions).map(([id]) => id.toUpperCase()))];
      if (included.length > 1 || [...clause.matchAll(targetMentions)].length !== mentions.length) {
        return { kind: "target_required", confirmation };
      }
      const verified = index > 0 ? verifiedTarget.exec(clauses[index - 1]) : null;
      const id = included[0] ?? declared ?? (verified ? lookupTargetDeclaration(verified[1]) : undefined);
      if (!id && targetMention.test(text)) {
        return { kind: "target_required", confirmation };
      }
      return { kind: "ready", reservationId: id, confirmation };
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
