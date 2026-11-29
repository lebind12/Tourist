// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { requestData, useBookingData } from "../src/service/bookings/data";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("updates the waiting message at 30 seconds, then checks less often until the reservation arrives", async () => {
  vi.useFakeTimers();
  const load = vi.fn<() => Promise<string>>().mockImplementation(async () => requestData({
    error: { code: "RESERVATION_SYNCING" }, response: new Response(null, { status: 409 }),
  }, "불러오지 못했어요"));
  const { result, unmount } = renderHook(() => useBookingData(load, 30_000));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(result.current.result).toMatchObject({ message: "예약 내역을 반영하고 있어요. 잠시 뒤 자동으로 갱신돼요." });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(result.current.result).toMatchObject({
    message: "반영이 늦어지고 있어요. 잠시 뒤 다시 확인하거나 고객센터에 문의해 주세요.",
  });
  expect(load).toHaveBeenCalledTimes(2);

  load.mockResolvedValue("예약 완료");
  await act(async () => { await vi.advanceTimersByTimeAsync(59_999); });
  expect(load).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(result.current.result).toEqual({ state: "ready", data: "예약 완료" });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(load).toHaveBeenCalledTimes(4);
  unmount();
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(load).toHaveBeenCalledTimes(4);
});

it("starts a fresh waiting period when the member retries", async () => {
  vi.useFakeTimers();
  const load = vi.fn<() => Promise<string>>().mockImplementation(async () => requestData({
    error: { code: "RESERVATION_SYNCING" }, response: new Response(null, { status: 409 }),
  }, "불러오지 못했어요"));
  const { result } = renderHook(() => useBookingData(load, 30_000));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(result.current.result).toMatchObject({ message: expect.stringContaining("반영이 늦어지고 있어요") });

  await act(async () => { result.current.retry(); });
  expect(result.current.result).toMatchObject({ message: "예약 내역을 반영하고 있어요. 잠시 뒤 자동으로 갱신돼요." });
  expect(load).toHaveBeenCalledTimes(3);
  await act(async () => { await vi.advanceTimersByTimeAsync(29_999); });
  expect(load).toHaveBeenCalledTimes(3);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(load).toHaveBeenCalledTimes(4);
  expect(result.current.result).toMatchObject({ message: expect.stringContaining("반영이 늦어지고 있어요") });
});
