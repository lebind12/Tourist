import { setupServer } from "msw/node";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { components } from "../src/api/schema";
import * as cart from "../src/mocks/handlers/cart-state";
import { adminHandlers, resetAdminMock } from "../src/mocks/handlers/admin";
import { holidayHandlers, resetHolidayMock } from "../src/mocks/handlers/holiday";
import { memberAuthHandlers, resetMemberAuthMock } from "../src/mocks/handlers/member-auth";
import { supportHandlers, resetSupportMock } from "../src/mocks/handlers/support";
import { supportStore } from "../src/mocks/handlers/support-state";
import { transportHandlers } from "../src/mocks/handlers/transport";
import { call, expectContractCoverage, trial } from "./t02-contract";
import handoffCases from "./fixtures/support-handoff-cases.json";
import lookupTargets from "./fixtures/support-lookup-target-cases.json";
import exclusionReview from "./fixtures/support-exclusion-review-cases.json";

import exclusionDialogues from "./fixtures/support-exclusion-dialogues.json";
import exclusionLayouts from "./fixtures/support-exclusion-layouts.json";

type S = components["schemas"];
const server = setupServer(...memberAuthHandlers, ...holidayHandlers, ...supportHandlers, ...adminHandlers, ...transportHandlers);
const holiday = "/holiday/events";
const event = holiday + "/{eventId}";
const current = holiday + "/seollal";
const queue = event + "/queue-tickets";
const ticket = queue + "/{ticketId}";
const admission = ticket + "/admission";
const trips = event + "/trips";
const trip = trips + "/{tripId}";
const support = "/support/conversations";
const thread = support + "/{conversationId}";
const admin = "/admin";
const inbox = admin + "/support/conversations";
const inboxThread = inbox + "/{conversationId}";
const runs = admin + "/traffic/runs";
const active = runs + "/current";
const epoch = Date.parse("2027-01-26T12:00:00+09:00");
const advance = (milliseconds: number) => vi.setSystemTime(Date.now() + milliseconds);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
beforeEach(async () => {
  vi.setSystemTime(epoch);
  await resetMemberAuthMock();
  await resetAdminMock();
  await resetHolidayMock();
  await resetSupportMock();
});
afterAll(async () => {
  vi.useRealTimers();
  server.close();
  await expectContractCoverage(["holiday", "support", "admin"], [
    "admin /admin/events/{eventId} delete 204", // Owner credentials and event deletion are backend-only.
    // The support server contract test exercises ticket issuance and authorization.
    ...[201, 401, 404, 503].map((status) => `support ${thread}/socket-ticket post ${status}`),
  ]);
});

async function adminLogin() {
  const auth = await call<S["AdminSession"]>("admin", admin + "/auth/login", "post", 200, {
    body: { username: "admin-demo", password: "tourist-demo" },
  });
  expect(auth.role).toBe("DEMO");
  expect(auth.expiresIn).toBe(900);
  return auth.accessToken;
}
async function join() {
  return call<S["HolidayQueueTicket"]>("holiday", queue, "post", 201, { url: current + "/queue-tickets" });
}
function ticketUrl(id: string) { return current + "/queue-tickets/" + id; }
async function getAdmission(id: string) {
  return call<S["HolidayAdmission"]>("holiday", admission, "post", 200, { url: ticketUrl(id) + "/admission" });
}
function entryHeaders(token: string, window = "window-1") {
  return { "X-Holiday-Admission": token, "X-Holiday-Window": window };
}

it("opens a FIFO queue before login, controls polling, and issues one ten-minute admission", async () => {
  const events = await call<S["HolidayEvents"]>("holiday", holiday);
  expect(events.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: "seollal", status: "OPEN" })]));
  await call("holiday", event, "get", 200, { url: current });
  await call("holiday", event, "get", 404, { url: holiday + "/missing", code: "EVENT_NOT_FOUND" });
  await call("holiday", queue, "post", 404, { url: holiday + "/missing/queue-tickets", code: "EVENT_NOT_FOUND" });
  await call("holiday", queue, "post", 409, { url: holiday + "/seollal-preview/queue-tickets", code: "EVENT_NOT_OPEN" });
  const first = await join();
  const second = await join();
  expect(second.sequence).toBe(first.sequence + 1);
  const getTicket = (id: string) => call<S["HolidayQueuePosition"]>("holiday", ticket, "get", 200, { url: ticketUrl(id) });
  expect((await getTicket(first.id))).toMatchObject({ status: "WAITING", position: 1, behind: 1, pollAfterMs: 2000 });
  await call("holiday", admission, "post", 409, { url: ticketUrl(second.id) + "/admission", code: "NOT_YOUR_TURN" });
  advance(2000);
  expect(await getTicket(first.id)).toMatchObject({ status: "ADMITTABLE", position: 0 });
  expect(await getTicket(second.id)).toMatchObject({ status: "WAITING", position: 1 });
  const issued = await getAdmission(first.id);
  expect(Date.parse(issued.expiresAt) - Date.now()).toBe(600_000);
  expect(await getAdmission(first.id)).toEqual(issued);
  advance(13_000);
  await call("holiday", ticket, "get", 410, { url: ticketUrl(second.id), code: "QUEUE_TICKET_EXPIRED" });
  await call("holiday", admission, "post", 410, { url: ticketUrl(second.id) + "/admission", code: "QUEUE_TICKET_EXPIRED" });
  await call("holiday", ticket, "get", 404, { url: ticketUrl("missing"), code: "QUEUE_TICKET_NOT_FOUND" });
  await call("holiday", admission, "post", 404, { url: ticketUrl("missing") + "/admission", code: "QUEUE_TICKET_NOT_FOUND" });
});

