import { atSeoul, daysBetween, isDate, isInteger, isString, shiftDate, type Schemas } from "./mock-http";

type Card = Schemas["LodgingCard"];
type Room = Omit<Schemas["LodgingRoom"], "totalPrice">;
type Property = Pick<Card, "id" | "name" | "type" | "point"> & {
  attractionId: string;
  rooms: Room[];
  photos: Schemas["LodgingPhoto"][];
  facilities: string[];
};
type PropertySeed = [id: string, name: string, longitude: number, latitude: number, type: Card["type"], price: number];

export const attractions = new Map([
  ["haeundae", [129.1604, 35.1587]],
  ["gamcheon", [129.0106, 35.0975]],
]);

const seeds: Record<string, PropertySeed[]> = {
  haeundae: [
    ["coast", "해운대 물결호텔", 129.15865, 35.1614, "HOTEL", 92000],
    ["coast-inn", "해운대 모래정원", 129.15865, 35.1614, "PENSION", 85000],
    ["coast-guest", "해변 작은집", 129.15865, 35.1614, "GUESTHOUSE", 61000],
    ["sunrise", "미포 해맞이 스테이", 129.1654, 35.1614, "HOTEL", 116000],
    ["dune", "동백 모래빛 호텔", 129.15275, 35.1602, "HOTEL", 138000],
    ["seaside", "모래곁 스테이", 129.16193, 35.16286, "MOTEL", 74000],
    ["ocean-road", "달빛길 펜션", 129.1726, 35.15625, "PENSION", 105000],
    ["lighthouse", "미포 등대집", 129.1694, 35.16002, "GUESTHOUSE", 68000],
    ["moonday", "달맞이 파도호텔", 129.17715, 35.15715, "HOTEL", 147000],
    ["dock", "물가 여관", 129.15465, 35.15765, "MOTEL", 62000],
    ["green", "푸른 동백집", 129.14982, 35.16435, "PENSION", 89000],
    ["blues", "해운대 블루도어", 129.15748, 35.16593, "GUESTHOUSE", 56000],
    ["port", "모래포구 호텔", 129.16392, 35.16898, "HOTEL", 111000],
    ["sea-sky", "해운대 하늘정원", 129.16823, 35.16642, "PENSION", 99000],
    ["night", "달밤 스테이", 129.16218, 35.17138, "MOTEL", 69000],
    ["wind", "동백 바람길", 129.14523, 35.15974, "GUESTHOUSE", 54000],
    ["sunny", "해안 햇살집", 129.17437, 35.16178, "PENSION", 94000],
    ["bridge", "수영 모래다리", 129.1374, 35.166, "MOTEL", 59000],
    ["park", "온천길 가든호텔", 129.16909, 35.17793, "HOTEL", 128000],
    ["cove", "푸른 포구 호텔", 129.17529, 35.17238, "HOTEL", 156000],
  ],
  gamcheon: [
    ["village-roof", "감천 지붕빛 스테이", 129.01075, 35.09855, "HOTEL", 76000],
    ["village-steps", "감천 계단집", 129.01075, 35.09855, "GUESTHOUSE", 49000],
    ["village-star", "바다별 게스트하우스", 129.00753, 35.09702, "GUESTHOUSE", 57000],
    ["village-sunset", "감천 노을모텔", 129.01332, 35.09655, "MOTEL", 63000],
    ["village-blue", "푸른 골목 펜션", 129.01117, 35.10243, "PENSION", 88000],
    ["village-cloud", "하늘구름 호텔", 129.00455, 35.09543, "HOTEL", 99000],
    ["village-harbor", "감천항 봄집", 129.01521, 35.09093, "PENSION", 91000],
  ],
};

const photoNames: Record<Card["type"], string[]> = {
  HOTEL: ["twin", "upholstered", "textiles"],
  MOTEL: ["simple", "textiles"],
  PENSION: ["wood", "rustic"],
  GUESTHOUSE: ["bunk", "simple"],
};
const baseRoom: Record<Card["type"], string> = {
  HOTEL: "디럭스 트윈", MOTEL: "스탠더드 더블", PENSION: "스탠더드 더블", GUESTHOUSE: "개인 더블룸",
};
export const properties = Object.entries(seeds).flatMap(([attractionId, rows]) =>
  rows.map(([id, name, lng, lat, type, price], i): Property => ({
    attractionId, id, name: name + " (가상)", type, point: [lng, lat],
    rooms: [
      { id: "basic", name: baseRoom[type], capacity: 2, nightlyPrice: price },
      { id: "view", name: attractionId === "haeundae" ? "오션뷰 더블" : "마을뷰 더블", capacity: 2, nightlyPrice: price + 24000 },
      { id: "family", name: "패밀리룸", capacity: 8, nightlyPrice: price + 44000 },
    ],
    photos: i % 5 === 2 ? [] : photoNames[type].map((file, index) => ({
      url: "/lodging/" + file + ".webp", alt: "객실 예시 " + (index + 1),
    })),
    facilities: type === "GUESTHOUSE" ? ["Wi-Fi", "공용 주방"] : ["Wi-Fi", "주차"],
  })),
);

export const propertiesById = new Map(properties.map((property) => [property.id, property]));

export function distanceMeters([x1, y1]: number[], [x2, y2]: number[]) {
  const rad = Math.PI / 180;
  const a = Math.sin((y2 - y1) * rad / 2) ** 2
    + Math.cos(y1 * rad) * Math.cos(y2 * rad) * Math.sin((x2 - x1) * rad / 2) ** 2;
  return Math.round(12_742_000 * Math.asin(Math.min(1, Math.sqrt(a))));
}

export type StayDates = { checkIn?: string; checkOut?: string; guests: number };

