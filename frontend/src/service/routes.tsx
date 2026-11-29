import { useEffect, useState } from "react";
import { BrowserRouter, Link, Route, Routes } from "react-router";
import { createApiClient } from "../api/client";
import { App } from "./App";
import { LoginPage } from "./pages/LoginPage";
import { MePage } from "./pages/MePage";
import { ProjectPage, type ChatExchange } from "./pages/ProjectPage";
import { ProjectSourcePage } from "./pages/ProjectSourcePage";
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
    <p><Link to="/project">프로젝트 문서 검색과 질문</Link></p>
    {message && <p role="status">{message}</p>}
  </>;
}

export function ServiceRoutes() {
  const [projectExchanges, setProjectExchanges] = useState<ChatExchange[]>([]);

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<App />}>
          <Route index element={<HomePage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="signup" element={<SignupPage />} />
          <Route path="me" element={<MePage />} />
          <Route path="project" element={<ProjectPage exchanges={projectExchanges} setExchanges={setProjectExchanges} />} />
          <Route path="project/source" element={<ProjectSourcePage />} />
          <Route path="*" element={<HomePage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
