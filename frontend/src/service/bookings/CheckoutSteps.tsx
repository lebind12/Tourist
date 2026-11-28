import { Check } from "lucide-react";

const steps = ["장바구니", "객실 확정", "결제", "결제 확인 중", "완료"] as const;

export function CheckoutSteps({ current }: { current: typeof steps[number] }) {
  const active = steps.indexOf(current);
  return <nav className="checkout-progress" aria-label="예약 진행 단계">
    <ol>{steps.map((step, index) => <li key={step} aria-current={index === active ? "step" : undefined} data-done={index < active}>
      <span className="checkout-step-number" aria-hidden="true">{index < active ? <Check size={14} /> : index + 1}</span>
      <span>{step}</span>
    </li>)}</ol>
  </nav>;
}
