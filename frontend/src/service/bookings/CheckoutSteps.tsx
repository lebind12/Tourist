import { Check } from "lucide-react";

const steps = ["장바구니", "객실 확정", "결제", "결제 확인 중", "완료"] as const;

export function CheckoutSteps({ current, transport = false }: { current: typeof steps[number] | "좌석 선택"; transport?: boolean }) {
  const labels = transport ? steps.map((step) => step === "객실 확정" ? "좌석 선택" : step) : steps;
  const active = labels.findIndex((step) => step === current);
  return <nav className="checkout-progress" aria-label="예약 진행 단계">
    <ol>{labels.map((step, index) => <li key={step} aria-current={index === active ? "step" : undefined} data-done={index < active}>
      <span className="checkout-step-number" aria-hidden="true">{index < active ? <Check size={14} /> : index + 1}</span>
      <span>{step}</span>
    </li>)}</ol>
  </nav>;
}
