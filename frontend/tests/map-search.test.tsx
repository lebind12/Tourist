// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AttractionSearch } from "../src/service/map/AttractionSearch";
import { searchAttractions } from "../src/service/map/api";
import type { Attraction } from "../src/service/map/model";

vi.mock("../src/service/map/api", () => ({
  attractionRecommendations: vi.fn(async () => []),
  errorMessage: vi.fn(),
  searchAttractions: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
});

function deferredSuggestions() {
  let resolve!: (items: Attraction[]) => void;
  const promise = new Promise<Attraction[]>((done) => { resolve = done; });
  return { promise, resolve };
}

it("keeps Korean edits while a selected name resolves and discards out-of-order suggestions", async () => {
  vi.useFakeTimers();
  const place = (id: number, name: string): Attraction => ({ id, name, contentType: "12", lat: 35.1, lng: 129 });
  const stale = deferredSuggestions();
  const fresh = deferredSuggestions();
  vi.mocked(searchAttractions).mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
  const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(180); });
  const choose = vi.fn();
  const { rerender } = render(<AttractionSearch navigationKey="first" name="해운대" onChoose={choose} />);
  const input = screen.getByRole<HTMLInputElement>("searchbox");
  fireEvent.change(input, { target: { value: "부산" } });
  await tick();
  rerender(<AttractionSearch navigationKey="first" name="해운대해수욕장" onChoose={choose} />);
  expect(input.value).toBe("부산");
  fireEvent.change(input, { target: { value: "" } });
  expect(input.value).toBe("");
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: "감천" } });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  await tick();
  expect(searchAttractions).toHaveBeenCalledTimes(1);
  fireEvent.compositionEnd(input);
  await tick();
  await act(async () => { fresh.resolve([place(2, "감천문화마을")]); });
  await act(async () => { stale.resolve([place(3, "부산시민공원")]); });
  expect(screen.queryByRole("button", { name: "부산시민공원" })).toBeNull();
  expect(screen.getByRole("button", { name: "감천문화마을" })).toBeTruthy();
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(choose).toHaveBeenCalledWith(place(2, "감천문화마을"));
  rerender(<AttractionSearch navigationKey="second" name="감천문화마을" onChoose={choose} />);
  expect(input.value).toBe("감천문화마을");
  rerender(<AttractionSearch navigationKey="first" name="해운대해수욕장" onChoose={choose} />);
  expect(input.value).toBe("해운대해수욕장");
});
