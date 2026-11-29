// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import createClient from "openapi-fetch";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { Traffic } from "../src/admin/Traffic";
import type { paths } from "../src/api/schema";

afterEach(cleanup);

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
  showTraffic("DEMO", "TRAFFIC_ALREADY_RUNNING", 409);
  const controls = screen.getByRole("group", { name: "세부 설정" });
  expect(controls.hasAttribute("disabled")).toBe(true);
  const start = await screen.findByRole("button", { name: /^실행$/ });
  await waitFor(() => expect(start.matches(":disabled")).toBe(false));
  fireEvent.click(start);
  expect((await screen.findByRole("alert")).textContent).toContain("이미 실행 중인 트래픽이 있어요");
});
