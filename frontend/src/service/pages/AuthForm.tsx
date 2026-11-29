import { ArrowRight } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { createApiClient } from "../../api/client";
import type { components } from "../../api/schema";
import { authSession } from "../../common/auth/session";
import { Button } from "../../common/ui";
import { useSessionStatus } from "../session";

type ProblemCode = components["schemas"]["MemberProblem"]["code"];

export const authErrorMessages: Record<ProblemCode, string> = {
  VALIDATION_FAILED: "이메일, 비밀번호, 이름을 다시 확인해 주세요.",
  EMAIL_TAKEN: "이미 가입된 이메일이에요.",
  INVALID_CREDENTIALS: "이메일 또는 비밀번호가 맞지 않아요.",
  INVALID_REFRESH: "세션이 만료됐어요. 다시 로그인해 주세요.",
  REFRESH_REUSED: "세션이 종료됐어요. 다시 로그인해 주세요.",
  INVALID_TOKEN: "세션이 만료됐어요. 다시 로그인해 주세요.",
};
export const authFallback = "요청을 처리하지 못했어요. 다시 시도해 주세요.";
const api = createApiClient();

export function AuthForm({ onSuccess, signupState, signInOnly = false }: {
  onSuccess: () => void; signupState?: { returnTo: string }; signInOnly?: boolean;
}) {
  const restoring = useSessionStatus() === "restoring";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function authenticate(type: "trial" | "login", fields?: FormData) {
    setError("");
    setBusy(true);
    try {
      const { data, error: problem } = type === "trial"
        ? await api.POST("/member/auth/trial")
        : await api.POST("/member/auth/login", { body: {
          email: String(fields?.get("email") ?? ""),
          password: String(fields?.get("password") ?? ""),
        } });
      if (data) {
        authSession.setSession(data);
        onSuccess();
      } else setError(problem ? authErrorMessages[problem.code] ?? authFallback : authFallback);
    } catch {
      setError(authFallback);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void authenticate("login", new FormData(event.currentTarget));
  }

  return <div className="service-credentials">
    <form onSubmit={submit}>
      <label>이메일<input name="email" type="email" autoComplete="email" placeholder="이메일 입력" required /></label>
      <label>비밀번호<input name="password" type="password" autoComplete="current-password" placeholder="비밀번호 입력" required /></label>
      <Button type="submit" disabled={busy || restoring}>로그인</Button>
    </form>
    {error && <p role="alert" className="service-form-error">{error}</p>}
    {!signInOnly && <>
      <div className="auth-or"><span>또는</span></div>
      <Button className="trial-action" variant="secondary" disabled={busy || restoring} onClick={() => void authenticate("trial")}>
        체험 계정으로 바로 시작 <ArrowRight size={15} aria-hidden />
      </Button>
      <p className="trial-note">체험 계정 기록은 7일 뒤 자동으로 정리돼요</p>
      <Link className="service-text-link" to="/signup" state={signupState}>회원가입 <ArrowRight size={13} aria-hidden /></Link>
    </>}
  </div>;
}
