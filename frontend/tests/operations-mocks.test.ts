import { setupServer } from "msw/node";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { components } from "../src/api/schema";
import { adminHandlers, resetAdminMock } from "../src/mocks/handlers/admin";
import { holidayHandlers, resetHolidayMock } from "../src/mocks/handlers/holiday";
import { holidayStore } from "../src/mocks/handlers/holiday-state";
import { memberAuthHandlers, resetMemberAuthMock } from "../src/mocks/handlers/member-auth";
import { supportHandlers, resetSupportMock } from "../src/mocks/handlers/support";
import { transportHandlers } from "../src/mocks/handlers/transport";
import { call, expectContractCoverage, trial } from "./t02-contract";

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
    // Payment uses the live booking server and the local provider integration test.
    ...[200, 401, 404, 409, 410].map((status) => `holiday /holiday/events/{eventId}/trips/{tripId}/hold/{holdId}/payment post ${status}`),
    ...[200, 400, 401, 404, 409, 410, 503].map((status) => `holiday /holiday/events/{eventId}/trips/{tripId}/hold/{holdId}/payment/confirm post ${status}`),
    // QueueCatalogContractTest covers startup before the backend receives its first catalog.
    `holiday ${queue} post 503`,
    `holiday ${ticket} get 503`,
    `holiday ${admission} post 503`,
    `admin ${admin}/queue get 503`,
    `admin ${runs} post 502`,
    `admin ${active} get 502`,
    `admin ${runs}/{runId} delete 502`,
    `admin ${runs} post 503`,
    `admin ${active} get 503`,
    `admin ${runs}/{runId} delete 503`,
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
  const firstFingerprint = Array.from(new Uint8Array(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(first.id),
  )), (byte) => byte.toString(16).padStart(2, "0")).join("");
  expect((await monitor()).flows).toContainEqual(expect.objectContaining({ id: firstFingerprint, stage: "SEAT_SELECTION", actor: "ACTUAL" }));
  const hold = await update();
  expect(hold.seats).toEqual(body.seats);
  const holding = await monitor();
  expect(holding.stages.hold.actual).toBe(1);
  expect(holding.stages.paymentComplete.actual).toBe(0);
  expect(holding.flows).toContainEqual(expect.objectContaining({ id: firstFingerprint, stage: "HOLD" }));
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

it("supersedes only the named previous window and preserves holds until their original deadline", async () => {
  const old = await join();
  const other = await join();
  const fresh = await join();
  advance(6000);
  const [oldAdmission, otherAdmission, newAdmission] = await Promise.all(
    [old, other, fresh].map((row) => getAdmission(row.id)),
  );
  const member = await trial();
  const otherMember = await trial();
  const oldHeaders = entryHeaders(oldAdmission.token, "old-window");
  const otherHeaders = { ...entryHeaders(otherAdmission.token, "other-window"), "X-Holiday-Abandoned-Window": "old-window" };
  const newHeaders = entryHeaders(newAdmission.token, "new-window");
  const tripsUrl = current + "/trips";
  const train = tripsUrl + "/ktx-101";
  const hold = trip + "/hold";
  const seats = trip + "/seats";
  const holdSeat = (token: string, headers: Record<string, string>, seatId: string) =>
    call("holiday", hold, "put", 200, { token, headers, url: train + "/hold", body: { seats: [{ coach: 1, seatId }] } });
  await holdSeat(member, oldHeaders, "1A");
  await call("holiday", trips, "get", 200, { token: otherMember, headers: otherHeaders, url: tripsUrl });
  await holdSeat(otherMember, otherHeaders, "1B");
  await call("holiday", trips, "get", 409, {
    token: member, headers: { ...newHeaders, "X-Holiday-Abandoned-Window": "other-window" }, url: tripsUrl, code: "OTHER_WINDOW",
  });
  await call("holiday", trips, "get", 200, {
    token: member, headers: { ...newHeaders, "X-Holiday-Abandoned-Window": "old-window" }, url: tripsUrl,
  });
  await call("holiday", hold, "delete", 410, {
    token: member, headers: oldHeaders, url: train + "/hold", code: "ADMISSION_EXPIRED",
  });
  await call("holiday", hold, "delete", 204, { token: member, headers: newHeaders, url: train + "/hold" });
  const map = () => call<S["HolidaySeatMap"]>("holiday", seats, "get", 200, {
    token: otherMember, headers: otherHeaders, url: train + "/seats",
  });
  expect((await map()).coaches[0].seats.slice(0, 2).map((seat) => seat.status)).toEqual(["HELD", "HELD_BY_YOU"]);
  advance(300_000);
  expect((await map()).coaches[0].seats[0].status).toBe("AVAILABLE");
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
  expect(bot).toMatchObject({ reservationId: "R-2291", citations: [{ article: "규정 4.2 명절 승차권 취소" }] });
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
  await send("상담원 연결해 주세요");
  await call("admin", inbox, "get", 400, { token: agent, url: inbox + "?status=invalid", code: "INVALID_REQUEST" });
  const waiting = await call<S["AdminInbox"]>("admin", inbox, "get", 200, { token: agent, url: inbox + "?status=WAITING_AGENT" });
  expect(waiting.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: "1042", status: "WAITING_AGENT" })]));
  const ticket = await call<S["AdminInboxDetail"]>("admin", inboxThread, "get", 200, { token: agent, url: adminUrl });
  expect(ticket.conversation.handoff).toMatchObject({ reason: "사용자 요청", reservationId: "R-2291" });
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
  const stoppedRun = await call<S["AdminTrafficRun"]>("admin", runs + "/{runId}", "delete", 200, { token, url: runs + "/" + run.id });
  expect(stoppedRun.endReason).toBe("MANUAL");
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
  const refreshedToken = await adminLogin();
  expect((await call<S["AdminTrafficStatus"]>("admin", active, "get", 200, { token: refreshedToken })).run)
    .toMatchObject({ status: "FINISHED", endReason: "FINISHED" });
  await holidayStore.update((state) => {
    state.traffic = { ...run, status: "STOPPED", endReason: "FAILED", endsAt: new Date().toISOString(), remainingSeconds: 0 };
  });
  const failed = await call<S["AdminTrafficStatus"]>("admin", active, "get", 200, { token: refreshedToken });
  expect(failed.run?.endReason).toBe("FAILED");
  expect(failed.cooldownUntil).toBe(new Date(Date.now() + 30_000).toISOString());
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
