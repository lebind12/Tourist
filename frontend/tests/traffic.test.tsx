// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import createClient from "openapi-fetch";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { Traffic } from "../src/admin/Traffic";
import { QueueMonitor } from "../src/admin/QueueMonitor";
import type { paths } from "../src/api/schema";

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

const run = {
  id: "demo-run", preset: "BUSY", status: "RUNNING", targetWaiting: 800, arrivalsPerSecond: 45,
  startedAt: new Date().toISOString(), endsAt: new Date(Date.now() + 60_000).toISOString(), remainingSeconds: 60,
};

function showTraffic(role: "OWNER" | "DEMO", code = "INVALID_REQUEST", status = 400) {
  const api = createClient<paths>({
    baseUrl: "http://127.0.0.1/api",
    fetch: async (request) => request.method === "GET"
      ? Response.json({ cooldownUntil: null })
      : Response.json({ code }, { status }),
  });
  const post = vi.spyOn(api, "POST");
  render(<MemoryRouter><Traffic api={api} role={role} connected /></MemoryRouter>);
  return post;
}

it("lets an owner submit bounded custom settings without a purchase option", async () => {
  const post = showTraffic("OWNER");
  const submit = await screen.findByRole("button", { name: "세부 설정으로 실행" });
  await waitFor(() => expect(submit.matches(":disabled")).toBe(false));
  fireEvent.change(screen.getByLabelText("지속 시간 (초)"), { target: { value: "5" } });
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(post).toHaveBeenCalledWith("/admin/traffic/runs", expect.objectContaining({
    body: { preset: "CUSTOM", durationSeconds: 5, targetWaiting: 300, arrivalsPerSecond: 15, abandonmentRate: 0.1 },
  }));
});

it("keeps custom settings disabled for a demo account and shows a conflict message", async () => {
  const post = showTraffic("DEMO", "TRAFFIC_ALREADY_RUNNING", 409);
  const controls = screen.getByRole("group", { name: "세부 설정" });
  expect(controls.hasAttribute("disabled")).toBe(true);
  const start = await screen.findByRole("button", { name: /^실행$/ });
  await waitFor(() => expect(start.matches(":disabled")).toBe(false));
  fireEvent.click(start);
  expect(post).toHaveBeenCalledWith("/admin/traffic/runs", expect.objectContaining({ body: { preset: "NORMAL" } }));
  expect((await screen.findByRole("alert")).textContent).toContain("이미 실행 중인 트래픽이 있어요");
});

it("starts the local holiday demonstration with BUSY even after a NORMAL run", async () => {
  vi.stubEnv("VITE_HOLIDAY_TRAFFIC_DEMO", "true");
  const previous = { ...run, preset: "NORMAL", status: "STOPPED", endReason: "MANUAL", remainingSeconds: 0 };
  const api = createClient<paths>({
    baseUrl: "http://127.0.0.1/api",
    fetch: async (request) => request.method === "GET"
      ? Response.json({ run: previous, cooldownUntil: null })
      : Response.json(run, { status: 201 }),
  });
  const post = vi.spyOn(api, "POST");
  render(<MemoryRouter><Traffic api={api} role="DEMO" connected /></MemoryRouter>);
  await screen.findByText("중지됨");
  expect(screen.getByRole("radio", { name: /혼잡/, checked: true })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /^실행$/ }));
  expect(post).toHaveBeenCalledWith("/admin/traffic/runs", expect.objectContaining({ body: { preset: "BUSY" } }));
});

it("refreshes after manual stop, retains the last preset, and shows the public cooldown", async () => {
  const cooldownUntil = new Date(Date.now() + 300_000).toISOString();
  const stopped = { ...run, status: "STOPPED", endReason: "MANUAL", remainingSeconds: 0 };
  let active = true;
  const api = createClient<paths>({
    baseUrl: "http://127.0.0.1/api",
    fetch: async (request) => {
      if (request.method === "DELETE") {
        active = false;
        return Response.json(stopped);
      }
      return Response.json(active ? { run, cooldownUntil: null } : { run: stopped, cooldownUntil });
    },
  });
  render(<MemoryRouter><Traffic api={api} role="DEMO" connected /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "중지" }));
  expect(await screen.findByText("중지됨")).toBeTruthy();
  expect(screen.getByRole("timer", { name: "재실행까지 남은 시간" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: /혼잡/, checked: true })).toBeTruthy();
  expect(screen.getByRole("button", { name: /^실행$/ }).matches(":disabled")).toBe(true);
});

