import { CircleAlert, Compass } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { BrowserRouter, Link, Route, Routes, useLocation, useParams, useSearchParams } from "react-router";
import { opensMap } from "./map/model";
import { developmentFeatures } from "../common/development-features";
import { Button } from "../common/ui";
import { App } from "./App";
import { CartPage } from "./bookings/CartPage";
import { CheckoutPage } from "./bookings/CheckoutPage";
import { ReservationPage, ReservationsPage } from "./bookings/ReservationPages";
import { isLodgingDemoDetail, lodgingDemoId } from "./lodging-demo";
import { HomePage } from "./pages/HomePage";
import { AccessPage, LoginPage, RequireMember } from "./pages/LoginPage";
import { MePage } from "./pages/MePage";
import { ProjectPage, type ChatExchange } from "./pages/ProjectPage";
import { ProjectSourcePage } from "./pages/ProjectSourcePage";
import { SignupPage } from "./pages/SignupPage";
import { ShoreArt } from "./ui/ServiceBrand";
import "./bookings/bookings.css";

function ProblemPage({ server = false }: { server?: boolean }) {
  const Icon = server ? CircleAlert : Compass;
  return <section className="service-card service-problem"><ShoreArt /><div>
    <span className="service-symbol"><Icon size={21} aria-hidden /></span>
    <h1>{server ? "잠시 문제가 생겼어요" : "길을 잃었어요"}</h1>
    <p>{server ? "페이지를 불러오는 중에 문제가 생겼어요." : "주소가 바뀌었거나 페이지가 사라졌어요."}</p>
    <div className="service-problem-actions">
      {server && <Button onClick={() => window.location.reload()}>다시 시도</Button>}
      <Link className="service-text-link" to="/">메인으로</Link>
    </div>
  </div></section>;
}

const MapPage = lazy(() => import("./map/MapPage"));
const TransportCheckoutPage = lazy(() => import("./bookings/TransportCheckoutPage"));

function CheckoutRouter() {
  const { reservationId = "" } = useParams();
  if (!reservationId.startsWith("T-")) return <CheckoutPage />;
  return <Suspense fallback={<p role="status">교통 예약을 불러오고 있어요.</p>}>
    <TransportCheckoutPage key={reservationId} id={reservationId} />
  </Suspense>;
}

function Home() {
  const [params] = useSearchParams();
  const { key } = useLocation();
  const nationwide = params.get("view") === "nationwide";
  if (!opensMap(params)) return <HomePage />;
  const mapKey = isLodgingDemoDetail(params) ? lodgingDemoId : params.has("view") && !nationwide ? key : "map";
  return <Suspense fallback={<p className="service-map-loading" role="status">여행 지도를 준비하고 있어요.</p>}>
    <MapPage key={mapKey} overview={nationwide} />
  </Suspense>;
}

export function ServiceRoutes() {
  const [projectExchanges, setProjectExchanges] = useState<ChatExchange[]>([]);

  return <BrowserRouter><Routes><Route element={<App />}>
    <Route index element={<Home />} />
    <Route path="login" element={<LoginPage />} />
    <Route path="signup" element={<SignupPage />} />
    <Route path="me" element={<MePage />} />
    {developmentFeatures && <>
      <Route path="project" element={<ProjectPage exchanges={projectExchanges} setExchanges={setProjectExchanges} />} />
      <Route path="project/source" element={<ProjectSourcePage />} />
    </>}
    <Route path="cart" element={<RequireMember name="장바구니"><CartPage /></RequireMember>} />
    <Route path="reservations" element={<RequireMember name="내 예약"><ReservationsPage /></RequireMember>} />
    <Route path="reservations/:reservationId" element={<RequireMember name="예약 상세"><ReservationPage /></RequireMember>} />
    <Route path="reservations/:reservationId/checkout" element={<RequireMember name="예약"><CheckoutRouter /></RequireMember>} />
    <Route path="expired" element={<AccessPage expired />} />
    <Route path="error" element={<ProblemPage server />} />
    <Route path="*" element={<ProblemPage />} />
  </Route></Routes></BrowserRouter>;
}
