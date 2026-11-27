import { useState, useSyncExternalStore, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import type { components } from "../../api/schema";
import { authSession } from "../../common/auth/session";

type AuthResponse = {
  data?: components["schemas"]["MemberAuthSession"];
  error?: components["schemas"]["MemberProblem"];
};
type ProblemCode = components["schemas"]["MemberProblem"]["code"];

export const authErrorMessages: Record<ProblemCode, string> = {
  VALIDATION_FAILED: "이메일, 비밀번호, 이름을 다시 확인해 주세요.",
  EMAIL_TAKEN: "이미 가입된 이메일이에요.",
  INVALID_CREDENTIALS: "이메일 또는 비밀번호가 맞지 않아요.",
  INVALID_REFRESH: "세션이 만료됐어요. 다시 로그인해 주세요.",
  REFRESH_REUSED: "세션이 종료됐어요. 다시 로그인해 주세요.",
  INVALID_TOKEN: "세션이 만료됐어요. 다시 로그인해 주세요.",
};

type Props =
  | { mode: "login"; submit: (form: FormData) => Promise<AuthResponse>; startTrial: () => Promise<AuthResponse> }
  | { mode: "signup"; submit: (form: FormData) => Promise<AuthResponse> };

export function AuthForm(props: Props) {
  const navigate = useNavigate();
  const restoring = useSyncExternalStore(authSession.subscribe, authSession.isRestoring);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const signup = props.mode === "signup";
  const title = signup ? "회원가입" : "로그인";

  async function authenticate(action: () => Promise<AuthResponse>) {
    setBusy(true);
    setError(undefined);
    const fallback = "요청을 처리하지 못했어요. 다시 시도해 주세요.";
    try {
      const { data, error: problem } = await action();
      if (data) {
        authSession.setSession(data);
        navigate("/me", { replace: true });
      } else {
        setError(problem ? authErrorMessages[problem.code] ?? fallback : fallback);
      }
    } catch {
      setError(fallback);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void authenticate(() => props.submit(form));
  }

  return (
    <>
      <h1>{title}</h1>
      <form onSubmit={onSubmit}>
        <p><label>이메일 <input name="email" type="email" autoComplete="email" required /></label></p>
        <p><label>비밀번호 <input name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} required /></label></p>
        {signup && <p><label>이름 <input name="displayName" autoComplete="name" required /></label></p>}
        <button type="submit" disabled={busy || restoring}>{title}</button>
      </form>
      {props.mode === "login" && <p><button type="button" disabled={busy || restoring}
        onClick={() => void authenticate(props.startTrial)}>체험 계정으로 시작</button></p>}
      {error && <p role="alert">{error}</p>}
      <p>{signup ? <Link to="/login">로그인</Link> : <Link to="/signup">회원가입</Link>}</p>
    </>
  );
}