it("leaves the next ticket waiting when all fifty admission slots are occupied", async () => {
  for (let i = 0; i < 50; i++) {
    const queued = await fetch("https://localhost/api" + current + "/queue-tickets", { method: "POST" });
    expect(queued.status).toBe(201);
    const { id } = await queued.json() as S["HolidayQueueTicket"];
    advance(2000);
    const entered = await fetch("https://localhost/api" + ticketUrl(id) + "/admission", { method: "POST" });
    expect(entered.status).toBe(200);
  }
  const last = await join();
  advance(2000);
  const pending = await call<S["HolidayQueuePosition"]>("holiday", ticket, "get", 200, { url: ticketUrl(last.id) });
  expect(pending).toMatchObject({ status: "WAITING", position: 1, estimatedSeconds: 500 });
  advance(500_000);
  expect(await getAdmission(last.id)).toHaveProperty("token");
});

it("limits an account to one window, checks stock and holds at most four seats until expiry or release", async () => {
  const first = await join();
  const second = await join();
  advance(4000);
  const firstAdmission = await getAdmission(first.id);
  const secondAdmission = await getAdmission(second.id);
  const token = await trial();
  const other = await trial();
  const headers = entryHeaders(firstAdmission.token);
  const tripsUrl = current + "/trips";
  const feed = await call<S["HolidayTrips"]>("holiday", trips, "get", 200, { token, headers, url: tripsUrl });
  const exclusive = feed.items.find(({ id }) => id === "ktx-101")!;
  const sameDate = exclusive.departureAt.slice(0, 10);
  const ordinary = await call<S["TransportTrips"]>("transport", "/transport/trips", "get", 200, {
    url: "/transport/trips?from=seoul&to=busan&passengers=2&date=" + sameDate,
  });
  expect(ordinary.items.find(({ id }) => id === exclusive.id)?.grades.every(({ remaining }) => remaining === 0)).toBe(true);
  for (const conflict of [entryHeaders(firstAdmission.token, "window-2"), entryHeaders(secondAdmission.token, "window-2")]) {
    await call("holiday", trips, "get", 409, { token, headers: conflict, url: tripsUrl, code: "OTHER_WINDOW" });
  }
  await call("holiday", trips, "get", 409, { token: other, headers: entryHeaders(firstAdmission.token, "window-3"), url: tripsUrl, code: "OTHER_WINDOW" });
  const rail = tripsUrl + "/ktx-101";
  const seatsPath = trip + "/seats";
  const holdPath = trip + "/hold";
  await call("holiday", trips, "get", 404, { token, headers, url: holiday + "/missing/trips", code: "EVENT_NOT_FOUND" });
  for (const [path, method, tail] of [[seatsPath, "get", "/seats"], [holdPath, "put", "/hold"], [holdPath, "delete", "/hold"]]) {
    await call("holiday", path, method, 404, { token, headers, url: tripsUrl + "/missing" + tail, code: "TRIP_NOT_FOUND" });
    await call("holiday", path, method, 410, { token, url: rail + tail, code: "ADMISSION_EXPIRED" });
  }
  const map = await call<S["HolidaySeatMap"]>("holiday", seatsPath, "get", 200, { token, headers, url: rail + "/seats" });
  expect(map.coaches.map(({ layout }) => layout)).toContain("RAIL_2_1");
  await call("holiday", seatsPath, "get", 409, { token, headers, url: tripsUrl + "/ktx-107/seats", code: "SOLD_OUT" });
  const bus = await call<S["HolidaySeatMap"]>("holiday", seatsPath, "get", 200, { token, headers, url: tripsUrl + "/bus-301/seats" });
  expect(bus.coaches[0].layout).toBe("BUS_1_2");
  const body = { seats: [{ coach: 1, seatId: "1A" }, { coach: 1, seatId: "1B" }] };
  const update = (options = {}) => call<S["HolidayHold"]>("holiday", holdPath, "put", 200, { token, headers, url: rail + "/hold", body, ...options });
  const monitorToken = await adminLogin();
  const monitor = () => call<S["AdminQueueMonitor"]>("admin", admin + "/queue", "get", 200, { token: monitorToken });
  expect((await monitor()).flows).toContainEqual(expect.objectContaining({ id: first.id, stage: "SEAT_SELECTION", actor: "ACTUAL" }));
  const hold = await update();
  expect(hold.seats).toEqual(body.seats);
  const holding = await monitor();
  expect(holding.stages.hold.actual).toBe(1);
  expect(holding.stages.paymentComplete.actual).toBe(0);
  expect(holding.flows).toContainEqual(expect.objectContaining({ id: first.id, stage: "HOLD" }));
  expect(await update()).toEqual(hold);
  const selected = await call<S["HolidaySeatMap"]>("holiday", seatsPath, "get", 200, { token, headers, url: rail + "/seats" });
  expect(selected.coaches[0].seats[0].status).toBe("HELD_BY_YOU");
  const otherHeaders = entryHeaders(secondAdmission.token, "window-2");
  await call("holiday", holdPath, "put", 409, { token: other, headers: otherHeaders, url: rail + "/hold", body, code: "SOLD_OUT" });
  const tooMany = { seats: ["1A", "1B", "1C", "1D", "2A"].map((seatId) => ({ coach: 1, seatId })) };
  await call("holiday", holdPath, "put", 409, { token, headers, url: rail + "/hold", body: tooMany, code: "SEAT_LIMIT_EXCEEDED" });
  await call("holiday", holdPath, "put", 400, { token, headers, url: rail + "/hold", body: {}, code: "INVALID_SEATS" });
  await call("holiday", holdPath, "delete", 409, {
    token, headers: entryHeaders(firstAdmission.token, "window-2"), url: rail + "/hold", code: "OTHER_WINDOW",
  });
  await call("holiday", holdPath, "delete", 204, { token, headers, url: rail + "/hold" });
  await update();
  advance(301_000);
  const afterExpiry = await call<S["HolidaySeatMap"]>("holiday", seatsPath, "get", 200, { token, headers, url: rail + "/seats" });
  expect(afterExpiry.coaches[0].seats[0].status).toBe("AVAILABLE");
  advance(300_000);
  await call("holiday", trips, "get", 410, { token, headers, url: tripsUrl, code: "ADMISSION_EXPIRED" });
});

