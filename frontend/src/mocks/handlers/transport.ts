import { http, HttpResponse } from "msw";
import { transportCheckoutHandlers } from "./transport-checkout";
import { isDate, isInteger, problem, requestObject, type Schemas } from "./mock-http";
import { ordinaryTrip, stops, stopsById, timetable, transportAlternatives, transportRoute, transportSelection } from "./transport-state";

const path = "*/api/transport";

export const transportHandlers = [
  ...transportCheckoutHandlers,
  http.get(path + "/stops", ({ request }) => {
    const params = new URL(request.url).searchParams;
    const raw = params.get("q") ?? "";
    const mode = params.get("mode");
    if ([...raw].length > 100 || /\p{Cc}/u.test(raw) || mode !== null && mode !== "RAIL" && mode !== "BUS") {
      return problem(400, "INVALID_SEARCH");
    }
    const query = raw.trim().replace(/\s/g, "").toLowerCase();
    const items = stops.filter((stop) => (!mode || stop.mode === mode)
      && (stop.name.replace(/\s/g, "").toLowerCase().includes(query) || stop.id.includes(query))).slice(0, 8);
    return HttpResponse.json({ items } satisfies Schemas["TransportStops"]);
  }),
  http.get(path + "/trips", ({ request }) => {
    const query = new URL(request.url).searchParams;
    const from = query.get("from");
    const to = query.get("to");
    const date = query.get("date");
    const passengers = Number(query.get("passengers"));
    if (!from || !to || from === to || !stopsById.has(from) || !stopsById.has(to)
      || !isDate(date) || !isInteger(passengers, 1, 8)) return problem(400, "INVALID_SEARCH");
    const items = timetable.filter((row) => row.from === from && row.to === to)
      .map((row) => ordinaryTrip(row, date));
    return HttpResponse.json({ items } satisfies Schemas["TransportTrips"]);
  }),
  http.get(path + "/routes/:routeId", ({ params }) => {
    const route = transportRoute(String(params.routeId));
    return route ? HttpResponse.json(route) : problem(404, "ROUTE_NOT_FOUND");
  }),
  http.post(path + "/alternatives", async ({ request }) => {
    const selection = transportSelection(await requestObject(request));
    return selection ? HttpResponse.json(transportAlternatives(selection)) : problem(400, "INVALID_SELECTION");
  }),
];
