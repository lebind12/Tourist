import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "../common/design/tokens.css";
import "../common/design/fonts.css";
import "../common/ui/ui.css";
import { mockEnabled, startMocking } from "../mocks";
import { HolidayApp } from "./HolidayApp";
import "./holiday.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing root element");
}

if (mockEnabled) await startMocking();
const app = createRoot(root);
let visit = 0;
let reloading = false;
const render = () => app.render(<HolidayApp key={visit++} />);
const reset = () => { if (!reloading) flushSync(render); };
window.addEventListener("popstate", reset);
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  if (mockEnabled) {
    reloading = true;
    flushSync(() => app.unmount());
    window.location.reload();
  } else reset();
});
render();