it("runs conversation #1042 from member message through citation, reaction, handoff, reply and resolution", async () => {
  const token = await trial();
  const other = await trial();
  const agent = await adminLogin();
  await call("support", support, "get", 200, { token });
  await call("support", support, "post", 400, { token, body: { topic: " " }, code: "INVALID_REQUEST" });
  const chat = await call<S["SupportConversation"]>("support", support, "post", 201, { token, body: { topic: "명절 승차권 날짜 변경" } });
  expect(chat).toMatchObject({ id: "1042", status: "BOT" });
  const url = support + "/" + chat.id;
  const adminUrl = inbox + "/" + chat.id;
  const messages = thread + "/messages";
  const send = (text: string) => call<S["SupportMessages"]>("support", messages, "post", 201, { token, url: url + "/messages", body: { text } });
  await call("support", thread, "get", 404, { token: other, url, code: "CONVERSATION_NOT_FOUND" });
  await call("support", messages, "get", 404, { token: other, url: url + "/messages", code: "CONVERSATION_NOT_FOUND" });
  await call("support", messages, "post", 404, { token: other, url: url + "/messages", body: { text: "안녕하세요" }, code: "CONVERSATION_NOT_FOUND" });
  await call("support", messages, "post", 400, { token, url: url + "/messages", body: {}, code: "INVALID_REQUEST" });
  await call("support", thread, "get", 200, { token, url });
  const first = await send("설 열차표 취소하면 수수료 있어요?");
  const bot = first.items.find((message) => message.role === "BOT")!;
  expect(bot).toMatchObject({ citations: [{ article: "규정 4.2 명절 승차권 취소" }] });
  expect(bot.reservationId).toBeUndefined();
  const reaction = messages + "/{messageId}/reaction";
  const reactionUrl = url + "/messages/" + bot.id + "/reaction";
  await call("support", reaction, "put", 400, { token, url: reactionUrl, body: {}, code: "INVALID_REQUEST" });
  await call("support", reaction, "put", 404, { token: other, url: reactionUrl, body: { reaction: "DISLIKE" }, code: "MESSAGE_NOT_FOUND" });
  const cleared = await call<S["SupportMessage"]>("support", reaction, "put", 200, { token, url: reactionUrl, body: { reaction: null } });
  expect(cleared.reaction).toBeNull();
  await call("support", messages + "/{messageId}/reaction", "put", 200, {
    token, url: url + "/messages/" + bot.id + "/reaction", body: { reaction: "DISLIKE" },
  });
  await send("좌석을 다른 날로 바꿀 수는 없나요?");
  const mixedHandoff = "상담원 연결해 주세요. 제 예약 R-77 상태도 확인해 주세요";
  const handedOff = await send(mixedHandoff);
  expect(handedOff.consent).toBeUndefined();
  expect(handedOff.items.at(-1)?.text).toBe(mixedHandoff);
  const humanMessage = "제 예약 R-77 상태 확인하고 날짜를 뒤로 변경해 주세요";
  const waitingMessage = await send(humanMessage);
  expect(waitingMessage.consent).toBeUndefined();
  expect(waitingMessage.items.at(-1)?.text).toBe(humanMessage);
  await call("admin", inbox, "get", 400, { token: agent, url: inbox + "?status=invalid", code: "INVALID_REQUEST" });
  const waiting = await call<S["AdminInbox"]>("admin", inbox, "get", 200, { token: agent, url: inbox + "?status=WAITING_AGENT" });
  expect(waiting.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: "1042", status: "WAITING_AGENT" })]));
  const ticket = await call<S["AdminInboxDetail"]>("admin", inboxThread, "get", 200, { token: agent, url: adminUrl });
  expect(ticket.conversation.handoff).toMatchObject({ reason: "사용자 요청" });
  await call("admin", inboxThread, "get", 404, { token: agent, url: inbox + "/missing", code: "CONVERSATION_NOT_FOUND" });
  for (const [method, suffix] of [["put", "/assignment"], ["post", "/messages"], ["put", "/resolution"]]) {
    await call("admin", inboxThread + suffix, method, 404, {
      token: agent, url: inbox + "/missing" + suffix, body: method === "post" ? { text: "안녕하세요" } : undefined,
      code: "CONVERSATION_NOT_FOUND",
    });
  }
  await call("admin", inboxThread + "/messages", "post", 400, {
    token: agent, url: adminUrl + "/messages", body: {}, code: "INVALID_REQUEST",
  });
  await call("admin", inboxThread + "/messages", "post", 409, {
    token: agent, url: adminUrl + "/messages", body: { text: "안녕하세요" }, code: "INVALID_CONVERSATION_STATE",
  });
  await call("admin", inboxThread + "/resolution", "put", 409, {
    token: agent, url: adminUrl + "/resolution", code: "INVALID_CONVERSATION_STATE",
  });
  await call("admin", inboxThread + "/assignment", "put", 200, { token: agent, url: adminUrl + "/assignment" });
  const assignedMessage = await send(humanMessage);
  expect(assignedMessage.consent).toBeUndefined();
  expect(assignedMessage.items.at(-1)?.text).toBe(humanMessage);
  await call("admin", inboxThread + "/messages", "post", 201, {
    token: agent, url: adminUrl + "/messages", body: { text: "안녕하세요, 상담원 민지예요." },
  });
  const updated = await call<S["SupportMessages"]>("support", messages, "get", 200, { token, url: url + "/messages" });
  expect(updated.items.at(-1)).toMatchObject({ role: "AGENT", author: "민지", text: "안녕하세요, 상담원 민지예요." });
  await send("네 확인 부탁드려요");
  await call("admin", inboxThread + "/resolution", "put", 200, { token: agent, url: adminUrl + "/resolution" });
  const resolved = await call<S["SupportConversation"]>("support", thread, "get", 200, { token, url });
  expect(resolved.status).toBe("RESOLVED");
  const metrics = await call<S["AdminBotMetrics"]>("admin", admin + "/bot-metrics", "get", 200, { token: agent });
  expect(metrics.dislikedAnswers).toEqual(expect.arrayContaining([expect.objectContaining({
    conversationId: "1042", question: "설 열차표 취소하면 수수료 있어요?", message: expect.objectContaining({ id: bot.id, reaction: "DISLIKE" }),
  })]));
  await call("admin", inboxThread + "/assignment", "put", 409, {
    token: agent, url: adminUrl + "/assignment", code: "INVALID_CONVERSATION_STATE",
  });
  await call("support", messages, "post", 409, { token, url: url + "/messages", body: { text: "다시 질문" }, code: "CONVERSATION_RESOLVED" });
});

