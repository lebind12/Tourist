import { useId } from "react";

type Series = { label: string; color: string; values: number[]; dashed?: boolean };
export function Chart({ title, labels, ticks, series }: { title: string; labels: string[]; ticks: number[]; series: Series[] }) {
  const summary = useId();
  const width = 1090;
  const height = 140;
  const left = 50;
  const top = 16;
  const bottom = 112;
  const max = ticks.at(-1) || 1;
  const x = (index: number) => left + index * (width - left - 32) / Math.max(1, labels.length - 1);
  const y = (value: number) => bottom - (bottom - top) * value / max;
  return <figure className="ops-chart">
    <figcaption>{series.map((entry) => <span key={entry.label}><i style={{ background: entry.color }} />{entry.label}</span>)}</figcaption>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title} aria-describedby={summary}>
      {ticks.map((tick) => <g key={tick}><line x1={left} y1={y(tick)} x2={width - 32} y2={y(tick)} className="ops-chart-grid" />
        <text x={left - 10} y={y(tick) + 4} textAnchor="end">{tick}{max === 100 && series.length > 2 ? "%" : ""}</text></g>)}
      {labels.map((label, index) => <text key={index} x={x(index)} y={132} textAnchor="middle">{label}</text>)}
      {series.map(({ label, color, dashed, values }) => <g key={label}>
        <polyline fill="none" stroke={color} strokeWidth={2.5} strokeDasharray={dashed ? "4 5" : undefined}
          points={values.map((value, index) => `${x(index)},${y(value)}`).join(" ")} />
        {values.map((value, index) => <circle key={index} cx={x(index)} cy={y(value)} r={4.3} fill={color} stroke="var(--color-surface)" strokeWidth={1.6} />)}
      </g>)}
    </svg>
    <p className="ops-sr" id={summary}>{series.map(({ label, values }) => `${label}: ${values.map((value) => Math.round(value * 10) / 10).join(", ")}`).join(". ")}</p>
  </figure>;
}
