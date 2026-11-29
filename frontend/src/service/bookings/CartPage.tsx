import { ArrowLeft, BedDouble, CalendarDays, CircleAlert, ShoppingBag, TrainFront } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { components } from "../../api/schema";
import { Button, Toast } from "../../common/ui";
import { CapacityNotice, retryAtCapacity, useRequestScope, type RunRequest } from "./booking-retry";
import { BookingMap, type MapMark } from "./BookingMap";
import { CheckoutSteps } from "./CheckoutSteps";
import {
  bookingApi, checkoutPath, clockLabel, holidayOnlyHref, RequestFailure, requestFailure, requestData, shortDate, useBookingData, won,
  type CartDraft, type CartItem,
} from "./data";

type Schemas = components["schemas"];
type SoldOut =
  | { kind: "LODGING"; alternatives: Schemas["LodgingAlternatives"] }
  | { kind: "TRANSPORT"; alternatives: Schemas["TransportAlternatives"] };
type CheckoutDemo = "" | "short-hold" | "busy-once";
type Candidate = { key: string; step: string; title: string; detail: string; price: number; draft: CartDraft; mark: MapMark };
type Flow =
  | { state: "idle" }
  | { state: "sold-out"; itemId: string; result: SoldOut };

const steps = {
  SAME_PROPERTY: "같은 숙소 · 다른 객실", NEARBY_PROPERTY: "주변 · 비슷한 가격", NEARBY_TIME: "같은 구간 · 다른 출발 시각",
  OTHER_ROUTE: "다른 역·터미널 · 비슷한 시간", OTHER_DATE: "날짜를 바꾸면 예약 가능",
};
const loadCart = async (signal: AbortSignal, run: RunRequest) => requestData(await run(() => bookingApi.GET("/cart/items", { signal })), "장바구니를 불러오지 못했어요.");

function candidatesFor(result: SoldOut): Candidate[] {
  if (result.kind === "LODGING") return result.alternatives.items.map((item) => ({
    key: item.step, step: steps[item.step], title: item.title,
    detail: item.detail + " · " + shortDate(item.selection.checkIn) + "–" + shortDate(item.selection.checkOut) + " · " + item.selection.guests + "명",
    price: item.totalPrice, draft: { kind: "LODGING", selection: item.selection },
    mark: { id: item.step, label: item.title, point: item.point },
  }));
  return result.alternatives.items.map((item) => ({
    key: item.step, step: steps[item.step], title: item.title, detail: item.detail + " · " + item.selection.passengers + "매",
    price: item.totalPrice, draft: { kind: "TRANSPORT", selection: item.selection },
    mark: { id: item.step, label: item.title, routeId: item.routeId },
  }));
}

function selectionDate(draft: CartDraft) {
  return draft.kind === "LODGING" ? draft.selection.checkIn : draft.selection.date;
}

function CartAlternatives({ item, result, onChoose, busy }: {
  item: CartItem; result: SoldOut; onChoose: (draft: CartDraft) => void; busy: boolean;
}) {
  const [selected, setSelected] = useState<string>();
  const candidates = candidatesFor(result);
  const original: MapMark = item.kind === "LODGING"
    ? { id: "original", label: item.title, point: item.point } : { id: "original", label: item.title, routeId: item.routeId };
  return <section className="cart-alternatives">
    <header><CircleAlert size={19} aria-hidden /><div><h2>방금 마감됐어요</h2><p>다음 예약을 확인해 보세요.</p></div></header>
    {candidates.length ? <div className="alternative-columns">
      <ul>{candidates.map((candidate, index) => <li key={candidate.key} data-selected={selected === candidate.key}
        onPointerEnter={() => setSelected(candidate.key)} onPointerLeave={() => setSelected(undefined)}
        onFocus={() => setSelected(candidate.key)} onBlur={() => setSelected(undefined)}>
        <div><p>{candidate.step}</p><strong>{candidate.title}</strong><span>{candidate.detail}</span>
          {item.kind === "TRANSPORT" && candidate.draft.kind === "TRANSPORT"
            && item.selection.grade !== candidate.draft.selection.grade && <small>좌석 등급이 달라요</small>}
          {candidate.key === "OTHER_DATE" && <small className="date-change"><CalendarDays size={12} aria-hidden />{shortDate(selectionDate(item))} → {shortDate(selectionDate(candidate.draft))}</small>}
        </div>
        <div><strong>{won(candidate.price)}</strong><Button variant="secondary" onClick={() => onChoose(candidate.draft)} disabled={busy}
          aria-describedby={"alternative-" + item.id + "-" + index}>이걸로 바꾸기</Button>
          <span className="screen-reader-only" id={"alternative-" + item.id + "-" + index}>{candidate.title} {candidate.step}</span>
        </div>
      </li>)}</ul>
      <BookingMap marks={[original, ...candidates.map((candidate) => candidate.mark)]} selected={selected} title="대안 비교 지도" />
    </div> : <p>지금 선택할 수 있는 대안이 없어요. 다른 날짜나 장소를 찾아보세요.</p>}
  </section>;
}

