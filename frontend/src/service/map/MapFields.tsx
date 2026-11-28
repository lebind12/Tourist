import { Minus, Plus } from "lucide-react";

export function Counter({ label, value, max = 8, suffix, onChange }: {
  label: string; value: number; max?: number; suffix: string; onChange: (value: number) => void;
}) {
  return <div className="map-counter">
    <span>{label}</span>
    <button type="button" aria-label={label + " 줄이기"} disabled={value === 1} onClick={() => onChange(value - 1)}><Minus size={12} aria-hidden /></button>
    <output aria-label={label}>{value}{suffix}</output>
    <button type="button" aria-label={label + " 늘리기"} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus size={12} aria-hidden /></button>
  </div>;
}