it("shows a queue failure and sends the last preset after the short public cooldown", async () => {
  const failed = { ...run, status: "STOPPED", endReason: "FAILED", remainingSeconds: 0 };
  let cooldownUntil: string | null = new Date(Date.now() + 30_000).toISOString();
  let retried = false;
  const api = createClient<paths>({
    baseUrl: "http://127.0.0.1/api",
    fetch: async (request) => {
      if (request.method === "POST") {
        expect(await request.json()).toEqual({ preset: "BUSY" });
        retried = true;
        return Response.json(run, { status: 201 });
      }
      return Response.json({ run: retried ? run : failed, cooldownUntil });
    },
  });
  render(<MemoryRouter><Traffic api={api} role="DEMO" connected /></MemoryRouter>);
  expect(await screen.findByText("대기열 장애")).toBeTruthy();
  expect(screen.getByText(/30초 뒤 다시 시작할 수 있어요/)).toBeTruthy();
  expect(screen.getByRole("timer", { name: "재실행까지 남은 시간" })).toBeTruthy();
  const start = screen.getByRole("button", { name: /^실행$/ });
  expect(start.matches(":disabled")).toBe(true);
  cooldownUntil = null;
  await waitFor(() => expect(start.matches(":disabled")).toBe(false), { timeout: 2500 });
  fireEvent.click(start);
  expect(await screen.findByRole("heading", { name: "혼잡 프리셋 실행 중" })).toBeTruthy();
});

it.each([
  [409, "TRAFFIC_ALREADY_RUNNING", { run, cooldownUntil: null }, "이미 실행 중인 트래픽이 있어요."],
  [429, "TRAFFIC_COOLDOWN", { cooldownUntil: new Date(Date.now() + 30_000).toISOString() }, "다음 프리셋을 실행하기까지 잠시 기다려 주세요."],
] as const)("keeps %s visible after the immediate refresh changes the state", async (status, code, next, message) => {
  let snapshot: object = { cooldownUntil: null };
  const api = createClient<paths>({
    baseUrl: "http://127.0.0.1/api",
    fetch: async (request) => {
      if (request.method === "GET") return Response.json(snapshot);
      snapshot = next;
      return Response.json({ code }, { status });
    },
  });
  render(<MemoryRouter><Traffic api={api} role="DEMO" connected /></MemoryRouter>);
  const start = screen.getByRole("button", { name: /^실행$/ });
  await waitFor(() => expect(start.matches(":disabled")).toBe(false));
  fireEvent.click(start);
  await screen.findByRole("timer");
  expect(screen.getByRole("alert").textContent).toContain(message);
});

it("clears a past conflict when a subsequent poll observes a new run state", async () => {
  let snapshot: object = { cooldownUntil: null };
  const api = createClient<paths>({
    baseUrl: "http://127.0.0.1/api",
    fetch: async (request) => request.method === "GET"
      ? Response.json(snapshot)
      : Response.json({ code: "TRAFFIC_ALREADY_RUNNING" }, { status: 409 }),
  });
  render(<MemoryRouter><Traffic api={api} role="OWNER" connected /></MemoryRouter>);
  const start = screen.getByRole("button", { name: /^실행$/ });
  await waitFor(() => expect(start.matches(":disabled")).toBe(false));
  fireEvent.click(start);
  expect(await screen.findByRole("alert")).toBeTruthy();
  snapshot = { run: { ...run, status: "FINISHED", endReason: "FINISHED" }, cooldownUntil: null };
  expect(await screen.findByText("완료됨", {}, { timeout: 2500 })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each([false, true])("checks traffic state only when the monitor enables it (%s)", async (showTraffic) => {
  const fetch = vi.fn(async (request: Request) => request.url.endsWith("/admin/queue")
    ? Response.json({ code: "UPSTREAM_UNAVAILABLE" }, { status: 502 })
    : Response.json({ run, cooldownUntil: null }));
  const api = createClient<paths>({ baseUrl: "http://127.0.0.1/api", fetch });
  render(<QueueMonitor api={api} connected showTraffic={showTraffic} />);
  expect(await screen.findByText("정보를 불러오지 못했어요.")).toBeTruthy();
  if (showTraffic) {
    expect(await screen.findByText("혼잡 프리셋 실행 중")).toBeTruthy();
    expect(screen.getByRole("timer", { name: "트래픽 남은 시간" })).toBeTruthy();
  } else expect(screen.queryByRole("timer")).toBeNull();
  const paths = fetch.mock.calls.map(([request]) => new URL(request.url).pathname);
  expect(paths).toEqual(showTraffic ? ["/api/admin/queue", "/api/admin/traffic/runs/current"] : ["/api/admin/queue"]);
});
