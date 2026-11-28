import { ArrowRight } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { createApiClient } from "../../api/client";
import { authSession } from "../../common/auth/session";
import { Button } from "../../common/ui";
import { ShoreArt } from "../ui/ServiceBrand";
import { authErrorMessages, authFallback } from "./AuthForm";
import { safeReturnTo } from "./LoginPage";

const api = createApiClient();

const terms = [
  { id: "service", title: "서비스 이용약관", required: true, clauses: [
    "Tourist는 관광지와 숙소·교통편을 비교하는 데모 서비스입니다.", "객실과 좌석은 화면에서 체험할 수 있으며 실제 결제는 발생하지 않습니다.",
  ] },
  { id: "privacy", title: "개인정보 수집·이용 동의", required: true, clauses: [
    "가입 시 이메일, 비밀번호, 이름을 입력합니다. 로그인 중에는 계정을 확인할 수 있는 세션을 사용합니다.",
    "계정 정보는 가입, 로그인과 사용자 구분에 사용합니다.",
    "여기에 적은 약관은 동의 화면을 체험하기 위한 예시입니다.",
  ] },
  { id: "location", title: "위치 정보 이용 동의", required: false, clauses: [
    "동의하면 주변 관광지를 추천할 때 현재 위치를 사용할 수 있습니다.", "동의하지 않아도 이름으로 관광지를 찾을 수 있습니다.",
  ] },
  { id: "marketing", title: "마케팅 정보 수신", required: false, clauses: [
    "동의하면 특별 예매 오픈과 여행 소식을 받을 수 있습니다.", "동의 여부와 관계없이 데모를 이용할 수 있습니다.",
  ] },
];

function Terms({ onNext }: { onNext: () => void }) {
  const [checked, setChecked] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string>();
  const all = checked.length === terms.length;
  return <>
    <h1>약관에 동의해 주세요</h1>
    <div className="signup-terms">
      <label className="signup-all"><input type="checkbox" checked={all} onChange={() => setChecked(all ? [] : terms.map(({ id }) => id))} /> 전체 동의</label>
      {terms.map(({ id, title, clauses, required }) => <div className="signup-term" key={id}>
        <div><label><input type="checkbox" checked={checked.includes(id)} onChange={(event) => {
          setChecked(event.target.checked ? [...checked, id] : checked.filter((term) => term !== id));
        }} /> {title} <small data-required={required}>{required ? "필수" : "선택"}</small></label>
          <button className="service-text-link" type="button" aria-label={title + (expanded === id ? " 닫기" : " 보기")}
            aria-controls={"term-" + id} aria-expanded={expanded === id} onClick={() => setExpanded(expanded === id ? undefined : id)}>
            {expanded === id ? "닫기" : "보기"}
          </button></div>
        <aside id={"term-" + id} hidden={expanded !== id}><strong>데모 서비스용 가상 약관입니다</strong>
          <ol>{clauses.map((clause) => <li key={clause}>{clause}</li>)}</ol></aside>
      </div>)}
    </div>
    <Button className="signup-next" disabled={terms.some(({ id, required }) => required && !checked.includes(id))} onClick={onNext}>
      다음 <ArrowRight size={16} aria-hidden />
    </Button>
  </>;
}

function AccountDetails({ onSuccess }: { onSuccess: (name: string) => void }) {
  const [error, setError] = useState("");
  const [emailConflict, setEmailConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email")).trim();
    const password = String(form.get("password"));
    const displayName = String(form.get("displayName")).trim();
    setError("");
    setEmailConflict(false);
    if (password !== form.get("confirmation")) { setError("비밀번호가 일치하지 않아요."); return; }
    setBusy(true);
    try {
      const { data, error: problem } = await api.POST("/member/auth/signup", { body: { email, password, displayName } });
      if (data) {
        authSession.setSession(data);
        onSuccess(data.member.displayName);
      } else {
        setEmailConflict(problem?.code === "EMAIL_TAKEN");
        setError(problem ? authErrorMessages[problem.code] ?? authFallback : authFallback);
      }
    } catch {
      setError(authFallback);
    } finally {
      setBusy(false);
    }
  }
  return <>
    <h1>계정 정보를 입력해 주세요</h1>
    <form className="signup-fields" onSubmit={(event) => void register(event)}>
      <label>이메일<input name="email" type="email" autoComplete="email" required maxLength={254} aria-invalid={emailConflict}
        aria-describedby={emailConflict ? "signup-error" : undefined} onChange={() => {
          if (emailConflict) { setEmailConflict(false); setError(""); }
        }} /></label>
      <label>비밀번호<input name="password" type="password" autoComplete="new-password" placeholder="8자 이상" required minLength={8} maxLength={64} /></label>
      <label>비밀번호 확인<input name="confirmation" type="password" autoComplete="new-password" required /></label>
      <label>이름<input name="displayName" autoComplete="name" required maxLength={40} /></label>
      {error && <p className="service-form-error" id="signup-error" role="alert">{error}</p>}
      <Button type="submit" className="signup-next" disabled={busy}>가입하기 <ArrowRight size={16} aria-hidden /></Button>
    </form>
  </>;
}

function Welcome({ name, returnTo }: { name: string; returnTo: string }) {
  const navigate = useNavigate();
  const [deadline] = useState(() => Date.now() + 10_000);
  const [seconds, setSeconds] = useState(10);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(remaining);
      if (remaining === 0) navigate(returnTo, { replace: true });
    }, 100);
    return () => window.clearInterval(timer);
  }, [deadline, navigate, returnTo]);
  return <section className="service-card signup-welcome">
    <ShoreArt />
    <div><h1>{name}님, 환영해요</h1>
      <div className="welcome-timer" role="progressbar" aria-label="메인 화면으로 이동하기까지 남은 초" aria-valuemin={0} aria-valuemax={10} aria-valuenow={seconds}>
        <svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="28" /><circle cx="32" cy="32" r="28" pathLength="10" strokeDasharray="10" strokeDashoffset={10 - seconds} /></svg>
        <strong>{seconds}</strong>
      </div>
      <p>{seconds}초 뒤 {returnTo === "/" ? "메인 화면으로" : "이전 화면으로"} 이동해요</p>
      <Button onClick={() => navigate(returnTo, { replace: true })}>지금 시작하기 <ArrowRight size={16} aria-hidden /></Button>
    </div>
  </section>;
}

export function SignupPage() {
  const { state } = useLocation();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  if (step === 2) return <Welcome name={name} returnTo={safeReturnTo(state)} />;
  return <section className="service-card signup-card">
    <ShoreArt />
    <div className="signup-copy">
      <ol className="signup-steps" aria-label="회원가입 단계">
        {["약관 동의", "정보 입력", "환영"].map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined}><span>{index + 1}</span>{label}</li>)}
      </ol>
      {state?.upgrading === true && <p className="signup-trial-note">체험 계정 기록은 아직 옮겨지지 않아요(데모).</p>}
      {step === 0 ? <Terms onNext={() => setStep(1)} /> : <AccountDetails onSuccess={(newName) => { setName(newName); setStep(2); }} />}
    </div>
  </section>;
}
