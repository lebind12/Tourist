import { setupWorker } from "msw/browser";
import { memberAuthHandlers } from "./handlers/member-auth";
import { systemHandlers } from "./handlers/system";

export const worker = setupWorker(...systemHandlers, ...memberAuthHandlers);
