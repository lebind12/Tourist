// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Notifications } from "../src/service/ui/Notifications";

const getFeed = vi.hoisted(() => vi.fn());
const markRead = vi.hoisted(() => vi.fn());
const feed = { unreadCount: 1, items: [{
  id: "notice-1", kind: "PAYMENT", title: "예약이 확정됐어요", body: "상세에서 확인하세요.",
  createdAt: "2027-01-10T10:00:00+09:00", read: false,
}] };

vi.mock("../src/common/auth/client", () => ({
  createAuthedClient: () => ({
    GET: getFeed,
    PUT: markRead,
  }),
}));

beforeEach(() => {
  getFeed.mockReset().mockResolvedValue({ data: feed });
  markRead.mockReset().mockResolvedValue({ response: new Response(null, { status: 503 }) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("retains the notification list and unread count when saving read status fails", async () => {
  render(<MemoryRouter><Notifications memberId="member-1" revision={0} onGuest={() => {}} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "알림 1개 읽지 않음" }));
  fireEvent.click(screen.getByRole("button", { name: "모두 읽음" }));
  expect((await screen.findByRole("alert")).textContent).toContain("읽음 상태를 저장하지 못했어요");
  expect(screen.getByText("예약이 확정됐어요")).toBeTruthy();
  expect(screen.getByRole("button", { name: "알림 1개 읽지 않음" })).toBeTruthy();
});

it("refreshes unread notices after 30 seconds and stops polling on unmount", async () => {
  vi.useFakeTimers();
  getFeed.mockResolvedValueOnce({ data: { items: [], unreadCount: 0 } });
  const view = render(<MemoryRouter><Notifications memberId="member-1" revision={0} onGuest={() => {}} /></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(29_999); });
  expect(getFeed).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(getFeed).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: "알림 1개 읽지 않음" })).toBeTruthy();
  view.unmount();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(getFeed).toHaveBeenCalledTimes(2);
});

it("keeps older unread notifications in the count after opening a visible notification", async () => {
  getFeed.mockResolvedValue({ data: { ...feed, unreadCount: 52,
    items: [{ ...feed.items[0], reservationId: "R-1" }] } });
  markRead.mockResolvedValue({ response: new Response(null, { status: 204 }) });
  render(<MemoryRouter><Notifications memberId="member-1" revision={0} onGuest={() => {}} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "알림 52개 읽지 않음" }));
  fireEvent.click(screen.getByRole("link", { name: /예약이 확정됐어요/ }));
  expect(await screen.findByRole("button", { name: "알림 51개 읽지 않음" })).toBeTruthy();
});
