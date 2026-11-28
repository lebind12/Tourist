import { http, HttpResponse } from "msw";
import { setupWorker } from "msw/browser";
import { memberAuthHandlers } from "./handlers/member-auth";
import { systemHandlers } from "./handlers/system";
import { cartHandlers } from "./handlers/cart";
import { lodgingHandlers } from "./handlers/lodging";
import { transportHandlers } from "./handlers/transport";
import { holidayHandlers } from "./handlers/holiday";
import { supportHandlers } from "./handlers/support";
import { tourHandlers } from "./handlers/tour";
import { adminHandlers } from "./handlers/admin";
import { supportTraceHandlers } from "./handlers/support-trace";

const refreshFailureHandlers = import.meta.env.VITE_MOCK_REFRESH_503 === "true"
  ? [http.post("*/api/member/auth/refresh", () => new HttpResponse(null, { status: 503 }))]
  : [];

export const worker = setupWorker(
  ...refreshFailureHandlers, ...systemHandlers, ...memberAuthHandlers,
  ...tourHandlers, ...lodgingHandlers, ...transportHandlers, ...cartHandlers,
  ...holidayHandlers, ...supportHandlers, ...adminHandlers, ...supportTraceHandlers,
);
