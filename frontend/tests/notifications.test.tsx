// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { Notifications } from "../src/service/ui/Notifications";

vi.mock("../src/common/auth/client", () => ({
  createAuthedClient: () => ({
    GET: async () => ({ data: { unreadCount: 1, items: [{
      id: "notice-1", kind: "PAYMENT", title: "예약이 확정됐어요", body: "상세에서 확인하세요.",
      createdAt: "2027-01-10T10:00:00+09:00", read: false,
    }] } }),
    PUT: async () => ({ response: new Response(null, { status: 503 }) }),
  }),
}));

afterEach(cleanup);

it("retains the notification list and unread count when saving read status fails", async () => {
  render(<MemoryRouter><Notifications memberId="member-1" revision={0} onGuest={() => {}} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "알림 1개 읽지 않음" }));
  fireEvent.click(screen.getByRole("button", { name: "모두 읽음" }));
  expect((await screen.findByRole("alert")).textContent).toContain("읽음 상태를 저장하지 못했어요");
  expect(screen.getByText("예약이 확정됐어요")).toBeTruthy();
  expect(screen.getByRole("button", { name: "알림 1개 읽지 않음" })).toBeTruthy();
});
