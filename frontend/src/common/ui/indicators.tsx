import { useEffect, useRef, useState } from "react";

const badges = {
  CONFIRMED: ["예약 완료", "mint"],
  PAYMENT_CHECKING: ["결제 확인 중", "accent"],
  EXPIRED: ["만료", "warning"],
  CANCELLED: ["취소됨", "muted"],
  GENERATED_REVIEW: ["데모용 생성 리뷰", "mint"],
} as const;

export function Badge({ kind }: { kind: keyof typeof badges }) {
  const [label, tone] = badges[kind];
  return <span className="ui-badge" data-tone={tone}>{label}</span>;
}

const number = new Intl.NumberFormat("ko-KR");

export function PriceTag({ amount, nights }: { amount: number; nights?: number }) {
  const price = `₩${number.format(amount)}`;
  return <span className="ui-price tabular-numbers">
    {nights === undefined ? `1박 최저 ${price}~` : `${nights}박 총액 ${price}`}
  </span>;
}

export function Countdown({ endsAt, label, onExpire }: {
  endsAt: number;
  label: string;
  onExpire?: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const completed = useRef<number | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      const time = Date.now();
      setNow(time);
      const wait = endsAt - time;
      if (wait > 0) timer = setTimeout(tick, wait % 1000 || 1000);
    }
    tick();
    return () => clearTimeout(timer);
  }, [endsAt]);

  useEffect(() => {
    if (remaining === 0 && completed.current !== endsAt) {
      completed.current = endsAt;
      onExpire?.();
    }
  }, [endsAt, remaining, onExpire]);

  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor(remaining / 60) % 60;
  const seconds = remaining % 60;
  const time = (hours ? [hours, minutes, seconds] : [minutes, seconds])
    .map((part) => String(part).padStart(2, "0")).join(":");
  return <span role="timer" aria-label={label} className="tabular-numbers">{time}</span>;
}