function ItemRow({ item, flow, pending, latest, start, remove, replace }: {
  item: CartItem; flow: Flow; pending: boolean; latest: boolean;
  start: () => void; remove: () => void; replace: (draft: CartDraft) => void;
}) {
  const Icon = item.kind === "LODGING" ? BedDouble : TrainFront;
  const details = item.kind === "LODGING"
    ? item.detail + " · " + shortDate(item.selection.checkIn) + "–" + shortDate(item.selection.checkOut) + " · " + item.selection.guests + "명"
    : item.detail + " · " + item.selection.passengers + "매";
  return <article data-past={item.past} data-replaced={latest} className="cart-item">
    <div className="cart-item-core">
      <div className="booking-date"><time dateTime={item.useAt}><span>{shortDate(item.useAt)}</span><strong>{clockLabel(item.useAt)}</strong></time></div>
      <div className="booking-summary">
        <small><Icon size={14} aria-hidden />{item.kind === "LODGING" ? "숙소" : "교통편"}</small>
        <h2>{item.title}</h2><p>{details}</p>
        {item.past && <p>이용 날짜가 지났어요.</p>}
      </div>
      <div className="booking-actions">
        <strong className="booking-price">{won(item.currentPrice)}</strong>
        {item.currentPrice !== item.addedPrice && <p className="cart-price-change">담을 때와 달라졌어요 <span>{won(item.addedPrice)} → {won(item.currentPrice)}</span></p>}
        <div><Button variant="text" onClick={remove} disabled={pending}>빼기</Button>
          {!item.past && <Button onClick={start} disabled={pending}>예약하기</Button>}</div>
      </div>
    </div>
    {flow.state === "sold-out" && flow.itemId === item.id && <CartAlternatives key={item.id} item={item} result={flow.result} onChoose={replace} busy={pending} />}
  </article>;
}

