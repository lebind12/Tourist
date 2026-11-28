// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { sharedMockState } from "../src/mocks/handlers/shared-mock-state";

afterEach(() => localStorage.clear());

it("reads the latest stored update from a newly opened instance", async () => {
  const original = sharedMockState("persistence", 2, () => ({ value: 0 }));
  const second = sharedMockState("persistence", 2, () => ({ value: 0 }));
  await original.update((state) => { state.value = 1; });
  expect(second.read(({ value }) => value)).toBe(1);
});

it.each(["{bad", '{"revision":4,"state":null}', '{"revision":1,"version":1,"state":{"value":8}}'])("initializes an invalid snapshot %s", async (previous) => {
  const key = "tourist-mock-recovery-v2";
  localStorage.setItem(key, previous);
  const store = sharedMockState("recovery", 2, () => ({ value: 0 }));
  expect(store.read(({ value }) => value)).toBe(0);
  await store.update((state) => { state.value++; });
  expect(JSON.parse(localStorage.getItem(key) ?? "").state).toEqual({ value: 1 });
});
