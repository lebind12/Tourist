import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { createApiClient } from "../../api/client";
import type { components } from "../../api/schema";
import { ProjectShell, projectRequestError } from "./ProjectPage";

const api = createApiClient();
type Source = components["schemas"]["ProjectRagSourceResponse"];
type SourceQuery = { path: string; version: string; section: string };
type SourceState =
  | { state: "loading" }
  | { state: "ready"; source: Source }
  | { state: "changed"; latestUrl: string }
  | { state: "error"; message: string };

function SourceDocument({ path, version, section }: SourceQuery) {
  const [result, setResult] = useState<SourceState>({ state: "loading" });

  useEffect(() => {
    const request = new AbortController();
    async function loadSource() {
      try {
        const { data, error, response } = await api.GET("/project/source", {
          params: { query: { path, version, section } },
          signal: request.signal,
        });
        if (request.signal.aborted) return;
        if (data) setResult({ state: "ready", source: data });
        else if (response.status === 409 && error && "latestUrl" in error) {
          setResult({ state: "changed", latestUrl: error.latestUrl });
        } else {
          setResult({
            state: "error",
            message: response.status === 404
              ? "이 출처는 더 이상 공개되지 않아요."
              : projectRequestError(response),
          });
        }
      } catch {
        if (!request.signal.aborted) setResult({ state: "error", message: projectRequestError() });
      }
    }

    void loadSource();
    return () => request.abort();
  }, [path, version, section]);

  if (result.state === "ready") {
    return (
      <article>
        <h1>{result.source.title}</h1>
        <p style={{ color: "#405772" }}>{path}</p>
        {result.source.sections.map(({ id, heading, text }) => (
          <section key={id} aria-labelledby={`section-${id}`}
            ref={id === section ? (element) => element?.scrollIntoView({ block: "nearest" }) : undefined}
            style={id === section ? {
              padding: "0.75rem 1rem",
              background: "#f1f6fb",
              borderLeft: "0.25rem solid #234962",
            } : undefined}>
            <h2 id={`section-${id}`} aria-current={id === section ? "location" : undefined}>{heading}</h2>
            <p style={{ whiteSpace: "pre-wrap" }}>{text}</p>
          </section>
        ))}
      </article>
    );
  }
  return (
    <>
      <h1>프로젝트 출처</h1>
      {result.state === "loading" && <p role="status">출처를 불러오고 있어요.</p>}
      {result.state === "changed" && (
        <>
          <p role="status">이 문서가 인용된 뒤 수정됐어요.</p>
          <Link to={result.latestUrl}>최신 문서 열기</Link>
        </>
      )}
      {result.state === "error" && <p role="alert">{result.message}</p>}
    </>
  );
}

export function ProjectSourcePage() {
  const [params] = useSearchParams();
  const path = params.get("path") ?? "";
  const version = params.get("version") ?? "";
  const section = params.get("section") ?? "";
  return (
    <ProjectShell>
      <Link to="/project">프로젝트 문서로 돌아가기</Link>
      {path.trim() && version.trim() && section.trim()
        ? <SourceDocument key={JSON.stringify([path, version, section])} {...{ path, version, section }} />
        : <><h1>프로젝트 출처</h1><p role="alert">출처 링크의 주소를 확인해 주세요.</p></>}
    </ProjectShell>
  );
}
