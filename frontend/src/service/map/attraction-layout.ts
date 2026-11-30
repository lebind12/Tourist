import type { MapPin, Point } from "./model";

export type TourPin = Extract<MapPin, { kind: "tour" }>;
export type ScreenRect = { left: number; top: number; right: number; bottom: number };
type ScreenPoint = { x: number; y: number };
type Frame = { width: number; height: number };
type AttractionGroup = { representative: TourPin; members: TourPin[]; width: number; offset: ScreenPoint };
type Candidate = { pin: TourPin; position: ScreenPoint; box: ScreenRect; offset: ScreenPoint };

export const attractionLabelHeight = 44;
const gap = 4;

function overlap(a: ScreenRect, b: ScreenRect) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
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
    const centerY = Math.max(halfHeight + gap, Math.min(y, frame.height - halfHeight - gap));
    candidates.push({ pin, position, offset: { x: centerX - x, y: centerY - y },
      box: { left: centerX - halfWidth - gap, right: centerX + halfWidth + gap,
        top: centerY - halfHeight - gap, bottom: centerY + halfHeight + gap } });
  }

  const placed: { candidate: Candidate; group: AttractionGroup }[] = [];
  const remaining: Candidate[] = [];
  for (const candidate of candidates) {
    if (reserved.some((rect) => overlap(candidate.box, rect)) || placed.some((other) => overlap(candidate.box, other.candidate.box))) {
      remaining.push(candidate);
    } else {
      const { pin, offset } = candidate;
      placed.push({ candidate, group: { representative: pin, members: [pin], width, offset } });
    }
  }

  for (const candidate of remaining) {
    let nearest: AttractionGroup | undefined;
    let minDistance = Infinity;
    for (const other of placed) {
      if (!overlap(candidate.box, other.candidate.box)) continue;
      const dx = candidate.position.x - other.candidate.position.x;
      const dy = candidate.position.y - other.candidate.position.y;
      const distance = dx * dx + dy * dy;
      if (distance < minDistance) {
        minDistance = distance;
        nearest = other.group;
      }
    }
    nearest?.members.push(candidate.pin);
  }
  return placed.map(({ group }) => group);
}
