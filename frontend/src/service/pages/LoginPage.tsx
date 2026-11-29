import { LockKeyhole } from "lucide-react";
import { Fragment } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { authSession } from "../../common/auth/session";
import { Button } from "../../common/ui";
import { useMember, useSessionStatus } from "../session";
import { ShoreArt } from "../ui/ServiceBrand";
import { AuthForm } from "./AuthForm";

export function safeReturnTo(state: unknown) {
  if (!state || typeof state !== "object" || !("returnTo" in state)) return "/";
  const value = state.returnTo;
  return typeof value === "string" && /^\/(?![/\\])/.test(value) ? value : "/";
}

export function LoginPage() {
  const location = useLocation();
  const returnTo = safeReturnTo(location.state);
  return <LoginLanding returnTo={returnTo} />;
}

function LoginLanding({ returnTo }: { returnTo: string }) {
  const member = useMember();
  return member ? <Navigate to={returnTo} replace /> : <AccessPage />;
}

export function AccessPage({ destination, expired = false }: { destination?: string; expired?: boolean }) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = expired ? "/" : destination ? location.pathname + location.search + location.hash : safeReturnTo(location.state);
  return <section className="service-card service-access">
    <ShoreArt />
    <div className="service-access-copy">
      <span className="service-symbol"><LockKeyhole size={20} aria-hidden /></span>
      <h1>{expired ? "다시 로그인해 주세요" : destination ? "로그인이 필요한 페이지예요" : "로그인하고 여행을 이어가세요"}</h1>
      {expired ? <p>로그인이 만료됐어요. 다시 로그인하면 메인 화면으로 이동해요.</p>
        : destination && <p><strong>{destination}</strong> 페이지를 보려면 로그인해 주세요.</p>}
      <AuthForm onSuccess={() => navigate(returnTo, { replace: true })} signupState={{ returnTo }} />
    </div>
  </section>;
}

export function RequireMember({ name, children }: { name: string; children: React.ReactNode }) {
  const member = useMember();
  const status = useSessionStatus();
  if (member) return <Fragment key={member.id}>{children}</Fragment>;
  if (status === "restoring") return <p className="service-loading" role="status">세션을 확인하는 중이에요.</p>;
  if (status === "unreachable") {
    return <section className="service-card service-problem">
      <ShoreArt />
      <div><h1>잠시 문제가 생겼어요</h1><p role="alert">서버에 연결할 수 없어요</p>
        <Button onClick={() => void authSession.restore()}>다시 시도</Button></div>
    </section>;
  }
  return <AccessPage destination={name} />;
}
