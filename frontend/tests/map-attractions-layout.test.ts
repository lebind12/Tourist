import { expect, it } from "vitest";
import { layoutAttractions, type TourPin } from "../src/service/map/attraction-layout";

const pin = (id: number, x: number, y: number): TourPin =>
  ({ id: "tour-" + id, kind: "tour", attractionId: id, label: "장소 " + id, point: [x, y] });
const frame = { width: 480, height: 320 };
const project = ([x, y]: [number, number]) => ({ x, y });

it("keeps real representative coordinates, merges colliding labels and removes offscreen points", () => {
  const west = pin(1, 70, 140);
  const nearWest = pin(2, 99, 150);
  const east = pin(3, 397, 161);
  const offscreen = pin(4, 481, 161);
  const result = layoutAttractions([west, nearWest, east, offscreen], project, frame, []);
  expect(result.map(({ representative, members }) => [representative, members])).toEqual([
    [west, [west, nearWest]], [east, [east]],
  ]);
  expect(layoutAttractions([], project, frame, [])).toEqual([]);
});

it("separates a group once its projected labels have room and honors reserved controls", () => {
  const a = pin(1, 100, 155);
  const b = pin(2, 150, 161);
  const reserved = { left: 10, top: 124, right: 70, bottom: 184 };
  expect(layoutAttractions([a, b], project, frame, [reserved]).map(({ representative, members }) =>
    [representative, members])).toEqual([[b, [b, a]]]);
  expect(layoutAttractions([a, b], ([x, y]) => ({ x: x * 3 - 180, y }), frame, [])).toHaveLength(2);
});
