import { atSeoul, isDate, isInteger, isString, shiftDate, type Schemas } from "./mock-http";
import { holidayEventForTrip } from "./holiday-calendar";
import routeShapes from "../../../../collector/sample/route_shapes.geojson?raw";

type Grade = Schemas["TransportGrade"];
type Trip = Schemas["TransportTrip"];
type Selection = Schemas["TransportSelection"];

export const stops: Schemas["TransportStop"][] = [
  { id: "seoul", name: "서울역", mode: "RAIL", point: [126.969468, 37.557863] },
  { id: "gwangmyeong", name: "광명역", mode: "RAIL", point: [126.8845, 37.4162] },
  { id: "daejeon", name: "대전역", mode: "RAIL", point: [127.434, 36.3325] },
  { id: "dongdaegu", name: "동대구역", mode: "RAIL", point: [128.6283, 35.8795] },
  { id: "busan", name: "부산역", mode: "RAIL", point: [129.042895, 35.115242] },
  { id: "yongsan", name: "용산역", mode: "RAIL", point: [126.9645, 37.5299] },
  { id: "gwangju", name: "광주송정역", mode: "RAIL", point: [126.7907, 35.1376] },
  { id: "yeosu", name: "여수엑스포역", mode: "RAIL", point: [127.7488, 34.7527] },
  { id: "express", name: "서울고속버스터미널", mode: "BUS", point: [127.005055, 37.50646] },
  { id: "nopo", name: "부산종합버스터미널", mode: "BUS", point: [129.095747, 35.283374] },
];

export const stopsById = new Map(stops.map((stop) => [stop.id, stop]));

type Timetable = { id: string; from: string; to: string; vehicle: string; leave: string; arrive: string; fare: number; seats: number };

export const timetable: Timetable[] = [
  { id: "ktx-101", from: "seoul", to: "busan", vehicle: "KTX", leave: "08:00", arrive: "10:41", fare: 59800, seats: 8 },
  { id: "ktx-107", from: "seoul", to: "busan", vehicle: "KTX", leave: "09:35", arrive: "12:18", fare: 59800, seats: 6 },
  { id: "ktx-112", from: "seoul", to: "busan", vehicle: "KTX", leave: "11:00", arrive: "13:44", fare: 59800, seats: 4 },
  { id: "ktx-134", from: "busan", to: "seoul", vehicle: "KTX", leave: "15:20", arrive: "18:01", fare: 59800, seats: 8 },
  { id: "ktx-142", from: "busan", to: "seoul", vehicle: "KTX", leave: "17:45", arrive: "20:28", fare: 59800, seats: 6 },
  { id: "ktx-103", from: "gwangmyeong", to: "busan", vehicle: "KTX", leave: "08:21", arrive: "10:41", fare: 57700, seats: 8 },
  { id: "ktx-111", from: "gwangmyeong", to: "busan", vehicle: "KTX", leave: "09:56", arrive: "12:18", fare: 57700, seats: 6 },
  { id: "ktx-105", from: "daejeon", to: "busan", vehicle: "KTX", leave: "08:58", arrive: "10:41", fare: 36200, seats: 8 },
  { id: "ktx-109", from: "dongdaegu", to: "busan", vehicle: "KTX", leave: "09:59", arrive: "10:41", fare: 17100, seats: 8 },
  { id: "ktx-421", from: "yongsan", to: "gwangju", vehicle: "KTX", leave: "08:19", arrive: "10:08", fare: 46800, seats: 8 },
  { id: "ktx-509", from: "yongsan", to: "yeosu", vehicle: "KTX", leave: "13:47", arrive: "16:42", fare: 47200, seats: 8 },
  { id: "bus-181", from: "express", to: "nopo", vehicle: "고속버스", leave: "08:20", arrive: "12:20", fare: 39000, seats: 12 },
  { id: "bus-301", from: "express", to: "nopo", vehicle: "고속버스", leave: "10:20", arrive: "14:20", fare: 39700, seats: 10 },
  { id: "bus-292", from: "nopo", to: "express", vehicle: "고속버스", leave: "15:20", arrive: "19:20", fare: 39000, seats: 12 },
  { id: "bus-296", from: "nopo", to: "express", vehicle: "고속버스", leave: "17:45", arrive: "21:45", fare: 39000, seats: 10 },
];

const schedule = new Map(timetable.map((row) => [row.id, row]));
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const routeId = ({ from, to }: Pick<Timetable, "from" | "to">) => from + "-" + to;

export function scheduledTrip(row: Timetable, date: string): Trip {
  const mode = stopsById.get(row.from)!.mode;
  return {
    id: row.id, routeId: routeId(row), vehicle: row.vehicle, mode, from: row.from, to: row.to,
    departureAt: atSeoul(date, row.leave), arrivalAt: atSeoul(date, row.arrive),
    minutes: minutes(row.arrive) - minutes(row.leave),
    grades: mode === "RAIL"
      ? [
        { code: "STANDARD", name: "일반실", fare: row.fare, remaining: row.seats },
        { code: "FIRST", name: "특실", fare: row.fare + 18000, remaining: 3 },
      ]
      : [{ code: "FIRST", name: "우등", fare: row.fare, remaining: row.seats }],
  };
}