it.each(handoffCases)("classifies the shared support case $id", async ({ text, outcome }) => {
  const token = await trial();
  const chat = await call<S["SupportConversation"]>("support", support, "post", 201, {
    token, body: { topic: "숙소 문의" },
  });
  const url = support + "/" + chat.id;
  await call("support", thread + "/messages", "post", 201, {
    token, url: url + "/messages", body: { text: "취소 수수료가 궁금해요." },
  });
  const reply = await call<S["SupportMessages"]>("support", thread + "/messages", "post", 201, {
    token, url: url + "/messages", body: { text },
  });
  const updated = await call<S["SupportConversation"]>("support", thread, "get", 200, { token, url });
  const messages = await call<S["SupportMessages"]>("support", thread + "/messages", "get", 200, {
    token, url: url + "/messages",
  });
  expect(updated.status).toBe(outcome === "handoff" ? "WAITING_AGENT" : "BOT");
  expect(Boolean(reply.consent)).toBe(outcome === "lookup");
  expect(Boolean(messages.consent)).toBe(outcome === "lookup");
  if (outcome === "handoff") {
    expect(updated.handoff?.summary).toBe(text.replace(/\s+/g, " "));
    expect(messages.items.at(-1)?.text).toBe(text);
  } else {
    expect(updated.handoff).toBeUndefined();
  }
  if (outcome === "clarify") expect(messages.items.at(-1)?.text).toContain("무엇을 도와드릴까요?");
});

function exclusionLayoutDialogues() {
  const { excludedIds, inquiries, boundaries, lists, inquiryId } = exclusionLayouts;
  const cases: typeof exclusionDialogues = [];
  for (const [inquiryName, inquiry] of Object.entries(inquiries)) {
    for (const [boundaryName, boundary] of Object.entries(boundaries)) {
      for (const [listName, layout] of Object.entries(lists)) {
        for (const [order, [first, second]] of [excludedIds, [...excludedIds].reverse()].entries()) {
          const targets = layout.replace("{first}", first).replace("{second}", second);
          const name = `exclusion-layout-${inquiryName}-${boundaryName}-${listName}-${order}`;
          cases.push(exclusionDialogue(name, `${inquiry}${boundary}${targets} 두 예약은 제외해 주세요.`, [inquiryId], excludedIds));
        }
      }
    }
  }
  const render = (layout: string, targets: string[]) => layout.replaceAll("{first}", targets[0]).replaceAll("{second}", targets[1] ?? "");
  for (const { inquiry, excluded } of exclusionLayouts.scopeCases) {
    const inquiryForms = inquiry.length === 1 ? exclusionLayouts.inquiryLayouts[1] : exclusionLayouts.inquiryLayouts[2];
    const exclusionForms = excluded.length === 1 ? exclusionLayouts.exclusionLayouts[1] : exclusionLayouts.exclusionLayouts[2];
    for (const [inquiryForm, inquiryLayout] of Object.entries(inquiryForms)) {
      for (const [exclusionForm, exclusionLayout] of Object.entries(exclusionForms)) {
        const scopeBoundaries = exclusionLayout.startsWith("그리고") ? boundaries : { ...boundaries, ...exclusionLayouts.scopeBoundaries };
        for (const [boundaryName, boundary] of Object.entries(scopeBoundaries)) {
          const message = render(inquiryLayout, inquiry) + boundary + render(exclusionLayout, excluded);
          const name = `exclusion-scope-${inquiry.length}-${excluded.length}-${inquiryForm}-${exclusionForm}-${boundaryName}`;
          cases.push(exclusionDialogue(name, message, inquiry, excluded));
        }
      }
    }
  }
  return cases;
}

