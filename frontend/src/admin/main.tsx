import { createRoot } from "react-dom/client";

function App() {
  return <h1>Tourist 관리</h1>;
}

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing root element");
}

createRoot(root).render(<App />);
