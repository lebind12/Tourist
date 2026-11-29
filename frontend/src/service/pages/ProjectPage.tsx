import { useEffect, useRef, useState, type CSSProperties, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from "react";
import { Link } from "react-router";
import { createApiClient } from "../../api/client";
import type { components } from "../../api/schema";

type Schemas = components["schemas"];
type Hit = Schemas["ProjectRagHit"];
type Statement = Schemas["ProjectRagStatement"];
type Turn = Schemas["ProjectRagTurn"];
type ChatResponse = Schemas["ProjectRagChatResponse"];
export type ChatExchange = {
  question: string;
  response: ChatResponse;
};
type ProjectChatProps = {
  exchanges: ChatExchange[];
  setExchanges: Dispatch<SetStateAction<ChatExchange[]>>;
};

const api = createApiClient();
const frame: CSSProperties = {
  maxWidth: "46rem",
  margin: "clamp(1.5rem, 6vw, 4rem) auto",
  padding: "0 0.75rem",
  color: "#1a2938",
  fontFamily: "system-ui, sans-serif",
  lineHeight: 1.65,
  overflowWrap: "anywhere",
  wordBreak: "keep-all",
};
const inputStyle: CSSProperties = {
  boxSizing: "border-box",
  width: "100%",
  padding: "0.65rem 0.8rem",
  border: "1px solid #7b8b99",
  borderRadius: "0.375rem",
  color: "inherit",
  font: "inherit",
};
const actionStyle: CSSProperties = {
  padding: "0.45rem 1rem",
  border: "1px solid #234962",
  borderRadius: "0.375rem",
  font: "inherit",
  color: "#153b55",
  background: "#f1f6fb",
};
const documentList: CSSProperties = { listStyle: "none", padding: 0 };
const documentItem: CSSProperties = { borderTop: "1px solid #c9d7e2", padding: "0.75rem 0" };
const mockMode = import.meta.env.MODE !== "production" && import.meta.env.DEV && import.meta.env.VITE_USE_MOCK === "true";
const exampleQuestions = ["이 프로젝트는 어떤 기술을 사용했어요?", "큐 설계는 어떻게 했어요?"];

export function ProjectShell({ children }: { children: ReactNode }) {
  return <div style={frame}>{children}</div>;
}

export function projectRequestError(response?: Response) {
  if (response?.status === 429) {
    const seconds = Number(response.headers.get("Retry-After"));
    return seconds > 0 && Number.isFinite(seconds)
      ? `요청이 많아요. ${seconds}초 뒤 다시 시도해 주세요.`
      : "요청이 많아요. 잠시 후 다시 시도해 주세요.";
  }
  if (response?.status === 422) return "입력 내용을 확인해 주세요.";
  return "문서 검색에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.";
}

function SourceLink({ hit }: { hit: Hit }) {
  return (
    <Link to={hit.url} target="_blank" rel="noopener noreferrer" style={{ color: "#184d75" }}>
      {hit.title} / {hit.heading}
    </Link>
  );
}

function HitList({ hits }: { hits: Hit[] }) {
  return (
    <ul style={documentList}>
      {hits.map((hit) => (
        <li key={hit.id} style={documentItem}>
          <SourceLink hit={hit} />
          <p style={{ margin: "0.25rem 0 0" }}>{hit.excerpt}</p>
        </li>
      ))}
    </ul>
  );
}

function ProjectSearch() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Hit[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const current = useRef<AbortController>(null);
  useEffect(() => () => current.current?.abort(), []);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;

    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    setPending(true);
    setError(undefined);
    setResults(undefined);

    try {
      const { data, response } = await api.POST("/project/search", {
        body: { query: trimmed },
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      if (data) setResults(data.hits);
      else setError(projectRequestError(response));
    } catch {
      if (!request.signal.aborted) setError(projectRequestError());
    } finally {
      if (!request.signal.aborted) setPending(false);
    }
  }

  return (
    <>
      <form onSubmit={(event) => void search(event)}>
        <label htmlFor="project-query">검색어</label>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <input id="project-query" name="query" type="search" maxLength={1000}
            placeholder="예: 기술 스택, 큐 설계" value={query}
            onChange={(event) => setQuery(event.target.value)} style={{ ...inputStyle, minWidth: 0 }} />
          <button type="submit" disabled={!query.trim()}
            style={{ ...actionStyle, flexShrink: 0, opacity: query.trim() ? 1 : 0.55 }}>검색</button>
        </div>
      </form>
      <p role="status">
        {pending ? "문서를 찾고 있어요." : results?.length === 0
          ? "일치하는 문서가 없어요. 다른 검색어를 입력해 보세요."
          : results ? `문서 구절 ${results.length}건` : ""}
      </p>
      {error && <p role="alert">{error}</p>}
      {results && results.length > 0 && <HitList hits={results} />}
    </>
  );
}

function citedStatements(response: ChatResponse): Statement[] {
  if (response.state !== "answered") return [];
  const ids = new Set(response.hits.map((hit) => hit.id));
  return response.statements.filter(({ sourceIds }) =>
    sourceIds.length > 0 && sourceIds.every((id) => ids.has(id)));
}

function ChatAnswer({ response }: { response: ChatResponse }) {
  const statements = citedStatements(response);
  const sources = new Map(response.hits.map((hit) => [hit.id, hit]));
  return (
    <>
      {response.state === "answered" && response.coverage === "partial" && (
        <p>질문의 일부만 문서에서 확인했어요.</p>
      )}
      {statements.map(({ text, sourceIds }, index) => (
        <p key={index}>
          {text}
          {Array.from(new Set(sourceIds)).map((id) => {
            const source = sources.get(id);
            return source ? <small key={id} style={{ display: "block" }}><SourceLink hit={source} /></small> : null;
          })}
        </p>
      ))}
      {response.state === "unavailable" && <p>지금은 답변을 생성할 수 없어요.</p>}
      {response.state !== "unavailable" && statements.length === 0 && <p>이 질문에 답할 근거를 찾지 못했어요.</p>}
      {response.hits.length > 0 && (
        <details open={statements.length === 0}>
          <summary>찾은 문서 {response.hits.length}건</summary>
          <HitList hits={response.hits} />
        </details>
      )}
    </>
  );
}

function ProjectChat({ exchanges, setExchanges }: ProjectChatProps) {
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState<string>();
  const canAsk = !pending && Boolean(question.trim());
  const current = useRef<AbortController>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => current.current?.abort(), []);

  function reset() {
    current.current?.abort();
    current.current = null;
    setExchanges([]);
    setQuestion("");
    setPending(undefined);
    setError(undefined);
  }

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || current.current) return;

    const request = new AbortController();
    current.current = request;
    const history = exchanges.flatMap(({ question: priorQuestion, response }) => {
      const turns: Turn[] = [{ role: "user", text: priorQuestion }];
      const answer = citedStatements(response).map((statement) => statement.text).join("\n");
      if (answer) turns.push({ role: "assistant", text: Array.from(answer).slice(0, 1000).join("") });
      return turns;
    }).slice(-6);
    setPending(trimmed);
    setQuestion("");
    setError(undefined);

    try {
      const { data, response } = await api.POST("/project/chat", {
        body: { question: trimmed, history },
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      if (data) setExchanges((previous) => [...previous, { question: trimmed, response: data }]);
      else {
        setQuestion(trimmed);
        setError(projectRequestError(response));
      }
    } catch {
      if (!request.signal.aborted) {
        setQuestion(trimmed);
        setError(projectRequestError());
      }
    } finally {
      if (!request.signal.aborted) {
        current.current = null;
        setPending(undefined);
      }
    }
  }

  return (
    <>
      {mockMode && <p>목업 모드에서는 예시 질문에 미리 준비한 답변을 보여줘요.</p>}
      <div role="log" aria-label="프로젝트 대화">
        {exchanges.map((exchange, index) => (
          <div key={index} style={documentItem}>
            <p style={{ marginTop: 0 }}><strong>{exchange.question}</strong></p>
            <ChatAnswer response={exchange.response} />
          </div>
        ))}
      </div>
      {pending && <p><strong>{pending}</strong></p>}
      <p role="status">{pending ? "문서에서 근거를 찾고 있어요." : ""}</p>
      {error && <p role="alert">{error}</p>}
      <form onSubmit={(event) => void ask(event)}>
        <label htmlFor="project-question">질문</label>
        <textarea ref={input} id="project-question" name="question" rows={2} maxLength={1000}
          placeholder="예: 명절에 접속자가 몰리면 어떻게 처리해?"
          value={question} onChange={(event) => setQuestion(event.target.value)}
          disabled={Boolean(pending)} style={{ ...inputStyle, display: "block", resize: "vertical" }} />
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.75rem" }}>
          <button type="submit" disabled={!canAsk}
            style={{ ...actionStyle, opacity: canAsk ? 1 : 0.55 }}>질문 보내기</button>
          <button type="button" onClick={reset} style={actionStyle}>새 대화</button>
        </div>
      </form>
      <div role="group" aria-label="예시 질문"
        style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.75rem" }}>
        {exampleQuestions.map((example) => (
          <button key={example} type="button" disabled={Boolean(pending)} style={actionStyle} onClick={() => {
            setQuestion(example);
            input.current?.focus();
          }}>{example}</button>
        ))}
      </div>
    </>
  );
}

export function ProjectPage({ exchanges, setExchanges }: ProjectChatProps) {
  const [mode, setMode] = useState<"search" | "chat">("search");
  return (
    <ProjectShell>
      <h1 style={{ lineHeight: 1.2, fontSize: "clamp(1.7rem, 5vw, 2.4rem)", marginBottom: "0.65rem" }}>Tourist 프로젝트 문서</h1>
      <p style={{ marginTop: 0 }}>기획, 설계, 개발 기록을 검색하거나 프로젝트에 대해 질문하세요.</p>
      <div role="group" aria-label="문서 찾는 방법" style={{ display: "flex", gap: "0.5rem", margin: "1.4rem 0" }}>
        <button type="button" aria-pressed={mode === "search"} onClick={() => setMode("search")}
          style={{ ...actionStyle, fontWeight: mode === "search" ? 700 : undefined }}>문서 검색</button>
        <button type="button" aria-pressed={mode === "chat"} onClick={() => setMode("chat")}
          style={{ ...actionStyle, fontWeight: mode === "chat" ? 700 : undefined }}>프로젝트 질문</button>
      </div>
      <div hidden={mode !== "search"}><ProjectSearch /></div>
      <div hidden={mode !== "chat"}><ProjectChat exchanges={exchanges} setExchanges={setExchanges} /></div>
    </ProjectShell>
  );
}
