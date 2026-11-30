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

it("spreads at most twenty buttons across the map and keeps each displayed area's places reachable", () => {
  const frame = { width: 1440, height: 900 };
  const dense = Array.from({ length: 25 }, (_, index) =>
    pin(index + 1, 78 + (index % 5) * 145, 36 + Math.floor(index / 5) * 60));
  const west = pin(26, 30, 770);
  const east = pin(27, 1410, 770);
  const selected = { ...pin(28, 1200, 600), selected: true };
  const pins = [...dense, west, east, selected];
  const groups = layoutAttractions(pins, project, frame, []);

  expect(groups).toHaveLength(20);
  expect(groups.map(({ representative }) => representative)).toEqual(expect.arrayContaining([west, east, selected]));
  expect(groups.flatMap(({ members }) => members.map(({ id }) => id)).sort())
    .toEqual(pins.map(({ id }) => id).sort());
});

it("keeps isolated edge places reachable by moving their labels clear of controls", () => {
  const frame = { width: 390, height: 844 };
  const beach = pin(12599, 134, 111);
  const village = pin(5781, 292, 12);
  const search = { left: 12, top: 71, right: 378, bottom: 117 };
  const account = { left: 256, top: 17, right: 378, bottom: 62 };
  const groups = layoutAttractions([beach, village], project, frame, [search, account]);

  expect(groups.map(({ representative }) => representative)).toEqual(expect.arrayContaining([beach, village]));
  for (const { representative, offset, width } of groups) {
    const [x, y] = representative.point;
    const left = x + offset.x - width / 2;
    const top = y + offset.y - 22;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(0);
    for (const box of [search, account]) {
      expect(left + width <= box.left || left >= box.right || top + 44 <= box.top || top >= box.bottom).toBe(true);
    }
  }
});

it("places the selected route landmark in the nearest free corner when crossing controls cover both axes", () => {
  const selected = { ...pin(897, 195, 439), selected: true, routeTarget: true };
  const controls = [
    { left: 137, top: 0, right: 252, bottom: 844 },
    { left: 0, top: 365, right: 390, bottom: 450 },
  ];
  const groups = layoutAttractions([selected], project, { width: 390, height: 844 }, controls);
  expect(groups).toHaveLength(1);
  const [{ representative, offset, width }] = groups;
  expect(representative.point).toEqual(selected.point);
  const left = selected.point[0] + offset.x - width / 2;
  const top = selected.point[1] + offset.y - 22;
  for (const box of controls) {
    expect(left + width <= box.left || left >= box.right || top + 44 <= box.top || top >= box.bottom).toBe(true);
  }
});