export function ordinaryTrip(row: Timetable, date: string): Trip {
  const trip = scheduledTrip(row, date);
  const holidayEventId = holidayEventForTrip(row.id, date);
  if (holidayEventId) {
    return { ...trip, holidayEventId, grades: trip.grades.map((grade) => ({ ...grade, remaining: 0 })) };
  }
  return trip;
}

type Route = Schemas["TransportRoute"];
type SampleShape = {
  geometry: Route["geometry"];
  properties: { kind: "rail" | "bus"; from_station: string; to_station: string; approximate: boolean };
};
const { features } = JSON.parse(routeShapes) as { features: SampleShape[] };
const sourceStopIds = new Map([
  ["NAT010000", "seoul"], ["NAT014445", "busan"], ["NAEK010", "express"], ["NAEK700", "nopo"],
]);
const routes = new Map<string, Route>();
const reverseRailRoutes = new Map<string, Route>();
for (const { properties, geometry } of features) {
  const from = sourceStopIds.get(properties.from_station);
  const to = sourceStopIds.get(properties.to_station);
  const { approximate } = properties;
  if (!from || !to || approximate && geometry.coordinates.length === 2) continue;
  const id = routeId({ from, to });
  const route = { id, approximate, geometry };
  routes.set(id, route);
  if (properties.kind === "rail") reverseRailRoutes.set(routeId({ from: to, to: from }), route);
}

export function transportRoute(id: string): Route | undefined {
  const direct = routes.get(id);
  if (direct) return direct;
  const reverse = reverseRailRoutes.get(id);
  if (!reverse) return;
  return { ...reverse, id, geometry: { ...reverse.geometry, coordinates: [...reverse.geometry.coordinates].reverse() } };
}

const isGrade = (value: unknown): value is Grade["code"] => value === "STANDARD" || value === "FIRST";

export function transportSelection(body: Record<string, unknown> | null): Selection | null {
  if (!body || Object.keys(body).length !== 4) return null;
  const { tripId, date, grade, passengers } = body;
  if (!isString(tripId) || !isDate(date) || !isGrade(grade) || !isInteger(passengers, 1, 8)) return null;
  const row = schedule.get(tripId);
  if (!row || !scheduledTrip(row, date).grades.some(({ code }) => code === grade)) return null;
  return { tripId, date, grade, passengers };
}

export function tripOffer(selection: Selection) {
  const row = schedule.get(selection.tripId);
  if (!row) throw new Error("Mock transport selection was not validated");
  const trip = ordinaryTrip(row, selection.date);
  const grade = trip.grades.find(({ code }) => code === selection.grade);
  if (!grade) throw new Error("Mock transport grade was not validated");
  return {
    title: row.vehicle + " " + stopsById.get(row.from)!.name + " → " + stopsById.get(row.to)!.name,
    detail: row.leave + " · " + grade.name,
    price: grade.fare * selection.passengers, routeId: trip.routeId, remaining: grade.remaining,
    startsAt: trip.departureAt, endsAt: trip.arrivalAt,
  };
}

export const demoTrainSoldOut = (selection: Selection) => selection.tripId === "ktx-101" && selection.grade === "STANDARD";

export function transportAlternatives(selection: Selection): Schemas["TransportAlternatives"] {
  const row = schedule.get(selection.tripId);
  if (!row) return { items: [] };
  const departure = minutes(row.leave);
  const sameRoute = timetable.filter((candidate) => candidate.id !== row.id && routeId(candidate) === routeId(row));
  const southbound = stopsById.get(row.from)!.point[1] > stopsById.get(row.to)!.point[1];
  const alternateModes = row.vehicle === "KTX"
    ? (southbound ? ["express-nopo"] : ["nopo-express"])
    : (southbound ? ["seoul-busan"] : ["busan-seoul"]);
  const otherRoute = timetable.filter((candidate) => alternateModes.includes(routeId(candidate)));

  function availability(candidates: Timetable[]): Selection | undefined {
    const ordered = [...candidates].sort((a, b) =>
      Math.abs(minutes(a.leave) - departure) - Math.abs(minutes(b.leave) - departure));
    for (const candidate of ordered) {
      const options = ordinaryTrip(candidate, selection.date).grades.filter(({ code }) =>
        !demoTrainSoldOut({ ...selection, tripId: candidate.id, grade: code }));
      const grade = options.find((grade) => grade.code === selection.grade && grade.remaining >= selection.passengers)
        ?? options.find((grade) => grade.remaining >= selection.passengers);
      if (grade) return { ...selection, tripId: candidate.id, grade: grade.code };
    }
  }

  function option(step: Schemas["TransportAlternative"]["step"], next: Selection): Schemas["TransportAlternative"] {
    const { title, detail, price, routeId } = tripOffer(next);
    return { step, selection: next, title, detail, totalPrice: price, routeId };
  }

  const nearby = availability(sameRoute);
  const other = availability(otherRoute);
  const nextDay = { ...selection, date: shiftDate(selection.date, 1) };
  const items = [];
  if (nearby) items.push(option("NEARBY_TIME", nearby));
  if (other) items.push(option("OTHER_ROUTE", other));
  if (tripOffer(nextDay).remaining >= selection.passengers) items.push(option("OTHER_DATE", nextDay));
  return { items };
}
