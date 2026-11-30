import type { components } from "../../api/schema";

type Schemas = components["schemas"];
type TossPayment = {
  requestPayment: (request: {
    method: "CARD";
    amount: { currency: "KRW"; value: number };
    orderId: string;
    orderName: string;
    windowTarget: "self";
    successUrl: string;
    failUrl: string;
  }) => Promise<unknown>;
};
type TossFactory = (key: string) => { payment: (customer: { customerKey: string }) => TossPayment };

let sdk: Promise<TossFactory> | undefined;

function loadToss() {
  if (sdk) return sdk;
  sdk = new Promise<TossFactory>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://js.tosspayments.com/v2/standard";
    script.async = true;
    script.onload = () => {
      const factory = (window as Window & { TossPayments?: TossFactory }).TossPayments;
      if (factory) resolve(factory);
      else reject(new Error("결제창을 불러오지 못했어요."));
    };
    script.onerror = () => reject(new Error("결제창을 불러오지 못했어요."));
    document.head.append(script);
  }).catch((error: unknown) => {
    sdk = undefined;
    throw error;
  });
  return sdk;
}

export async function openTossPayment(payment: Schemas["LodgingPayment"], path: string, testOnly = false) {
  const key: unknown = import.meta.env.VITE_TOSS_CLIENT_KEY;
  if (typeof key !== "string" || !key) throw new Error("테스트 결제창 설정을 확인해 주세요.");
  if (testOnly && !/^test_(ck|gck)_/.test(key)) throw new Error("테스트 결제창 설정을 확인해 주세요.");
  const tossPayments = (await loadToss())(key);
  const success = new URL(path, window.location.origin);
  const failure = new URL(path, window.location.origin);
  failure.searchParams.set("payment", "failed");
  await tossPayments.payment({ customerKey: payment.customerKey }).requestPayment({
    method: "CARD", amount: { currency: "KRW", value: payment.amount },
    orderId: payment.orderId, orderName: payment.orderName, windowTarget: "self", successUrl: success.href, failUrl: failure.href,
  });
}

export function returnedPayment(
  query: URLSearchParams,
  reservation: Pick<Schemas["LodgingReservation"], "id" | "amount">,
  kind: "lodging" | "transport",
): Schemas["LodgingPaymentConfirmation"] | undefined {
  const paymentKey = query.get("paymentKey");
  const orderId = query.get("orderId");
  const amount = query.get("amount");
  if (!paymentKey || !orderId || orderId !== kind + "-" + reservation.id
    || amount !== String(reservation.amount)) return;
  return { paymentKey, orderId, amount: reservation.amount };
}
