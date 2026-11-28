// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Badge, Button, Chip, Countdown, Modal, Panel, PhotoSlider, PriceTag, Sheet, Tabs, Toast } from "../src/common/ui";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("changes the lodging tab by button, keyboard and horizontal drag", () => {
  render(<Tabs label="숙소 상세" tabs={[
    { id: "info", label: "숙소 정보", content: "시설 소개" },
    { id: "reviews", label: "리뷰", content: "리뷰 목록" },
    { id: "checkin", label: "체크인", content: "오후 3시" },
  ]} />);
  fireEvent.click(screen.getByRole("tab", { name: "리뷰" }));
  expect(screen.getByRole("tabpanel").textContent).toBe("리뷰 목록");
  fireEvent.keyDown(screen.getByRole("tab", { name: "리뷰" }), { key: "ArrowLeft" });
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "숙소 정보" }));
  const panel = screen.getByRole("tabpanel");
  fireEvent.pointerDown(panel, { pointerId: 1, button: 0, clientX: 140, clientY: 30 });
  fireEvent.pointerUp(panel, { pointerId: 1, clientX: 40, clientY: 35 });
  expect(screen.getByRole("tabpanel").textContent).toBe("리뷰 목록");
});

it("keeps panel header and footer outside the scrolling body", () => {
  render(<Panel side="left" title="교통편 검색" footer={<Button>검색</Button>}>운행편</Panel>);
  const panel = screen.getByRole("complementary", { name: "교통편 검색" });
  const body = within(panel).getByText("운행편");
  expect(panel.dataset.side).toBe("left");
  expect(getComputedStyle(body).overflowY).toBe("auto");
  expect(body.contains(screen.getByRole("button", { name: "검색" }))).toBe(false);
  expect(body.contains(screen.getByRole("heading", { name: "교통편 검색" }))).toBe(false);
});

it("provides named modal and mobile sheet with keyboard dismissal", () => {
  const prototype = HTMLDialogElement.prototype;
  Object.defineProperties(prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
  const close = vi.fn();
  try {
    const modal = render(<Modal title="예약 취소" open onClose={close}>환불 안내</Modal>);
    fireEvent(screen.getByRole("dialog", { name: "예약 취소" }), new Event("cancel", { cancelable: true }));
    expect(close).toHaveBeenCalledOnce();
    modal.unmount();
    render(<Sheet title="숙소" open onClose={close}>목록</Sheet>);
    fireEvent.click(within(screen.getByRole("dialog", { name: "숙소" })).getByRole("button", { name: "닫기" }));
    expect(close).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    Reflect.deleteProperty(prototype, "showModal");
    Reflect.deleteProperty(prototype, "close");
  }
});

it("advances photos and shows a fallback for empty or failed images", () => {
  const { rerender } = render(<PhotoSlider photos={[
    { src: "/room.jpg", alt: "객실" }, { src: "/view.jpg", alt: "전망" },
  ]} />);
  expect(screen.getByRole("img", { name: "객실" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "다음 사진" }));
  fireEvent.error(screen.getByRole("img", { name: "전망" }));
  expect(screen.getByText("사진 없음")).toBeTruthy();
  rerender(<PhotoSlider photos={[]} />);
  expect(screen.getByText("사진 없음")).toBeTruthy();
});

it("renders price, booking and review labels and announces a toast", () => {
  render(<>
    <PriceTag amount={92_000} />
    <PriceTag amount={184_000} nights={2} />
    <Chip pressed>호텔</Chip>
    <Badge kind="CONFIRMED" /><Badge kind="PAYMENT_CHECKING" />
    <Badge kind="EXPIRED" /><Badge kind="CANCELLED" /><Badge kind="GENERATED_REVIEW" />
    <Toast>일정에 담았어요</Toast>
  </>);
  for (const text of ["1박 최저 ₩92,000~", "2박 총액 ₩184,000", "예약 완료", "결제 확인 중", "만료", "취소됨", "데모용 생성 리뷰"]) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  expect(screen.getByRole("button", { name: "호텔" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("status").textContent).toBe("일정에 담았어요");
});

it("uses the deadline and stays at zero after it expires", () => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const expire = vi.fn();
  render(<Countdown endsAt={3000} label="입장권 남은 시간" onExpire={expire} />);
  expect(screen.getByRole("timer").textContent).toBe("00:02");
  act(() => vi.advanceTimersByTime(3000));
  expect(screen.getByRole("timer").textContent).toBe("00:00");
  expect(expire).toHaveBeenCalledOnce();
});