function exclusionDialogue(id: string, text: string, inquiry: string[], excluded: string[]): typeof exclusionDialogues[number] {
  const steps: typeof exclusionDialogues[number]["steps"] = [
    { text, reply: "clarify", excluded: [...excluded].sort() },
    ...excluded.map((number) => ({ text: `제 예약 ${number}를 조회해 주세요.`, reply: "denied" })),
    { text: "다른 제 예약을 조회해 주세요.", reply: "clarify" },
  ];
  for (const number of [...inquiry, exclusionLayouts.separateId]) {
    const source = steps.length;
    steps.push(
      { text: `제 예약 ${number}를 조회해 주세요.`, consent: number },
      { approve: source, card: number },
      { approve: source },
    );
  }
  return { id, steps };
}

it.each([...exclusionDialogues, ...exclusionLayoutDialogues()].map(({ id, steps }) => [id, steps] as const))(
  "keeps exclusion scope across dialogue %s", async (_id, steps) => {
  const booking = vi.spyOn(cart, "cartState");
  try {
    const token = await trial();
    const chat = await call<S["SupportConversation"]>("support", support, "post", 201, {
      token, body: { topic: "예약 제외 확인" },
    });
    const url = support + "/" + chat.id;
    const replies = {
      clarify: "어떤 예약을 확인할까요?",
      denied: "제외하신 예약으로 인식했어요",
      reset: "예약 제외를 취소했어요",
      general: "수수료가 없어요",
      "general-guidance": "예약 조회, 취소·환불, 명절 승차권 변경",
    };
    const surfaces = new Map<number, string>();
    const cards: string[] = [];
    let excluded: string[] = [];
    let unresolved = false;
    for (const [index, step] of steps.entries()) {
      if (step.text !== undefined) {
        const sent = await call<S["SupportMessages"]>("support", thread + "/messages", "post", 201, {
          token, url: url + "/messages", body: { text: step.text },
        });
        if (step.consent) {
          const surface = sent.consent?.[0].createSurface?.surfaceId;
          if (!surface) throw new Error("Expected a consent surface");
          surfaces.set(index, surface);
        } else {
          expect(sent.consent).toBeUndefined();
          const reply = Object.entries(replies).find(([kind]) => kind === step.reply)?.[1];
          if (!reply) throw new Error("Expected a fixture reply");
          expect(sent.items.at(-1)?.text).toContain(reply);
        }
      } else if (step.approve !== undefined) {
        await call("support", thread + "/consent-actions", "post", step.card ? 200 : 409, {
          token, url: url + "/consent-actions", body: { version: "1.0", action: {
            surfaceId: surfaces.get(step.approve), name: "lookup.approve", sourceComponentId: "approve",
            context: {}, timestamp: new Date().toISOString(),
          } },
        });
        if (step.card) cards.push(step.card);
      }
      const history = await call<S["SupportMessages"]>("support", thread + "/messages", "get", 200, {
        token, url: url + "/messages",
      });
      expect(history.items.flatMap((item) => item.reservation ? [item.reservation.id] : [])).toEqual(cards);
      expect(booking).toHaveBeenCalledTimes(cards.length);
      const record = supportStore.read((state) => state.records[chat.id]);
      expect(history.consent?.[0].createSurface?.surfaceId).toBe(surfaces.get(index));
      if (step.consent) {
        expect(record.pending).toBeDefined();
        expect(record.pending?.reservationId).toBe(step.consent === "latest" ? undefined : step.consent);
      } else {
        expect(record.pending).toBeUndefined();
      }
      if ("excluded" in step && step.excluded) excluded = step.excluded;
      if ("unresolved" in step && step.unresolved !== undefined) unresolved = step.unresolved;
      expect([...(record.lookupTarget?.excluded ?? [])].sort()).toEqual(excluded);
      expect(record.lookupTarget?.unresolvedExclusion ?? false).toBe(unresolved);
    }
  } finally {
    booking.mockRestore();
  }
});

