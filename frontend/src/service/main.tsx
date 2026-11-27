import { createRoot } from "react-dom/client";
import { startMocking } from "../mocks";
import { ServiceRoutes } from "./routes";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing root element");
}

await startMocking();
createRoot(root).render(<ServiceRoutes />);
