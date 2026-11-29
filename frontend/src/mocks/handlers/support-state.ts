import { cartState } from "./cart-state";
import type { Schemas } from "./mock-http";
import { sharedMockState } from "./shared-mock-state";
import {
  anonymizeLookupReferences, excludedReservationIds, exclusionClarification, exclusionDenied, exclusionResetReply,
  hasExclusionSignal, lookupIntent, lookupTargetClarification, mockConsent, referencesPreviousReservation,
  reservationExclusionReset, reservationNumberReply,
  type LookupDecision, type PendingLookup, type PendingLookupTarget,
} from "./support-consent";
import { handoffClarification, handoffIntent } from "./support-handoff";

type Conversation = Schemas["SupportConversation"];
type Message = Schemas["SupportMessage"];
type Member = Schemas["MemberProfile"];
type Reservation = Schemas["CartReservation"];
export type SupportRecord = {
  ownerId: string | null; conversation: Conversation; messages: Message[]; agentId?: string; pending?: PendingLookup;
  lookupTarget?: PendingLookupTarget;
  targetReplyId?: string;
};

export const rules = {
  lookup: { id: "reservation-lookup", article: "규정 1.3 예약 조회",
    text: "로그인한 이용자는 내 예약에서 본인의 예약 번호, 이용 일시, 예약 상태를 볼 수 있다." },
  refund: { id: "holiday-refund", article: "규정 4.2 명절 승차권 취소",
    text: "출발 2일 전 23:59까지는 수수료가 없다. 출발 1일 전부터 출발 전까지는 10%, 출발한 뒤에는 20%를 받는다." },
  change: { id: "holiday-change", article: "규정 4.5 명절 승차권 변경",
    text: "명절 승차권 날짜 변경은 불가하다. 다른 날짜를 이용하려면 취소 후 일반 예매로 다시 예약한다." },
} satisfies Record<string, Schemas["SupportCitation"]>;

const now = () => new Date().toISOString();

function newConversation(id: string, topic: string, customer: string, status: Conversation["status"] = "BOT"): Conversation {
  const timestamp = now();
  return { id, topic, customer, status, agent: null, createdAt: timestamp, updatedAt: timestamp,
    revision: 0, messageCount: 0, lastMessage: null };
}

function initial() {
  const samples = [
    { id: "1041", name: "지유", topic: "숙소 결제 확인", status: "RESOLVED" },
    { id: "1040", name: "윤서", topic: "숙소 체크인 시간", status: "BOT" },
    { id: "1039", name: "현우", topic: "고속버스 환불 시점", status: "ASSIGNED" },
    { id: "1038", name: "은재", topic: "예약 내역 찾기", status: "WAITING_AGENT" },
  ] as const;
  const records: Record<string, SupportRecord> = Object.fromEntries(samples.map(({ id, topic, name, status }) => {
    const conversation = newConversation(id, topic, name, status);
    if (status === "ASSIGNED") conversation.agent = "민지";
    const record: SupportRecord = { conversation, ownerId: null, messages: [] };
    append(record, "MEMBER", name, topic);
    return [id, record];
  }));
  return { nextId: 1042, records };
}

export const supportStore = sharedMockState("support", 2, initial);
export const resetSupportMock = supportStore.reset;

type State = ReturnType<typeof initial>;

export function supportRecord(state: Readonly<State>, id: string) {
  return Object.hasOwn(state.records, id) ? state.records[id] : undefined;
}

export function listSupportRecords(state: Readonly<State>) {
  return Object.values(state.records)
    .sort((a, b) => b.conversation.updatedAt.localeCompare(a.conversation.updatedAt)
      || Number(b.conversation.id) - Number(a.conversation.id));
}

export function createConversation(member: Member, topic: string) {
  return supportStore.update((state) => {
    const id = String(state.nextId++);
    const conversation = newConversation(id, topic, member.displayName);
    state.records[id] = { ownerId: member.id, conversation, messages: [] };
    return conversation;
  });
}