export function CartPage() {
  const data = useBookingData(loadCart);
  const navigate = useNavigate();
  const scope = useRequestScope();
  const [query, setQuery] = useSearchParams();
  const [failNext, setFailNext] = useState(query.get("demo") === "fail-next");
  const [checkoutDemo, setCheckoutDemo] = useState<CheckoutDemo>(() => {
    const demo = query.get("demo");
    return demo === "short-hold" || demo === "busy-once" ? demo : "";
  });
  const [retryAt, setRetryAt] = useState<number>();
  const [flow, setFlow] = useState<Flow>({ state: "idle" });
  const [pending, setPending] = useState(false);
  const [recent, setRecent] = useState<string>();
  const [error, setError] = useState("");
  const [holidayHref, setHolidayHref] = useState<string>();
  useEffect(() => {
    if (!recent) return;
    const timer = window.setTimeout(() => setRecent(undefined), 2400);
    return () => window.clearTimeout(timer);
  }, [recent]);

  if (data.result.state !== "ready") return <section className="booking-page">
    <h1>장바구니</h1>
    {data.retryAt !== undefined ? <CapacityNotice retryAt={data.retryAt} compact />
      : data.result.state === "loading" ? <p role="status">장바구니를 불러오고 있어요.</p>
      : <p role="alert">{data.result.message} <Button variant="secondary" onClick={data.retry}>다시 시도</Button></p>}
  </section>;

  const cart = data.result.data;
  const items = [...cart.items].sort((a, b) => Date.parse(a.useAt) - Date.parse(b.useAt));

  async function act(work: () => Promise<void>) {
    const { signal } = scope.current;
    setPending(true);
    setError("");
    setHolidayHref(undefined);
    try { await work(); }
    catch (failure) {
      if (!signal.aborted) setError(failure instanceof RequestFailure ? failure.message : "요청을 처리하지 못했어요. 다시 시도해 주세요.");
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  function start(item: CartItem) {
    const demo = cart.demoCanFailNext && failNext ? "fail-next"
      : item.kind === "LODGING" && cart.demoCheckout ? checkoutDemo : "";
    if (demo === "fail-next") setFailNext(false);
    if (demo === "short-hold" || demo === "busy-once") setCheckoutDemo("");
    if (demo && query.has("demo")) {
      const remaining = new URLSearchParams(query);
      remaining.delete("demo");
      setQuery(remaining, { replace: true });
    }
    const { signal } = scope.current;
    void act(async () => {
      const response = await retryAtCapacity(() => bookingApi.POST("/cart/items/{itemId}/start", {
        params: { path: { itemId: item.id }, query: demo ? { demo } : undefined }, signal,
      }), signal, setRetryAt);
      if (signal.aborted) return;
      setHolidayHref(holidayOnlyHref(response.error));
      if (response.error?.code === "SOLD_OUT" && response.error.alternatives) {
        const { items } = response.error.alternatives;
        const result: SoldOut = item.kind === "LODGING"
          ? { kind: "LODGING", alternatives: { items: items.filter(
            (candidate): candidate is Schemas["LodgingAlternative"] => "lodgingId" in candidate.selection,
          ) } }
          : { kind: "TRANSPORT", alternatives: { items: items.filter(
            (candidate): candidate is Schemas["TransportAlternative"] => "tripId" in candidate.selection,
          ) } };
        setFlow({ state: "sold-out", itemId: item.id, result });
        return;
      }
      const result = requestData(response, "예약을 시작하지 못했어요.");
      void navigate(checkoutPath(result.reservationId));
    });
  }

  function replace(item: CartItem, draft: CartDraft) {
    void act(async () => {
      const replacement = requestData(await bookingApi.PUT("/cart/items/{itemId}", {
        params: { path: { itemId: item.id } }, body: draft,
      }), "대안으로 바꾸지 못했어요.");
      data.update({ ...cart, items: items.map((entry) => entry.id === item.id ? replacement : entry) });
      setFlow({ state: "idle" });
      setRecent(replacement.id);
    });
  }

  function remove(item: CartItem) {
    void act(async () => {
      const result = await bookingApi.DELETE("/cart/items/{itemId}", { params: { path: { itemId: item.id } } });
      if (!result.response.ok) throw requestFailure(result, "항목을 빼지 못했어요. 다시 시도해 주세요.");
      data.update({ ...cart, items: items.filter((entry) => entry.id !== item.id) });
      if (flow.state !== "idle" && flow.itemId === item.id) setFlow({ state: "idle" });
    });
  }

  return <section className="booking-page cart-page">
    <Link className="booking-back service-text-link" to="/"><ArrowLeft size={16} aria-hidden /> 메인으로 돌아가기</Link>
    <CheckoutSteps current="장바구니" />
    {retryAt !== undefined ? <CapacityNotice retryAt={retryAt} /> : <>
      <h1><ShoppingBag size={28} aria-hidden /> 장바구니</h1>
      <p className="cart-note">예약은 항목마다 따로 진행돼요. 좌석·객실은 예약을 시작할 때 잡아 둬요.</p>
      {cart.demoCanFailNext && <div className="cart-demo-controls">
        <button type="button" role="switch" aria-checked={failNext} disabled={pending} onClick={() => setFailNext(!failNext)}><span />[데모] 다음 예약 실패시키기</button>
        <span>데모: 해운대 물결호텔 디럭스 트윈과 KTX 08:00 일반실은 마감 상황을 보여 줘요.</span>
      </div>}
      {cart.demoCheckout && <label className="cart-demo-controls checkout-demo-option">다음 숙소 예약 시연
        <select value={checkoutDemo} disabled={pending} onChange={(event) => {
          const value = event.target.value;
          setCheckoutDemo(value === "short-hold" || value === "busy-once" ? value : "");
        }}>
          <option value="">일반 예약</option>
          <option value="short-hold">홀드 만료 (20초)</option>
          <option value="busy-once">요청 몰림 (5초)</option>
        </select>
      </label>}
      {error && <p className="booking-error" role="alert">{error}</p>}
      {holidayHref && <a className="service-text-link" href={holidayHref}>명절 특별 예매 보기</a>}
      {!items.length && <div className="booking-empty"><h2>담은 일정이 없어요</h2><p>가고 싶은 곳의 숙소나 교통편을 찾아보세요.</p></div>}
      <div className="cart-items">{items.map((item) => <ItemRow key={item.id} item={item} flow={flow} pending={pending}
        latest={recent === item.id} start={() => start(item)} remove={() => remove(item)} replace={(draft) => replace(item, draft)} />)}</div>
      {recent && <Toast>대안으로 바꿨어요</Toast>}
    </>}
  </section>;
}
