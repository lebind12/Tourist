import { setupWorker } from "msw/browser";
import { systemHandlers } from "./handlers/system";

export const worker = setupWorker(...systemHandlers);
