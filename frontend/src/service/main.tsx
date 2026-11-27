import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createApiClient } from "../api/client";
import { startMocking } from "../mocks";

const api = createApiClient();

function App() {
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    const request = new AbortController();

    async function loadPing() {
      try {
        const { data } = await api.GET("/system/ping", { signal: request.signal });
        if (!request.signal.aborted) {
          setMessage(data ? `${data.service}: ${data.status}` : "서비스 상태를 확인할 수 없습니다.");
        }
      } catch {
        if (!request.signal.aborted) {
          setMessage("서비스 상태를 확인할 수 없습니다.");
        }
      }
    }

    void loadPing();
    return () => request.abort();
  }, []);

  return <>
    <h1>Tourist</h1>
    {message && <p role="status">{message}</p>}
  </>;
}

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing root element");
}

await startMocking();
createRoot(root).render(<App />);