export function stayDates(query: URLSearchParams): StayDates | null {
  const checkIn = query.get("checkIn");
  const checkOut = query.get("checkOut");
  const guests = Number(query.get("guests") ?? 1);
  if (!isInteger(guests, 1, 8)) return null;
  if (checkIn === null && checkOut === null) return { guests };
  if (!isDate(checkIn) || !isDate(checkOut) || checkIn >= checkOut) return null;
  return { checkIn, checkOut, guests };
}

export function propertyCard(property: Property, center: number[], dates: StayDates): Card {
  const { id, name, type, point, photos, rooms } = property;
  const eligible = rooms.filter((room) => room.capacity >= dates.guests);
  const nightlyPrice = eligible.length ? Math.min(...eligible.map((room) => room.nightlyPrice)) : 0;
  const nights = dates.checkIn && dates.checkOut ? daysBetween(dates.checkIn, dates.checkOut) : null;
  return {
    id, name, type, point, distanceMeters: distanceMeters(point, center), nightlyPrice, nights,
    totalPrice: nights === null || !eligible.length ? null : nightlyPrice * nights, photo: photos[0] ?? null,
  };
}

export function propertyDetail(property: Property, dates: StayDates, center?: number[]): Schemas["LodgingDetail"] {
  const card = propertyCard(property, attractions.get(property.attractionId) ?? property.point, dates);
  return {
    ...card, distanceMeters: center && distanceMeters(property.point, center), photos: property.photos, facilities: property.facilities,
    description: property.attractionId === "haeundae"
      ? "해운대 해수욕장 가까이에 있는 가상 숙소입니다." : "감천문화마을 가까이에 있는 가상 숙소입니다.",
    rooms: property.rooms.filter((room) => room.capacity >= dates.guests).map((room) => ({
      ...room, totalPrice: card.nights === null ? null : card.nights * room.nightlyPrice,
    })),
    checkIn: {
      from: "15:00", checkOutBy: "11:00", instructions: "프런트에서 예약 번호를 보여 주세요.",
      parking: property.facilities.includes("주차") ? "건물 내 주차 가능" : "건물 내 주차 공간 없음",
    },
    cancellationSummary: "체크인 7일 전까지 전액 환불",
  };
}

export function lodgingSelection(body: Record<string, unknown> | null): Schemas["LodgingSelection"] | null {
  if (!body || Object.keys(body).length !== 5) return null;
  const { lodgingId, roomId, checkIn, checkOut, guests } = body;
  if (!isString(lodgingId) || !isString(roomId) || !isDate(checkIn) || !isDate(checkOut)
    || checkIn >= checkOut || !isInteger(guests, 1, 8)) return null;
  const room = propertiesById.get(lodgingId)?.rooms.find((candidate) => candidate.id === roomId);
  if (!room || room.capacity < guests) return null;
  return { lodgingId, roomId, checkIn, checkOut, guests };
}

export function roomOffer(selection: Schemas["LodgingSelection"]) {
  const property = propertiesById.get(selection.lodgingId);
  const room = property?.rooms.find((candidate) => candidate.id === selection.roomId);
  if (!property || !room) throw new Error("Mock lodging selection was not validated");
  const nights = daysBetween(selection.checkIn, selection.checkOut);
  return {
    title: property.name, detail: room.name, price: room.nightlyPrice * nights, point: property.point,
    startsAt: atSeoul(selection.checkIn, "15:00"), endsAt: atSeoul(selection.checkOut, "11:00"),
  };
}

export const demoRoomSoldOut = (selection: Schemas["LodgingSelection"]) =>
  selection.lodgingId === "coast" && selection.roomId === "basic";

export function lodgingAlternatives(selection: Schemas["LodgingSelection"]): Schemas["LodgingAlternatives"] {
  const property = propertiesById.get(selection.lodgingId);
  if (!property) return { items: [] };
  const sameRoom = property.rooms.find((room) => room.id !== selection.roomId && room.capacity >= selection.guests
    && !demoRoomSoldOut({ ...selection, roomId: room.id }));
  const originalPrice = roomOffer(selection).price;
  const nearbyRooms = properties.filter((other) => other.attractionId === property.attractionId && other.id !== property.id)
    .flatMap((other) => other.rooms.filter((room) => room.capacity >= selection.guests
      && !demoRoomSoldOut({ ...selection, lodgingId: other.id, roomId: room.id }))
      .map((room) => ({
        selection: { ...selection, lodgingId: other.id, roomId: room.id },
        distance: distanceMeters(property.point, other.point),
        priceGap: Math.abs(room.nightlyPrice * daysBetween(selection.checkIn, selection.checkOut) - originalPrice),
      }))).filter(({ priceGap }) => priceGap * 10 <= originalPrice * 3);
  const near = nearbyRooms.filter((candidate) => candidate.distance <= 1000);
  const nearby = (near.length ? near : nearbyRooms).sort((a, b) =>
    a.priceGap - b.priceGap
      || a.distance - b.distance)[0];
  function option(step: Schemas["LodgingAlternative"]["step"], next: Schemas["LodgingSelection"]): Schemas["LodgingAlternative"] {
    const { title, detail, price, point } = roomOffer(next);
    return { step, selection: next, title, detail, point, totalPrice: price };
  }
  const items = [];
  if (sameRoom) items.push(option("SAME_PROPERTY", { ...selection, roomId: sameRoom.id }));
  if (nearby) items.push(option("NEARBY_PROPERTY", nearby.selection));
  items.push(option("OTHER_DATE", {
    ...selection, checkIn: shiftDate(selection.checkIn, 1), checkOut: shiftDate(selection.checkOut, 1),
  }));
  return { items };
}
