import { useEffect, useState } from "react";
import { authSession } from "../common/auth/session";
import { returnedPayment } from "../service/bookings/toss-payment";
import { bookingApi } from "./booking-api";
import { clearCheckout, readCheckout } from "./payment-session";
import { ScreenTitle } from "./ScreenTitle";

type FinalResult = "confirmed" | "failed" | "expired";
type Result = "working" | "pending" | FinalResult;

const titles: Record<Result, string> = {
  working: "결제를 확인하고 있어요",
  pending: "결제 결과를 기다리고 있어요",
  confirmed: "명절 예매가 완료됐어요",
  failed: "결제를 완료하지 못했어요",
  expired: "예매 시간이 지났어요",
};

export default function PaymentReturn({ eventId }: { eventId: string }) {
  const [result, setResult] = useState<Result>(() => {
    const value: unknown = window.history.state?.holidayPayment;
    return value === "confirmed" || value === "failed" || value === "expired" ? value : "working";
  });
  useEffect(() => {
    if (!window.location.search && window.history.state?.holidayPayment) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;

    function finish(state: FinalResult) {
      if (signal.aborted) return;
      clearCheckout();
      window.history.replaceState({ holidayPayment: state }, "", window.location.pathname);
      setResult(state);
    }

    async function settle() {
      const checkout = readCheckout(eventId);
      const query = new URLSearchParams(window.location.search);
      const body = checkout && returnedPayment(query, { id: checkout.holdId, amount: checkout.amount }, "transport");
      if (!checkout || !body || query.get("payment") === "failed") {
        finish("failed");
        return;
      }
      const status = await authSession.restore();
      if (signal.aborted) return;
      if (status.status !== "signed-in") {
        setResult("pending");
        return;
      }

      const pollUntil = Date.now() + 60_000;
      async function poll(holdId: string) {
        try {
          const { data } = await bookingApi.GET("/transport/reservations/{id}", {
            params: { path: { id: holdId } }, signal,
          });
          if (signal.aborted) return;
          if (data?.status === "CONFIRMED") { finish("confirmed"); return; }
          if (data?.status === "EXPIRED") { finish("expired"); return; }
          if (data?.status === "PAYMENT_PENDING" || data?.status === "CANCELLED") { finish("failed"); return; }
        } catch {
          if (signal.aborted) return;
        }
        if (Date.now() < pollUntil) timer = window.setTimeout(() => void poll(holdId), 2000);
      }

      try {
        const approval = await bookingApi.POST("/holiday/events/{eventId}/trips/{tripId}/hold/{holdId}/payment/confirm", {
          params: { path: { eventId, tripId: checkout.tripId, holdId: checkout.holdId },
            header: { "X-Holiday-Admission": checkout.admission, "X-Holiday-Window": checkout.windowId } },
          body, signal,
        });
        if (signal.aborted) return;
        if (approval.data?.status === "CONFIRMED") { finish("confirmed"); return; }
        if (approval.error?.code === "HOLD_EXPIRED" || approval.error?.code === "ADMISSION_EXPIRED") {
          const { data } = await bookingApi.GET("/transport/reservations/{id}", {
            params: { path: { id: checkout.holdId } }, signal,
          });
          if (signal.aborted) return;
          if (data?.status === "CONFIRMED") { finish("confirmed"); return; }
          if (data?.status !== "CONFIRMING") { finish("expired"); return; }
        } else if (approval.response.status < 500) {
          finish("failed");
          return;
        }
      } catch {
        if (signal.aborted) return;
      }
      setResult("pending");
      void poll(checkout.holdId);
    }

    void settle().catch(() => { if (!signal.aborted) setResult("pending"); });
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [eventId]);

  return <div className="holiday-shell">
    <div className="holiday-page">
      <section className="holiday-card holiday-notice" aria-live="polite">
        <ScreenTitle>{titles[result]}</ScreenTitle>
        {result === "pending" && <p>결제가 확정되면 내 예약에 표시돼요.</p>}
        <p><a href="/reservations">내 예약 보기</a></p>
        {result !== "working" && <p><a href={`/holiday/${encodeURIComponent(eventId)}`}>명절 예매로 돌아가기</a></p>}
      </section>
    </div>
  </div>;
}
