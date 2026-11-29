import { ArrowRight, Check, ShoppingBasket } from "lucide-react";
import { motion, useAnimate } from "motion/react";
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { Link } from "react-router";
import { cartAnimation, immediateTransition, useReducedMotionPreference } from "../../common/design/motion";
import { Button } from "../../common/ui";
import { CapacityNotice, retryAtCapacity, useRequestScope, type RunRequest } from "../bookings/booking-retry";
import { bookingApi, RequestFailure, requestData, useBookingData, type CartDraft } from "../bookings/data";
import { useMember } from "../session";
import { useService } from "../state";
import { cartKey } from "./model";

type Flight = { x: number; y: number; id: number; label: string };

export function useMapCart(returnTo: string) {
  const member = useMember();
  const { openLogin } = useService();
  const load = useCallback(async (signal: AbortSignal, run: RunRequest) => member
    ? { owner: member.id, items: requestData(await run(() => bookingApi.GET("/cart/items", { signal })), "장바구니를 불러오지 못했어요.").items }
    : { owner: undefined, items: [] }, [member?.id]);
  const { result, update, retry, retryAt: loadRetryAt } = useBookingData(load);
  const items = result.state === "ready" && member && result.data.owner === member.id ? result.data.items : [];
  const [flight, setFlight] = useState<Flight>();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [toggleRetryAt, setToggleRetryAt] = useState<number>();
  const scope = useRequestScope();
  const reduced = useReducedMotionPreference();
  const pending = useRef(false);
  const sequence = useRef(0);
  const sessionId = useRef(member?.id);
  sessionId.current = member?.id;

  function contains(draft: CartDraft) { return items.some((item) => cartKey(item) === cartKey(draft)); }
  async function toggle(draft: CartDraft, origin: DOMRect) {
    if (!sessionId.current) { openLogin(() => { void toggle(draft, origin); }, returnTo); return; }
    if (pending.current) return;
    const owner = sessionId.current;
    const { signal } = scope.current;
    const run: RunRequest = (request) => retryAtCapacity(request, signal, setToggleRetryAt);
    pending.current = true;
    setBusy(true);
    setStatus("");
    try {
      // Re-read before deciding whether to add or remove, including changes made from another app tab.
      const rows = requestData(await run(() => bookingApi.GET("/cart/items", { signal })), "장바구니를 불러오지 못했어요.").items;
      if (signal.aborted || sessionId.current !== owner) return;
      const existing = rows.find((item) => cartKey(item) === cartKey(draft));
      if (existing) {
        const { response } = await bookingApi.DELETE("/cart/items/{itemId}", { params: { path: { itemId: existing.id } }, signal });
        if (!response.ok && response.status !== 404) throw new Error("Delete failed");
        if (signal.aborted || sessionId.current !== owner) return;
        update({ owner, items: rows.filter(({ id }) => id !== existing.id) });
        setFlight(undefined);
        setStatus("장바구니에서 뺐어요.");
      } else {
        const result = await bookingApi.POST("/cart/items", { body: draft, signal });
        if (signal.aborted || sessionId.current !== owner) return;
        if (result.response.status === 409) {
          retry();
          setStatus("이미 담겨 있어요.");
          return;
        }
        if (draft.kind === "TRANSPORT" && result.error?.code === "INVALID_ITEM") {
          throw new RequestFailure(result.response.status, "교통 예매는 준비 중이에요.");
        }
        const item = requestData(result, "일정에 담지 못했어요.");
        update({ owner, items: [...rows, item] });
        if (!reduced) setFlight({ x: origin.x + origin.width / 2, y: origin.y + origin.height / 2,
          id: ++sequence.current, label: draft.kind === "LODGING" ? "숙소" : "교통편" });
        setStatus("장바구니에 담았어요.");
      }
    } catch (error) {
      if (!signal.aborted) setStatus(error instanceof RequestFailure ? error.message : "장바구니를 변경하지 못했어요. 다시 시도해 주세요.");
    } finally {
      pending.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  return { count: items.length, retryAt: toggleRetryAt ?? loadRetryAt, busy: busy || Boolean(member && result.state === "loading"), status, contains, toggle, flight,
    finishFlight: () => setFlight(undefined) };
}
export type MapCart = ReturnType<typeof useMapCart>;

export function AddToPlan({ cart, draft, disabled = false }: { cart: MapCart; draft?: CartDraft; disabled?: boolean }) {
  const added = draft && cart.contains(draft);
  function click(event: MouseEvent<HTMLButtonElement>) {
    if (draft && !cart.busy && !disabled) void cart.toggle(draft, event.currentTarget.getBoundingClientRect());
  }
  return <Button type="button" className="map-add" disabled={!draft || disabled} aria-disabled={cart.busy || undefined}
    aria-pressed={added ?? false} onClick={click}>
    {added ? <>담김 <Check size={14} aria-hidden /></> : <>일정에 담기 <ArrowRight size={14} aria-hidden /></>}
  </Button>;
}

export function CartDock({ count, flight, finishFlight, status, retryAt }: Pick<MapCart, "count" | "flight" | "finishFlight" | "status" | "retryAt">) {
  const animation = cartAnimation(useReducedMotionPreference());
  const [scope, animate] = useAnimate<HTMLAnchorElement>();
  const [token, fly] = useAnimate<HTMLDivElement>();
  const finish = useRef(finishFlight);
  finish.current = finishFlight;
  useEffect(() => {
    if (!flight) return;
    const destination = scope.current;
    const avatar = token.current;
    if (!animation || !destination || !avatar) { finish.current(); return; }
    let active = true;
    const box = destination.getBoundingClientRect();
    const x = box.x + box.width / 2 - flight.x;
    const y = box.y + box.height / 2 - flight.y;
    const flying = fly(avatar, { x: [0, x * 0.52, x], y: [0, Math.min(-44, y * 0.42 - 56), y],
      scale: [1, 0.95, 0.36], opacity: [1, 1, 0] }, { duration: animation.flightSeconds, times: [0, 0.47, 1] });
    let impact: ReturnType<typeof animate> | undefined;
    void flying.then(() => {
      if (!active) return;
      impact = animate([
        [destination, { y: animation.pressPx }, { duration: 0.075 }],
        [destination, { y: -animation.reboundPx }, { ...animation.recoil }],
        [destination, { y: 0 }, { ...animation.recoil }],
        [".map-dock-count", { scale: [0.8, 1.16, 1] }, { ...animation.badge, at: 0.075 }],
      ]);
      void impact.then(() => { if (active) finish.current(); });
    });
    return () => { active = false; flying.stop(); impact?.stop(); };
  }, [animation, flight, animate, fly, scope, token]);

  return <>
    {count > 0 && <motion.div className="map-cart-position"
      initial={animation ? { y: 30, opacity: 0, scale: 0.88 } : false} animate={{ y: 0, opacity: 1, scale: 1 }}
      transition={animation?.entry ?? immediateTransition}>
      <Link ref={scope} className="map-cart-dock" to="/cart" aria-label={"장바구니 " + count + "개"}>
        <ShoppingBasket size={23} aria-hidden /><span className="map-dock-count" aria-hidden>{count}</span>
      </Link>
    </motion.div>}
    {flight && animation && <div key={flight.id} ref={token} className="map-cart-flight" aria-hidden
      style={{ left: flight.x, top: flight.y }}>{flight.label}</div>}
    {retryAt !== undefined && <div className="map-cart-error"><CapacityNotice compact retryAt={retryAt} /></div>}
    <p className={status.includes("못했어요") || status.includes("준비 중이에요") ? "map-cart-error" : "map-sr-only"} role="status">{status}</p>
  </>;
}
