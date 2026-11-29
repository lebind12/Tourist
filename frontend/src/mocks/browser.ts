import { http, HttpResponse } from "msw";
import { setupWorker } from "msw/browser";
import { memberAuthHandlers } from "./handlers/member-auth";
import { projectRagHandlers } from "./handlers/project-rag";
import { systemHandlers } from "./handlers/system";
import { cartHandlers, notificationHandlers } from "./handlers/cart";
import { lodgingHandlers } from "./handlers/lodging";
import { transportHandlers } from "./handlers/transport";
import { holidayHandlers } from "./handlers/holiday";
import { supportHandlers } from "./handlers/support";
import { tourHandlers } from "./handlers/tour";
import { adminHandlers } from "./handlers/admin";
import { supportTraceHandlers } from "./handlers/support-trace";
import { usesMockSupport } from "./index";

const refreshFailureHandlers = import.meta.env.VITE_MOCK_REFRESH_503 === "true"
  ? [http.post("*/api/member/auth/refresh", () => new HttpResponse(null, { status: 503 }))]
  : [];

const fullMocks = import.meta.env.VITE_USE_MOCK === "true";

export const worker = setupWorker(
  ...(fullMocks ? [
    ...refreshFailureHandlers, ...systemHandlers, ...memberAuthHandlers, ...projectRagHandlers,
    ...tourHandlers, ...lodgingHandlers, ...cartHandlers, ...transportHandlers, ...notificationHandlers, ...holidayHandlers,
  ] : []),
  ...(usesMockSupport ? [...supportHandlers, ...adminHandlers, ...supportTraceHandlers] : []),
);