it.each([...lookupTargets, ...exclusionReview])("keeps the explicitly selected lookup target $id through approval", async (scenario) => {
  const { text, target, found } = scenario;
  const token = await trial();
  const chat = await call<S["SupportConversation"]>("support", support, "post", 201, {
    token, body: { topic: "예약 대상 확인" },
  });
  const url = support + "/" + chat.id;
  const send = (text: string, path = url) => call<S["SupportMessages"]>("support", thread + "/messages", "post", 201, {
    token, url: path + "/messages", body: { text },
  });
  const old = "before" in scenario && scenario.before ? await send(scenario.before) : undefined;
  let pending = await send(text);
  if ("additionalExclusion" in scenario && scenario.additionalExclusion) {
    pending = await send(scenario.additionalExclusion);
  }
  if (old) {
    const surfaceId = old.consent?.[0].createSurface?.surfaceId;
    expect(surfaceId).toBeDefined();
    await approveSurface(surfaceId, 409);
  }
  const exclusions = () => supportStore.read((state) => [...(state.records[chat.id].lookupTarget?.excluded ?? [])].sort());
  if ("excluded" in scenario && scenario.excluded) {
    const expected = [...scenario.excluded].sort();
    expect(exclusions()).toEqual(expected);
    if ("outcome" in scenario && scenario.outcome === "general") {
      expect(pending.consent).toBeUndefined();
      expect(pending.items.at(-1)?.text).not.toContain("예약번호를 하나만 알려 주세요");
      pending = await send(`제 예약 ${target}를 조회해 주세요.`);
    }
    if ("outcome" in scenario && (scenario.outcome === "handoff" || scenario.outcome === "third_party")) {
      expect(pending.consent).toBeUndefined();
      const updated = await call<S["SupportConversation"]>("support", thread, "get", 200, { token, url });
      expect(updated.status).toBe(scenario.outcome === "handoff" ? "WAITING_AGENT" : "BOT");
      if (scenario.outcome === "third_party") expect(pending.items.at(-1)?.text).toContain("본인 예약만");
      return;
    }
    if (expected.length) {
      const unrelated = await call<S["SupportConversation"]>("support", support, "post", 201, {
        token, body: { topic: "제외와 무관한 상담" },
      });
      expect((await send(`제 예약 ${expected[0]}을 조회해 주세요.`, support + "/" + unrelated.id)).consent).toBeDefined();
      expect(supportStore.read((state) => state.records[unrelated.id].pending?.reservationId)).toBe(expected[0]);
    }
    if (!pending.consent) {
      for (const excluded of scenario.excluded) {
        const rejected = await send(excluded);
        expect(rejected.consent).toBeUndefined();
        expect(rejected.items.at(-1)?.text).toContain("제외하신 예약으로 인식했어요");
        expect(rejected.items.every((item) => !item.reservation)).toBe(true);
        expect(supportStore.read((state) => state.records[chat.id].pending)).toBeUndefined();
        expect(exclusions()).toEqual(expected);
      }
    }
    if ("restart" in scenario && scenario.restart) {
      await send("조회하지 말아 주세요.");
      expect(exclusions()).toEqual(expected);
      expect((await send(scenario.restart)).consent).toBeUndefined();
      await send("제외 취소");
      expect(exclusions()).toEqual([]);
      pending = await send(scenario.restart);
    }
    if ("outcome" in scenario && scenario.outcome === "clarify" && target) {
      expect(pending.consent).toBeUndefined();
      expect(pending.items.at(-1)?.text).toContain("어떤 예약을 확인할까요?");
      if ("follow" in scenario && scenario.follow) expect((await send(scenario.follow)).consent).toBeUndefined();
      if ("probeGenericApproval" in scenario && scenario.probeGenericApproval) {
        const surfaceId = crypto.randomUUID();
        await supportStore.update((state) => {
          state.records[chat.id].pending = { surfaceId, expiresAt: Date.now() + 300_000 };
        });
        await approveSurface(surfaceId, 409);
      }
      pending = await send(target);
    }
  }
  if ("reply" in scenario && scenario.reply) {
    expect(pending.consent).toBeUndefined();
    expect(pending.items.at(-1)?.text).toContain("예약번호를 하나만 알려 주세요");
    const other = await call<S["SupportConversation"]>("support", support, "post", 201, {
      token, body: { topic: "별도 상담" },
    });
    expect((await send(scenario.reply, support + "/" + other.id)).consent).toBeUndefined();
    await call("support", thread + "/messages", "post", 404, {
      token: await trial(), url: url + "/messages", body: { text: scenario.reply },
    });
    if ("interrupt" in scenario && scenario.interrupt) await send(scenario.interrupt);
    if ("expire" in scenario && scenario.expire) advance(5 * 60_000 + 1);
    pending = await send(scenario.reply);
  }
  function approveSurface(surfaceId: string | undefined, code: number) {
    return call<S["SupportMessages"]>("support", thread + "/consent-actions", "post", code, {
      token, url: url + "/consent-actions", body: { version: "1.0", action: {
        surfaceId, name: "lookup.approve", sourceComponentId: "approve", context: {}, timestamp: new Date().toISOString(),
      } },
    });
  }
  let stale: string | undefined;
  if ("correction" in scenario && scenario.correction) {
    stale = pending.consent?.[0].createSurface?.surfaceId;
    expect(stale).toBeDefined();
    const initial = "reply" in scenario ? scenario.reply : scenario.initial;
    if (!initial) throw new Error("The case must specify its initial target");
    expect((await send(initial)).consent).toEqual(pending.consent);
    const [corrected, retry] = await Promise.all([send(scenario.correction), send(scenario.correction)]);
    expect(corrected.consent).toEqual(retry.consent);
    expect(corrected.consent?.[0].createSurface?.surfaceId).not.toBe(stale);
    pending = corrected;
  }
  const updated = await call<S["SupportConversation"]>("support", thread, "get", 200, { token, url });
  expect(updated.status).toBe("BOT");
  expect(updated.handoff).toBeUndefined();
  const storedPending = () => supportStore.read((state) => state.records[chat.id].pending);
  if ("excluded" in scenario && scenario.excluded) {
    expect(exclusions()).toEqual("restart" in scenario ? [] : [...scenario.excluded].sort());
  }
  if (target === null) {
    expect(pending.consent).toBeUndefined();
    expect(storedPending()).toBeUndefined();
    if (!("interrupt" in scenario) && !("expire" in scenario)) {
      expect(pending.items.at(-1)?.text).toContain("예약번호를 하나만 알려 주세요");
    }
    if (stale) await approveSurface(stale, 409);
    return;
  }

  const surfaceId = pending.consent?.[0].createSurface?.surfaceId;
  expect(surfaceId).toBeDefined();
  expect(storedPending()).toMatchObject({ surfaceId, reservationId: target });
  const repeated = "correction" in scenario ? scenario.correction : "reply" in scenario ? scenario.reply : undefined;
  if (repeated) expect((await send(repeated)).consent).toEqual(pending.consent);
  const [approved] = await Promise.all(stale ? [approveSurface(surfaceId, 200), approveSurface(stale, 409)]
    : [approveSurface(surfaceId, 200)]);
  expect(approved.consent).toBeUndefined();
  expect(storedPending()).toBeUndefined();
  const stored = await call<S["SupportMessages"]>("support", thread + "/messages", "get", 200, {
    token, url: url + "/messages",
  });
  expect(stored.items.at(-1)).toEqual(approved.items.at(-1));
  expect(stored.items.at(-1)?.reservation?.id).toBe(found ? target : undefined);
  if ("confirmation" in scenario && scenario.confirmation) {
    expect(stored.items.at(-1)?.text).toContain("예약 상세 화면에서 취소 확인");
  }
  if (!found) expect(stored.items.at(-1)?.text).toContain("찾지 못했어요");
  await approveSurface(surfaceId, 409);
  if ("reply" in scenario && scenario.reply) expect((await send(scenario.reply)).consent).toBeUndefined();
  if ("excluded" in scenario) {
    expect(exclusions()).toEqual("restart" in scenario ? [] : [...(scenario.excluded ?? [])].sort());
  }
  if ("outcome" in scenario && scenario.outcome === "clarify" && scenario.excluded.length) {
    const excluded = scenario.excluded[0];
    const blocked = await send(`제 예약 ${excluded}을 조회해 주세요.`);
    expect(blocked.consent).toBeUndefined();
    expect(blocked.items.at(-1)?.text).toContain("제외하신 예약으로 인식했어요");
    const reset = "resetText" in scenario && scenario.resetText ? scenario.resetText : "제외 취소";
    expect((await send(reset)).consent).toBeUndefined();
    expect(exclusions()).toEqual([]);
    expect((await send(`제 예약 ${excluded}을 조회해 주세요.`)).consent).toBeDefined();
  }
});

