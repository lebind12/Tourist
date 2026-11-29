import { http, HttpResponse, type HttpResponseResolver } from "msw";
import { queueFingerprint } from "../../common/holiday-queue-presence";
import { adminBotMetrics, adminPayments, clearAdminTokens, createAdminSession, mockAdmin, publicAdmin } from "./admin-state";
import { currentTraffic, holidayEvent, holidayEvents, holidayStore, queueMonitor, startTraffic, trafficCooldown, trafficPresets } from "./holiday-state";
import { isInteger, isString, problem, requestObject, textField, type Schemas } from "./mock-http";
import { append, listSupportRecords, supportRecord, supportStore, touchConversation, type SupportRecord } from "./support-state";

const loginWindowMs = 60_000;
let loginWindow = { until: 0, attempts: 0 };

export function resetAdminMock() {
  clearAdminTokens();
  loginWindow = { until: 0, attempts: 0 };
}

const root = "*/api/admin";
const inbox = root + "/support/conversations";
const thread = inbox + "/:conversationId";
const events = root + "/events";
const runs = root + "/traffic/runs";
const statuses = new Set(["BOT", "WAITING_AGENT", "ASSIGNED", "RESOLVED"]);
type Context = Parameters<HttpResponseResolver>[0];

function adminOnly(run: (context: Context) => Response | Promise<Response>): HttpResponseResolver {
  return (context) => mockAdmin(context.request) ? run(context) : problem(401, "ADMIN_AUTH_REQUIRED");
}

function manageTicket(run: (row: SupportRecord) => Response, id: string) {
  return supportStore.update((state) => {
    const row = supportRecord(state, id);
    return row ? run(row) : problem(404, "CONVERSATION_NOT_FOUND");
  });
}

function assigned(row: SupportRecord) {
  return row.conversation.status === "ASSIGNED"
    && (row.agentId === publicAdmin.id || (!row.agentId && row.conversation.agent === publicAdmin.displayName));
}

const invalidState = () => problem(409, "INVALID_CONVERSATION_STATE");
const forbidden = (detail: string) => problem(403, "DEMO_FORBIDDEN", detail);

function adminEvent(event: Schemas["HolidayEvent"]): Schemas["AdminEvent"] {
  return { event, editable: false, restrictedReason: "공개 계정은 행사를 조회할 수 있어요." };
}

