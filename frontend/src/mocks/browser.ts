import { http, HttpResponse } from "msw";
import { setupWorker } from "msw/browser";
import { memberAuthHandlers } from "./handlers/member-auth";
import { projectRagHandlers } from "./handlers/project-rag";
import { systemHandlers } from "./handlers/system";

const refreshFailureHandlers = import.meta.env.VITE_MOCK_REFRESH_503 === "true"
  ? [http.post("*/api/member/auth/refresh", () => new HttpResponse(null, { status: 503 }))]
  : [];

export const worker = setupWorker(...refreshFailureHandlers, ...systemHandlers, ...memberAuthHandlers, ...projectRagHandlers);