it("opens one pending A2UI lookup and rejects its replay in the member mock", async () => {
  const token = await trial();
  const other = await trial();
  const chat = await call<S["SupportConversation"]>("support", support, "post", 201, {
    token, body: { topic: "예약 상담" },
  });
  const url = support + "/" + chat.id;
  const pending = await call<S["SupportMessages"]>("support", thread + "/messages", "post", 201, {
    token, url: url + "/messages", body: { text: "내 예약 조회" },
  });
  expect(pending.items.some(({ reservationId }) => reservationId)).toBe(false);
  const surfaceId = pending.consent![0].createSurface!.surfaceId;
  const event = { version: "1.0", action: {
    surfaceId, name: "lookup.decline", sourceComponentId: "decline", context: {}, timestamp: new Date().toISOString(),
  } };
  const endpoint = thread + "/consent-actions";
  const options = { url: url + "/consent-actions", body: event };
  await call("support", endpoint, "post", 401, options);
  await call("support", endpoint, "post", 400, { ...options, token, body: {} });
  await call("support", endpoint, "post", 404, { ...options, token: other });
  const declined = await call<S["SupportMessages"]>("support", endpoint, "post", 200, { ...options, token });
  expect(declined.consent).toBeUndefined();
  expect(declined.items.at(-1)?.text).toContain("조회하지 않았어요");
  await call("support", endpoint, "post", 409, { ...options, token });

  const corrected = await call<S["SupportMessages"]>("support", thread + "/messages", "post", 201, {
    token, url: url + "/messages", body: { text: "상담원 연결해 주세요. 아, 아니요, 제 숙소 예약만 확인해 주세요." },
  });
  const approve = { url: options.url, token, body: { ...event, action: {
    ...event.action, surfaceId: corrected.consent![0].createSurface!.surfaceId,
    name: "lookup.approve", sourceComponentId: "approve",
  } } };
  const approved = await call<S["SupportMessages"]>("support", endpoint, "post", 200, approve);
  expect(approved.consent).toBeUndefined();
  expect(approved.items.at(-1)?.reservation).toBeDefined();
  await call("support", endpoint, "post", 409, approve);
});

it("checks every member and administrator credential failure against the relevant contract", async () => {
  const endpoints: Record<string, string[][]> = {
    holiday: [["get", trips], ["get", trip + "/seats"], ["put", trip + "/hold"], ["delete", trip + "/hold"]],
    support: [
      ["get", support], ["post", support], ["get", thread], ["get", thread + "/messages"],
      ["post", thread + "/messages"], ["put", thread + "/messages/{messageId}/reaction"],
    ],
    admin: [
      ["get", inbox], ["get", inboxThread], ["put", inboxThread + "/assignment"], ["post", inboxThread + "/messages"],
      ["put", inboxThread + "/resolution"], ["get", admin + "/bot-metrics"], ["get", admin + "/queue"],
      ["get", admin + "/payments"], ["get", admin + "/events"], ["get", admin + "/events/{eventId}"],
      ["delete", admin + "/events/{eventId}"], ["post", runs], ["get", active], ["delete", runs + "/{runId}"],
    ],
  };
  for (const [domain, cases] of Object.entries(endpoints)) {
    for (const [method, path] of cases) {
      await call(domain, path, method, 401, {
        url: path.replace(/\{\w+\}/g, "missing"), code: domain === "admin" ? "ADMIN_AUTH_REQUIRED" : "INVALID_TOKEN",
      });
    }
  }
});