export const adminHandlers = [
  http.post(root + "/auth/login", async ({ request }) => {
    const body = await requestObject(request);
    if (!body || Object.keys(body).length !== 2 || !isString(body.username) || !isString(body.password)
      || body.username.length > 100 || body.password.length > 1024) return problem(400, "INVALID_REQUEST");
    const now = Date.now();
    if (loginWindow.until <= now) loginWindow = { until: now + loginWindowMs, attempts: 0 };
    if (loginWindow.attempts >= 8) return problem(429, "LOGIN_RATE_LIMITED", undefined, {
      headers: { "Retry-After": String(Math.ceil((loginWindow.until - now) / 1000)) },
    });
    loginWindow.attempts += 1;
    if (body.username !== publicAdmin.id || body.password !== "tourist-demo") return problem(401, "INVALID_CREDENTIALS");
    return HttpResponse.json(createAdminSession());
  }),
  http.get(inbox, adminOnly(({ request }) => {
    const status = new URL(request.url).searchParams.get("status");
    if (status !== null && !statuses.has(status)) return problem(400, "INVALID_REQUEST");
    return supportStore.read((state) => {
      const items = listSupportRecords(state).map((row) => row.conversation).filter((row) => !status || row.status === status);
      return HttpResponse.json({ items } satisfies Schemas["AdminInbox"]);
    });
  })),
  http.get(thread, adminOnly(({ params }) => supportStore.read((state) => {
    const record = supportRecord(state, String(params.conversationId));
    return record ? HttpResponse.json({ conversation: record.conversation, messages: record.messages } satisfies Schemas["AdminInboxDetail"])
      : problem(404, "CONVERSATION_NOT_FOUND");
  }))),
  http.put(thread + "/assignment", adminOnly(({ params }) => manageTicket((row) => {
    if (assigned(row)) return HttpResponse.json(row.conversation);
    if (row.conversation.status !== "WAITING_AGENT") return invalidState();
    row.agentId = publicAdmin.id;
    row.conversation.status = "ASSIGNED";
    row.conversation.agent = publicAdmin.displayName;
    touchConversation(row);
    return HttpResponse.json(row.conversation);
  }, String(params.conversationId)))),
  http.post(thread + "/messages", adminOnly(async ({ params, request }) => {
    const text = await textField(request, "text", 2000);
    if (!text) return problem(400, "INVALID_REQUEST");
    return manageTicket((row) => {
      if (!assigned(row)) return invalidState();
      const message = append(row, "AGENT", publicAdmin.displayName, text);
      return HttpResponse.json(message, { status: 201 });
    }, String(params.conversationId));
  })),
  http.put(thread + "/resolution", adminOnly(({ params }) => manageTicket((row) => {
    if (row.conversation.status === "RESOLVED" && row.agentId === publicAdmin.id) return HttpResponse.json(row.conversation);
    if (!assigned(row)) return invalidState();
    row.agentId = publicAdmin.id;
    row.conversation.status = "RESOLVED";
    touchConversation(row);
    return HttpResponse.json(row.conversation);
  }, String(params.conversationId)))),
  http.get(root + "/bot-metrics", adminOnly(() => HttpResponse.json(adminBotMetrics()))),
  http.get(root + "/queue", adminOnly(async () => {
    const data = await holidayStore.read(queueMonitor);
    const flows = await Promise.all(data.flows.map(async (flow) =>
      flow.actor === "ACTUAL" ? { ...flow, id: await queueFingerprint(flow.id) } : flow,
    ));
    return HttpResponse.json({ ...data, flows });
  })),
  http.get(root + "/payments", adminOnly(() => HttpResponse.json(adminPayments()))),
  http.get(events, adminOnly(() => holidayStore.read((state) =>
    HttpResponse.json({ items: holidayEvents(state).map(adminEvent) } satisfies Schemas["AdminEvents"]),
  ))),
  http.get(events + "/:eventId", adminOnly(({ params }) => holidayStore.read((state) => {
    const event = holidayEvent(state, String(params.eventId));
    return event ? HttpResponse.json(adminEvent(event)) : problem(404, "EVENT_NOT_FOUND");
  }))),
  http.delete(events + "/:eventId", adminOnly(() => forbidden("공개 계정은 행사를 삭제할 수 없어요."))),
  http.post(runs, adminOnly(async ({ request }) => {
    const body = await requestObject(request);
    const preset = body?.preset;
    if (preset === "CUSTOM" && isInteger(body?.durationSeconds, 1, 600) && isInteger(body?.targetWaiting, 1)) {
      return forbidden("공개 계정은 트래픽 프리셋만 실행할 수 있어요.");
    }
    if (!body || Object.keys(body).length !== 1 || (preset !== "NORMAL" && preset !== "BUSY" && preset !== "OPENING")
      || !Object.hasOwn(trafficPresets, preset)) return problem(400, "INVALID_REQUEST");
    return holidayStore.update((state) => {
      if (currentTraffic(state)?.status === "RUNNING") return problem(409, "TRAFFIC_ALREADY_RUNNING");
      if (trafficCooldown(state)) return problem(429, "TRAFFIC_COOLDOWN");
      return HttpResponse.json(startTraffic(state, preset), { status: 201 });
    });
  })),
  http.get(runs + "/current", adminOnly(() => holidayStore.read((state) =>
    HttpResponse.json({ run: currentTraffic(state) ?? undefined, cooldownUntil: trafficCooldown(state) } satisfies Schemas["AdminTrafficStatus"]),
  ))),
  http.delete(runs + "/:runId", adminOnly(({ params }) => holidayStore.update((state) => {
    const run = currentTraffic(state);
    if (!run || run.id !== params.runId) return problem(404, "TRAFFIC_RUN_NOT_FOUND");
    if (run.status !== "RUNNING") return HttpResponse.json(run);
    state.traffic = { ...run, status: "STOPPED", endReason: "MANUAL", endsAt: new Date().toISOString(), remainingSeconds: 0 };
    return HttpResponse.json(state.traffic);
  }))),
];
