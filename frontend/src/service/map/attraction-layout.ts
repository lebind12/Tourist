import type { MapPin, Point } from "./model";

export type TourPin = Extract<MapPin, { kind: "tour" }>;
export type ScreenRect = { left: number; top: number; right: number; bottom: number };
type ScreenPoint = { x: number; y: number };
type Frame = { width: number; height: number };
type AttractionGroup = { representative: TourPin; members: TourPin[]; width: number; offset: ScreenPoint };
type Candidate = { pin: TourPin; position: ScreenPoint; original: ScreenRect; box?: ScreenRect; offset: ScreenPoint };

export const attractionLabelHeight = 44;
const attractionMarkerLimit = 20;
const gap = 4;

function overlap(a: ScreenRect, b: ScreenRect) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function distanceSquared(a: ScreenPoint, b: ScreenPoint) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

function clearLabel(original: ScreenRect, frame: Frame, reserved: ScreenRect[], selected: boolean) {
  const blockers = reserved.filter((rect) => overlap(original, rect));
  if (!blockers.length) return original;

  let best: ScreenRect | undefined;
  let distance = 120 ** 2;
  const consider = (x: number, y: number) => {
    const shifted = { left: original.left + x, right: original.right + x, top: original.top + y, bottom: original.bottom + y };
    const squared = x * x + y * y;
    if (squared >= distance || shifted.left < 0 || shifted.top < 0
      || shifted.right > frame.width || shifted.bottom > frame.height || reserved.some((other) => overlap(shifted, other))) return;
    distance = squared;
    best = shifted;
  };
  for (const rect of blockers) {
    consider(rect.left - original.right, 0);
    consider(rect.right - original.left, 0);
    consider(0, rect.top - original.bottom);
    consider(0, rect.bottom - original.top);
  }
  if (best || !selected) return best;

  distance = Infinity;
  const horizontal = [0, -original.left, frame.width - original.right];
  const vertical = [0, -original.top, frame.height - original.bottom];
  for (const rect of reserved) {
    horizontal.push(rect.left - original.right, rect.right - original.left);
    vertical.push(rect.top - original.bottom, rect.bottom - original.top);
  }
  for (const x of horizontal) {
    for (const y of vertical) consider(x, y);
  }
  return best;
}

export function layoutAttractions(pins: TourPin[], project: (point: Point) => ScreenPoint,
  frame: Frame, reserved: ScreenRect[]): AttractionGroup[] {
  const width = frame.width <= 720 ? 92 : 132;
  const halfWidth = width / 2;
  const halfHeight = attractionLabelHeight / 2;
  const candidates: Candidate[] = [];
  for (const pin of pins) {
    const position = project(pin.point);
    const { x, y } = position;
    if (x < 0 || x >= frame.width || y < 0 || y >= frame.height) continue;
    const centerX = Math.max(halfWidth + gap, Math.min(x, frame.width - halfWidth - gap));
    const labelY = pin.routeTarget ? y - 39 : y;
    const centerY = Math.max(halfHeight + gap, Math.min(labelY, frame.height - halfHeight - gap));
    const original = { left: centerX - halfWidth - gap, right: centerX + halfWidth + gap,
      top: centerY - halfHeight - gap, bottom: centerY + halfHeight + gap };
    const box = clearLabel(original, frame, reserved, pin.selected === true);
    candidates.push({ pin, position, original, box, offset: {
      x: centerX - x + (box ? box.left - original.left : 0),
      y: centerY - y + (box ? box.top - original.top : 0),
    } });
  }

  const placed: { candidate: Candidate; box: ScreenRect; group: AttractionGroup }[] = [];
  const representatives = new Set<Candidate>();
  let eligible = candidates.flatMap((candidate) =>
    candidate.box ? [{ candidate, box: candidate.box, nearest: Infinity }] : []);
  while (eligible.length && placed.length < attractionMarkerLimit) {
    const chosen = eligible.find((entry) => entry.candidate.pin.selected)
      ?? (placed.length ? undefined : eligible.find((entry) => entry.box === entry.candidate.original))
      ?? eligible.reduce((best, entry) => entry.nearest > best.nearest ? entry : best);
    const { candidate, box } = chosen;
    const { pin, offset, position } = candidate;
    representatives.add(candidate);
    placed.push({ candidate, box, group: { representative: pin, members: [pin], width, offset } });
    eligible = eligible.filter((entry) => !overlap(entry.box, box) && !overlap(entry.candidate.original, box));
    for (const entry of eligible) {
      entry.nearest = Math.min(entry.nearest, distanceSquared(entry.candidate.position, position));
    }
  }

  const full = placed.length === attractionMarkerLimit;
  for (const candidate of candidates) {
    if (representatives.has(candidate)) continue;
    let nearest: AttractionGroup | undefined;
    let minDistance = Infinity;
    for (const other of placed) {
      if ((!full || !candidate.box) && !overlap(candidate.original, other.box)
        && !(candidate.box && overlap(candidate.box, other.box))) continue;
      const distance = distanceSquared(candidate.position, other.candidate.position);
      if (distance < minDistance) {
        minDistance = distance;
        nearest = other.group;
      }
    }
    nearest?.members.push(candidate.pin);
  }
  return placed.map(({ group }) => group);
}
