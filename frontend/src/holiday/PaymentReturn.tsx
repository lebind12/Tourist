import { useEffect, useState } from "react";
import { createApiClient } from "../api/client";
import { authSession } from "../common/auth/session";
import { Button } from "../common/ui/controls";
import { openTossPayment, returnedPayment } from "../service/bookings/toss-payment";
import { AuthForm } from "../service/pages/AuthForm";
import { readCheckout, saveCheckout, storeCheckout, type Checkout, type RetryCheckout, type FinalPayment } from "./payment-session";
import { ScreenTitle } from "./ScreenTitle";

type Result = "working" | "pending" | "login" | "legacy" | "declined" | "retryable" | FinalPayment;

const titles: Record<Result, string> = {
  working: "결제를 확인하고 있어요",
  pending: "결제 결과를 기다리고 있어요",
  login: "로그인하고 결제를 확인해 주세요",
  legacy: "내 예약에서 결제 결과를 확인해 주세요",
  confirmed: "명절 예매가 완료됐어요",
  declined: "결제가 거절됐어요",
  retryable: "이전 결제 결과를 확인하지 못했어요",
  failed: "결제를 완료하지 못했어요",
  expired: "예매 시간이 지났어요",
};

const api = createApiClient();

export default function PaymentReturn({ eventId }: { eventId: string }) {
  const [result, setResult] = useState<Result>("working");
  const [attempt, setAttempt] = useState(0);
  const [payable, setPayable] = useState<RetryCheckout>();
  const [opening, setOpening] = useState(false);
  const [retryError, setRetryError] = useState("");
  const [lookupUnavailable, setLookupUnavailable] = useState(false);
  const retry = () => setAttempt((value) => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    const until = Date.now() + 60_000;

    const query = new URLSearchParams(window.location.search);
    const orderId = query.get("orderId");
    const previousHold: unknown = window.history.state?.holidayHold;
    const holdId = orderId?.startsWith("transport-") ? orderId.slice("transport-".length)
      : !window.location.search && typeof previousHold === "string" ? previousHold : undefined;
    const checkout = holdId ? readCheckout(eventId, holdId) : undefined;
    const approval = checkout && returnedPayment(query, { id: checkout.holdId, amount: checkout.amount }, "transport");
    const readingReceipt = !window.location.search
      && (checkout?.phase === "settled" || checkout?.phase === "declined" || checkout?.phase === "retryable");
    if (!checkout && !window.location.search && window.history.state?.holidayPayment === "confirmed") {
      setResult("legacy");
      return;
    }
    const expectedKey = checkout && "paymentKey" in checkout ? checkout.paymentKey : undefined;
    if (!checkout || (!readingReceipt && (!approval || query.get("payment") === "failed"
      || (checkout.phase === "prepared" && checkout.previousKey === approval.paymentKey)
      || (expectedKey && expectedKey !== approval.paymentKey)))) {
      if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
      setResult("failed");
      return;
    }

    function schedule(next: () => void, unavailable = false) {
      if (signal.aborted) return;
      setLookupUnavailable(unavailable);
      setResult("pending");
      if (Date.now() < until) timer = window.setTimeout(next, 2000);
    }

    function finish(order: Checkout, memberId: string, state: FinalPayment) {
      if (signal.aborted) return;
      storeCheckout({ eventId, holdId: order.holdId, amount: order.amount, memberId, phase: "settled", result: state });
      window.history.replaceState({ holidayHold: order.holdId }, "", window.location.pathname);
      setResult(state);
    }

    function offerPayment(order: RetryCheckout) {
      storeCheckout(order);
      window.history.replaceState({ holidayHold: order.holdId }, "", window.location.pathname);
      setPayable(order);
      setResult(order.phase);
    }

    async function settle(order: Checkout, restore = false) {
      const status = !restore && authSession.getMember() ? "signed-in" : (await authSession.restore()).status;
      if (signal.aborted) return;
      if (status === "unreachable") { schedule(() => run(order, true)); return; }
      const member = authSession.getMember();
      const token = authSession.getAccessToken();
      if (status !== "signed-in" || !member || !token || (order.memberId && order.memberId !== member.id)) {
        setResult("login");
        return;
      }

      if (order.phase === "settled" && order.result !== "expired") {
        finish(order, member.id, order.result);
        return;
      }
      const headers = { Authorization: `Bearer ${token}` };
      if (!order.memberId || order.phase !== "prepared") {
        const paymentKey = "paymentKey" in order ? order.paymentKey : undefined;
        const { data, response } = await api.GET("/transport/reservations/{id}", {
          params: { path: { id: order.holdId }, header: { "X-Transport-Payment-Key": paymentKey } },
          headers, signal,
        });
        if (signal.aborted) return;
        if (authSession.getMember()?.id !== member.id || response.status === 401) {
          schedule(() => run(order, true));
          return;
        }
        if (data?.id !== order.holdId || data.amount !== order.amount) {
          if (response.status === 404 && !order.memberId) setResult("login");
          else schedule(() => run(order), !response.ok);
          return;
        }
        if (data.status === "CONFIRMED") { finish(order, member.id, "confirmed"); return; }
        if (data.status === "EXPIRED") { finish(order, member.id, "expired"); return; }
        if (data.status === "CANCELLED") { finish(order, member.id, "failed"); return; }
        if (data.status !== "PAYMENT_PENDING") {
          schedule(() => run(order));
          return;
        }
        const recorded = response.headers.get("X-Transport-Payment-Result");
        if (recorded === "HOLD_EXPIRED" || (order.phase === "checking" && order.closed)
          || response.headers.get("X-Transport-Hold-Elapsed") === "true") {
          setResult("expired");
          return;
        }
        if (order.phase === "settled") {
          // Earlier versions discarded the admission credentials when saving an expired receipt.
          setResult("legacy");
          return;
        }
        if (!data.holdExpiresAt) {
          schedule(() => run(order));
          return;
        }
        if (paymentKey && (recorded === "PAYMENT_DECLINED" || order.phase === "declined")) {
          offerPayment({ ...order, memberId: member.id, phase: "declined", paymentKey });
          return;
        }
        if (order.phase === "checking" || order.phase === "retryable" || order.phase === "declined") {
          const previousKey = order.previousKey ?? (!paymentKey ? approval?.paymentKey : undefined);
          offerPayment({ ...order, memberId: member.id, phase: "retryable", paymentKey, previousKey });
          return;
        }
      }

      if (!approval) return;
      // Only submissions created by this flow may retry the same key after an ambiguous response.
      const submitted = {
        ...order, memberId: member.id, phase: "submitted", paymentKey: approval.paymentKey, submissionVersion: 1,
      } satisfies Checkout;
      storeCheckout(submitted);
      setResult("working");

      let confirmation;
      try {
        confirmation = await api.POST("/holiday/events/{eventId}/trips/{tripId}/hold/{holdId}/payment/confirm", {
          params: { path: { eventId, tripId: order.tripId, holdId: order.holdId },
            header: { "X-Holiday-Admission": order.admission, "X-Holiday-Window": order.windowId } },
          body: approval, headers, keepalive: true,
        });
      } catch {
        schedule(() => run(submitted));
        return;
      }
      if (signal.aborted) return;
      if (confirmation.response.status === 401 || authSession.getMember()?.id !== member.id) {
        schedule(() => run(submitted, true));
      } else if (confirmation.data?.id === order.holdId && confirmation.data.status === "CONFIRMED") {
        finish(submitted, member.id, "confirmed");
      } else if (confirmation.error?.code === "PAYMENT_DECLINED") {
        const declined = { ...submitted, phase: "declined" } satisfies Checkout;
        storeCheckout(declined);
        run(declined);
      } else if (confirmation.error?.code === "ADMISSION_EXPIRED" || confirmation.error?.code === "HOLD_EXPIRED") {
        const checking = { ...submitted, phase: "checking", closed: true } satisfies Checkout;
        storeCheckout(checking);
        schedule(() => run(checking));
      } else if (!confirmation.response.ok && confirmation.response.status < 500) {
        finish(submitted, member.id, "failed");
      } else {
        schedule(() => run(submitted));
      }
    }

    function run(order: Checkout, restore = false) {
      void settle(order, restore).catch(() => schedule(() => run(order, restore), true));
    }
    setResult("working");
    run(checkout);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [eventId, attempt]);

  async function reopenPayment() {
    if (!payable || opening) return;
    const token = authSession.getAccessToken();
    if (!token || authSession.getMember()?.id !== payable.memberId) { retry(); return; }
    setOpening(true);
    setRetryError("");
    try {
      const { data, error, response } = await api.POST("/holiday/events/{eventId}/trips/{tripId}/hold/{holdId}/payment", {
        params: { path: { eventId, tripId: payable.tripId, holdId: payable.holdId },
          header: { "X-Holiday-Admission": payable.admission, "X-Holiday-Window": payable.windowId } },
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.status === 401) {
        if (authSession.getAccessToken() === token) authSession.clear();
        retry();
        return;
      }
      if (error?.code === "HOLD_EXPIRED" || error?.code === "ADMISSION_EXPIRED") {
        const { holdId, memberId, amount } = payable;
        storeCheckout({ eventId, holdId, memberId, amount, phase: "settled", result: "expired" });
        setResult("expired");
        return;
      }
      if (error?.code === "PAYMENT_NOT_AVAILABLE" || error?.code === "BOOKING_ACTIVE") { retry(); return; }
      if (!data || data.orderId !== `transport-${payable.holdId}` || data.amount !== payable.amount
        || authSession.getMember()?.id !== payable.memberId) throw new Error("결제 주문을 확인하지 못했어요.");
      const { holdId, memberId, amount, tripId, windowId, admission } = payable;
      saveCheckout({ eventId, holdId, memberId, amount, tripId, windowId, admission,
        previousKey: payable.paymentKey ?? payable.previousKey });
      await openTossPayment(data, `/holiday/${encodeURIComponent(eventId)}/payment-return`);
    } catch {
      storeCheckout(payable);
      setRetryError("결제창을 열지 못했어요. 다시 시도해 주세요.");
    } finally {
      setOpening(false);
    }
  }

  return <div className="holiday-shell">
    <div className="holiday-page">
      <section className="holiday-card holiday-notice" aria-live="polite">
        <ScreenTitle>{titles[result]}</ScreenTitle>
        {result === "pending" && <>
          <p>{lookupUnavailable ? "예약 상태를 불러오지 못했어요. 연결을 확인해 주세요." : "결제가 확정되면 내 예약에 표시돼요."}</p>
          <Button variant="secondary" onClick={retry}>다시 확인</Button>
        </>}
        {(result === "declined" || result === "retryable") && <>
          <Button variant="secondary" disabled={opening} onClick={() => void reopenPayment()}>
            다른 결제수단으로 다시 시도
          </Button>
          {retryError && <p role="alert">{retryError}</p>}
        </>}
        {result === "login" && <>
          <p>예매할 때 사용한 계정으로 로그인해 주세요.</p>
          <div className="holiday-payment-login"><AuthForm onSuccess={retry} signInOnly /></div>
        </>}
        <p><a href="/reservations">내 예약 보기</a></p>
        {result !== "working" && <p><a href={`/holiday/${encodeURIComponent(eventId)}`}>명절 예매로 돌아가기</a></p>}
      </section>
    </div>
  </div>;
}