export function touchConversation(record: SupportRecord) {
  Object.assign(record.conversation, {
    updatedAt: now(), revision: record.conversation.revision + 1, messageCount: record.messages.length,
    lastMessage: record.messages.at(-1)?.text ?? null,
  });
}

export function append(
  record: SupportRecord, role: Message["role"], author: string, text: string,
  citations: Message["citations"] = [], reservationId?: string,
) {
  const message: Message = { id: crypto.randomUUID(), role, author, text, createdAt: now(), citations, reaction: null };
  if (reservationId) message.reservationId = reservationId;
  record.messages.push(message);
  touchConversation(record);
  return message;
}

export function memberMessages(record: SupportRecord): Schemas["SupportMessages"] {
  const pending = record.pending;
  const items = record.messages.map(memberMessage);
  return record.conversation.status === "BOT" && pending && pending.expiresAt > Date.now()
    ? { items, consent: mockConsent(pending.surfaceId) }
    : { items };
}

export function memberMessage(entry: Message) {
  return entry.reservation ? { ...entry, reservationId: undefined } : entry;
}

export function completeLookup(record: SupportRecord, member: Member, pending: PendingLookup, approved: boolean) {
  delete record.pending;
  if (record.lookupTarget && (record.lookupTarget.excluded.length || record.lookupTarget.unresolvedExclusion)) {
    record.lookupTarget.expiresAt = null;
  }
  else delete record.lookupTarget;
  const bot = "Tourist 챗봇";
  if (!approved) {
    append(record, "BOT", bot, "예약을 조회하지 않았어요. 다른 질문을 입력해 주세요.");
    return;
  }
  const reservations = Object.values(cartState(member.id).reservations);
  const booking = reservations.find((entry: Reservation) => entry.kind === "LODGING" &&
    (!pending.reservationId || pending.reservationId === entry.id));
  if (booking?.kind === "LODGING") {
    const summary = { id: booking.id, title: booking.title, kind: booking.kind, status: booking.status };
    const text = pending.confirmation
      ? "예약 상세 보기에서 예약 상세 화면을 열고 예약 상세 화면에서 취소 확인을 할 수 있어요."
      : "숙소 예약을 찾았어요.";
    append(record, "BOT", bot, text, [rules.lookup], booking.id).reservation = summary;
  } else {
    append(record, "BOT", bot, "본인 예약만 조회할 수 있어요. 표시할 숙소 예약을 찾지 못했어요.", [rules.lookup]);
  }
}

