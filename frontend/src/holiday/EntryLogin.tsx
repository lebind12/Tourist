import type { DemoTarget } from "./DemoPanel";
import { ScreenTitle } from "./ScreenTitle";
import { ArrowRight, Clock3, Ticket } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { authSession } from "../common/auth/session";
import { Button } from "../common/ui/controls";
import { Countdown } from "../common/ui/indicators";
import { Coast } from "./Coast";
import { holidayApi } from "./api";
import type { Admission, Member } from "./data";

export default function EntryLogin({ admission, demo, onAuthenticated, onExpire }: {
  admission: Admission; demo?: DemoTarget; onAuthenticated: (member: Member) => void; onExpire: () => void;
}) {
  const [phase, setPhase] = useState<"restoring" | "ready" | "sending">("restoring");
  const email = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const endsAt = Date.parse(admission.expiresAt);

  useEffect(() => {
    let current = true;
    email.current?.focus();
    if (demo === "admitted") { setPhase("ready"); return; }
    if (demo) {
      setPhase("sending");
      void holidayApi.POST("/member/auth/trial").then(({ data }) => {
        if (!current || Date.now() >= endsAt) return;
        if (data) { authSession.setSession(data); onAuthenticated(data.member); }
        else { setError("시연용 체험 계정을 만들지 못했어요."); setPhase("ready"); }
      }).catch(() => {
        if (current) { setError("시연용 체험 계정을 만들지 못했어요."); setPhase("ready"); }
      });
      return () => { current = false; };
    }
    const existing = authSession.getMember();
    if (existing) { if (Date.now() < endsAt) onAuthenticated(existing); }
    else void authSession.restore().then((result) => {
      if (!current) return;
      if (result.status === "signed-in" && Date.now() < endsAt) onAuthenticated(result.member);
      else setPhase("ready");
    });
    return () => { current = false; };
  }, [demo, endsAt, onAuthenticated]);

  async function authenticate(fields?: FormData) {
    if (phase !== "ready" || Date.now() >= endsAt) return;
    setPhase("sending");
    setError("");
    try {
      const result = fields ? await holidayApi.POST("/member/auth/login", { body: { email: String(fields.get("email") ?? ""), password: String(fields.get("password") ?? "") } })
        : await holidayApi.POST("/member/auth/trial");
      if (Date.now() >= endsAt) return;
      if (result.data) { authSession.setSession(result.data); onAuthenticated(result.data.member); }
      else setError(result.error?.code === "INVALID_CREDENTIALS" ? "이메일 또는 비밀번호가 맞지 않아요." : "로그인하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } catch { setError("연결 상태를 확인하고 다시 시도해 주세요."); }
    finally { setPhase("ready"); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void authenticate(new FormData(event.currentTarget));
  }

  return <section className="holiday-card holiday-login">
    <header><span className="holiday-icon"><Ticket size={22} aria-hidden /></span><div><ScreenTitle>입장했어요</ScreenTitle><p>입장권이 만료되기 전에 로그인해 주세요.</p></div>
      <div className="holiday-timer"><small><Clock3 size={14} aria-hidden /> 입장권 남은 시간</small><Countdown endsAt={endsAt} label="입장권 남은 시간" onExpire={onExpire} /></div></header>
    <div className="holiday-login-content"><Coast />
      <div><h2>로그인하고 예매를 이어가세요</h2>
        <form onSubmit={submit}>
          <label>이메일<input ref={email} name="email" required type="email" autoComplete="username" placeholder="이메일 입력" /></label>
          <label>비밀번호<input name="password" required type="password" autoComplete="current-password" placeholder="비밀번호 입력" /></label>
          <Button type="submit" disabled={phase !== "ready"}>{phase === "sending" ? "확인 중…" : "로그인"}</Button>
        </form>
        {error && <p className="holiday-error" role="alert">{error}</p>}
        <div className="holiday-login-or"><span>또는</span></div>
        <Button variant="secondary" className="holiday-trial" disabled={phase !== "ready"} onClick={() => void authenticate()}>체험 계정으로 바로 시작 <ArrowRight size={16} aria-hidden /></Button>
      </div>
    </div>
  </section>;
}