it("shows metrics, rolling queue samples and payment reconciliation, and enforces public account limits", async () => {
  const token = await adminLogin();
  await call("admin", admin + "/auth/login", "post", 400, { body: {}, code: "INVALID_REQUEST" });
  await call("admin", admin + "/auth/login", "post", 401, {
    body: { username: "admin-demo", password: "bad" }, code: "INVALID_CREDENTIALS",
  });
  const metrics = await call<S["AdminBotMetrics"]>("admin", admin + "/bot-metrics", "get", 200, { token });
  expect(metrics.evaluation).toMatchObject({ questionCount: 120, wrongCount: 8 });
  expect(metrics.evaluation.wrongQuestions).toHaveLength(8);
  expect(metrics.trend).toHaveLength(7);
  expect(metrics.reactions.dislikeRate).not.toBe(metrics.evaluation.errorRate);
  await call("admin", admin + "/payments", "get", 200, { token });
  await call("admin", admin + "/events", "get", 200, { token });
  await call("admin", admin + "/events/{eventId}", "get", 200, { token, url: admin + "/events/seollal" });
  await call("admin", admin + "/events/{eventId}", "get", 404, { token, url: admin + "/events/missing", code: "EVENT_NOT_FOUND" });
  const forbidden = await call<S["AdminProblem"]>("admin", admin + "/events/{eventId}", "delete", 403, {
    token, url: admin + "/events/seollal", code: "DEMO_FORBIDDEN",
  });
  expect(forbidden.detail).toMatch(/공개/);
  const before = await call<S["AdminQueueMonitor"]>("admin", admin + "/queue", "get", 200, { token });
  await call("admin", runs, "post", 400, { token, body: {}, code: "INVALID_REQUEST" });
  await call("admin", runs, "post", 403, { token, body: { preset: "CUSTOM", durationSeconds: 60, targetWaiting: 20 }, code: "DEMO_FORBIDDEN" });
  const run = await call<S["AdminTrafficRun"]>("admin", runs, "post", 201, { token, body: { preset: "BUSY" } });
  expect(Date.parse(run.endsAt) - Date.parse(run.startedAt)).toBe(600_000);
  await call("admin", runs, "post", 409, { token, body: { preset: "BUSY" }, code: "TRAFFIC_ALREADY_RUNNING" });
  advance(6000);
  const after = await call<S["AdminQueueMonitor"]>("admin", admin + "/queue", "get", 200, { token });
  expect(after.sampledAt).not.toBe(before.sampledAt);
  expect(after.waiting.simulated).toBeGreaterThan(before.waiting.simulated);
  expect(after.flows[0].actor).toBe("SIMULATED");
  advance(8000);
  const progress = await call<S["AdminQueueMonitor"]>("admin", admin + "/queue", "get", 200, { token });
  expect(progress.totals.admissionsIssued).toBeGreaterThan(0);
  expect(progress.totals.simulatedArrivals).toBeGreaterThan(progress.totals.admissionsIssued);
  expect(progress.stages.paymentComplete).toMatchObject({ actual: 0 });
  expect(progress.stages.paymentComplete.simulated).toBeGreaterThan(0);
  expect(progress.flows).toEqual(expect.arrayContaining(["SEAT_SELECTION", "HOLD", "PAYMENT_COMPLETE", "EXPIRED"]
    .map((stage) => expect.objectContaining({ actor: "SIMULATED", stage }))));

  const queued = await join();
  const view = await call<S["HolidayQueuePosition"]>("holiday", ticket, "get", 200, { url: ticketUrl(queued.id) });
  expect(view.position).toBe(progress.waiting.simulated + 1);
  await call("admin", active, "get", 200, { token });
  await call("admin", runs + "/{runId}", "delete", 404, { token, url: runs + "/missing", code: "TRAFFIC_RUN_NOT_FOUND" });
  await call("admin", runs + "/{runId}", "delete", 200, { token, url: runs + "/" + run.id });
  await call("admin", runs, "post", 429, { token, body: { preset: "NORMAL" }, code: "TRAFFIC_COOLDOWN" });
  advance(300_000);
  const stopped = await call<S["AdminQueueMonitor"]>("admin", admin + "/queue", "get", 200, { token });
  expect(stopped.totals.admissionsIssued).toBeGreaterThanOrEqual(progress.totals.admissionsIssued);
  await call("admin", runs, "post", 201, { token, body: { preset: "OPENING" } });
  const restarted = await call<S["AdminQueueMonitor"]>("admin", admin + "/queue", "get", 200, { token });
  expect(restarted.totals.simulatedArrivals).toBe(stopped.totals.simulatedArrivals + 1500);
  expect(restarted.totals.admissionsIssued).toBe(stopped.totals.admissionsIssued);
  advance(600_000);
  await call("admin", active, "get", 401, { token, code: "ADMIN_AUTH_REQUIRED" });
  expect((await call<S["AdminTrafficStatus"]>("admin", active, "get", 200, {
    token: await adminLogin(),
  })).run?.status).toBe("FINISHED");
});

it("applies the admin login contract limit and opens a new window after a minute", async () => {
  const path = admin + "/auth/login";
  const body = { username: "admin-demo", password: "bad" };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await call("admin", path, "post", 401, { body, code: "INVALID_CREDENTIALS" });
  }
  await call("admin", path, "post", 429, { body, code: "LOGIN_RATE_LIMITED" });
  advance(60_000);
  await adminLogin();
});
