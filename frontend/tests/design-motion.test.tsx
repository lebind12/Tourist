// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { cartAnimation, cartMotion, immediateTransition, panelSpring, prefersReducedMotion } from "../src/common/design/motion";
import { Panel, Sheet } from "../src/common/ui";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each([true, false])("selects immediate or animated motion with media preference %s", (matches) => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches, addEventListener() {}, removeEventListener() {} })));
  const modal = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
  try {
    render(<><Panel side="left" title="교통">운행편</Panel><Sheet title="숙소" open onClose={() => {}}>목록</Sheet></>);
    const expectation = matches ? "instant" : "animated";
    expect(screen.getByRole("complementary", { hidden: true }).getAttribute("data-motion")).toBe(expectation);
    expect(screen.getByRole("dialog").getAttribute("data-motion")).toBe(expectation);
    expect(prefersReducedMotion()).toBe(matches);
    expect(cartAnimation(matches)).toBe(matches ? null : cartMotion);
    expect(immediateTransition.duration).toBe(0);
  } finally {
    cleanup();
    for (const name of ["showModal", "close"]) {
      if (modal[name]) Object.defineProperty(HTMLDialogElement.prototype, name, modal[name]);
      else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
    }
  }
});

it("preserves the approved map panel, photo and cart motion values", () => {
  const tokens = readFileSync("src/common/design/tokens.css", "utf8");

  expect(tokens).toMatch(/--panel-width:\s*420px/);
  expect(tokens).toMatch(/--photo-ratio:\s*16\s*\/\s*9/);
  expect(panelSpring).toEqual({ type: "spring", stiffness: 335, damping: 35, mass: 0.87 });
  expect(cartMotion).toMatchObject({
    entry: { stiffness: 470, damping: 29, mass: 0.84 }, flightSeconds: 0.68,
    recoil: { stiffness: 430, damping: 16, mass: 0.67 }, pressPx: 9, reboundPx: 13,
  });
});

it("moves focus to the panel title on entry and closes from the keyboard", () => {
  const close = vi.fn();
  const { rerender } = render(<Panel title="숙소 목록" side="right" onClose={close} focusKey="list"><button>보기</button></Panel>);
  const panel = screen.getByRole("complementary", { name: "숙소 목록" });
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "숙소 목록" }));
  fireEvent.keyDown(panel, { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
  rerender(<Panel title="숙소 상세" side="right" onClose={close} focusKey="detail"><button>담기</button></Panel>);
  expect(screen.getByRole("complementary", { name: "숙소 상세" })).toBe(panel);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "숙소 상세" }));
});
