import { http, HttpResponse } from "msw";

import type { components } from "../../api/schema";

const systemPing = { status: "ok", service: "booking" } satisfies components["schemas"]["SystemPing"];

export const systemHandlers = [
  http.get("*/api/system/ping", () => HttpResponse.json(systemPing)),
];
