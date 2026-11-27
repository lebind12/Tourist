import { useEffect, useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router";
import { createApiClient } from "../api/client";
import { App } from "./App";
import { LoginPage } from "./pages/LoginPage";
import { MePage } from "./pages/MePage";
import { SignupPage } from "./pages/SignupPage";

const api = createApiClient();

function HomePage() {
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

export function ServiceRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<App />}>
          <Route index element={<HomePage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="signup" element={<SignupPage />} />
          <Route path="me" element={<MePage />} />
          <Route path="*" element={<HomePage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
