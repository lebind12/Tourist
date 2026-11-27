import { createRoot } from "react-dom/client";
import { startMocking } from "../mocks";

function App() {
  return <h1>명절 예매</h1>;
}

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing root element");
}

await startMocking();
createRoot(root).render(<App />);
