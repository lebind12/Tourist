import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "../common/design/tokens.css";
import "../common/design/fonts.css";
import { mockEnabled, startMocking } from "../mocks";
import { AdminApp } from "./AdminApp";
import "./admin.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing root element");
}

if (mockEnabled || import.meta.env.VITE_QUEUE_LOCAL_ADMIN !== "true") await startMocking();
createRoot(root).render(<BrowserRouter><AdminApp /></BrowserRouter>);