export function recordMemberMessage(record: SupportRecord, member: Member, text: string) {
  const thread = record.conversation;
  const isBot = thread.status === "BOT";
  const handoff = isBot ? handoffIntent(text) : "none";
  const number = isBot ? reservationNumberReply(text) : undefined;
  const reset = isBot ? reservationExclusionReset(text) : null;
  const remembered = record.lookupTarget;
  const exclusions = new Set(remembered?.excluded);
  let unresolvedExclusion = remembered?.unresolvedExclusion ?? false;
  const currentTime = Date.now();
  const waiting = remembered && remembered.expiresAt !== null && remembered.expiresAt > currentTime ? remembered : undefined;
  const pending = record.pending && record.pending.expiresAt > currentTime ? record.pending : undefined;
  const selected = pending?.reservationId ? pending : undefined;
  const privateTargetReply = "숙소 예약 조회 대상 지정";
  const thirdParty = /친구|가족|타인|다른\s*사람|남의|다른\s*계정/.test(text);
  const signal = hasExclusionSignal(text);
  const requested = isBot ? lookupIntent(text) : null;
  let lookup: LookupDecision | null = handoff !== "request" ? requested : null;
  if (reset) {
    if (reset.reservationId) {
      exclusions.delete(reset.reservationId);
    } else {
      exclusions.clear();
      unresolvedExclusion = false;
    }
  } else if (requested && signal) {
    const named = excludedReservationIds(text);
    for (const id of named) exclusions.add(id);
    const refersBack = referencesPreviousReservation(text);
    let referred: string | undefined;
    if (refersBack) {
      const lastBot = record.messages.filter((entry) => entry.role === "BOT").at(-1);
      referred = pending?.reservationId ?? lastBot?.reservation?.id;
      if (referred) exclusions.add(referred);
    }
    if (!referred && (refersBack || !named.length) && lookup && !thirdParty) unresolvedExclusion = true;
  }
  const excluded = [...exclusions];
  let blocked = false;
  if (number) {
    const current = selected ?? waiting;
    if (excluded.includes(number)) {
      blocked = true;
      lookup = { kind: "target_required", confirmation: current?.confirmation ?? false };
    } else if (selected?.reservationId === number) {
      return;
    } else if (current) {
      lookup = { kind: "ready", reservationId: number, confirmation: current.confirmation ?? false };
    } else if (record.targetReplyId) {
      return;
    }
  } else if (lookup?.kind === "ready" && !thirdParty) {
    blocked = lookup.reservationId !== undefined && excluded.includes(lookup.reservationId);
    if (blocked || (!lookup.reservationId && (excluded.length || unresolvedExclusion || waiting))) {
      lookup = { kind: "target_required", confirmation: lookup.confirmation };
    }
  }

  delete record.lookupTarget;
  delete record.pending;
  delete record.targetReplyId;
  const expiresAt = Date.now() + 5 * 60_000;
  const active = lookup?.kind === "target_required" && !thirdParty;
  if (active || excluded.length || unresolvedExclusion) {
    record.lookupTarget = { excluded, unresolvedExclusion, confirmation: lookup?.confirmation ?? false,
      expiresAt: active ? expiresAt : null };
  }
  if (!isBot || handoff === "request") {
    append(record, "MEMBER", member.displayName, text);
    if (handoff === "request") {
      thread.status = "WAITING_AGENT";
      thread.handoff = { reason: "사용자 요청", summary: text.trim().replace(/\s+/g, " ").slice(0, 160), at: now() };
    }
    return;
  }

  const memberText = number && lookup ? privateTargetReply : lookup ? "숙소 예약 조회 요청" : anonymizeLookupReferences(text);
  const entry = append(record, "MEMBER", member.displayName, memberText);
  if (number && lookup) record.targetReplyId = entry.id;
  const bot = "Tourist 챗봇";
  if (reset) {
    append(record, "BOT", bot, exclusionResetReply);
  } else if (lookup) {
    if (thirdParty) {
      append(record, "BOT", bot, "본인 예약만 조회할 수 있어요.");
      return;
    }
    if (lookup.kind === "target_required") {
      const prompt = blocked ? exclusionDenied
        : excluded.length || unresolvedExclusion || signal ? exclusionClarification : lookupTargetClarification;
      append(record, "BOT", bot, prompt);
      return;
    }
    record.pending = { surfaceId: crypto.randomUUID(), reservationId: lookup.reservationId,
      confirmation: lookup.confirmation, expiresAt };
    append(record, "BOT", bot, "본인 숙소 예약을 확인하려면 조회에 동의해 주세요.");
  } else if (number) {
    append(record, "BOT", bot, "숙소 예약을 조회하려면 조회 요청을 먼저 입력해 주세요.");
  } else if (handoff === "clarify") {
    append(record, "BOT", bot, handoffClarification);
  } else if (/(날짜|다른 날|좌석).*(변경|바꿀|바꾸|옮길)/.test(text)) {
    append(record, "BOT", bot, "명절 특별 예매 승차권은 날짜를 변경할 수 없어요. 취소 후 일반 예매로 다시 예약해 주세요.", [rules.change]);
  } else if (/명절 승차권|취소|환불|수수료/.test(text)) {
    append(record, "BOT", bot, "명절 특별 예매 승차권은 출발 2일 전까지 취소하면 수수료가 없어요. 출발 1일 전부터 출발 전까지는 10%, 출발한 뒤에는 20%가 수수료예요.", [rules.refund]);
  } else {
    append(record, "BOT", bot, "예약 조회, 취소·환불, 명절 승차권 변경을 안내해 드려요.");
  }
}
