// Minimal dependency-free SVG charts.
import { useState } from 'react';

export function BarChart({ data, height = 140, format = (v: number) => String(Math.round(v)), color = 'rgb(var(--brand-600))' }: { data: { label: string; value: number; secondary?: number }[]; height?: number; format?: (v: number) => string; color?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => Math.max(d.value, d.secondary ?? 0)));
  const w = 100 / Math.max(1, data.length);
  return (
    <div className="relative">
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
        {[0.25, 0.5, 0.75].map((g) => <line key={g} x1="0" x2="100" y1={height * g} y2={height * g} stroke="#e2e8f0" strokeWidth="0.3" vectorEffect="non-scaling-stroke" />)}
        {data.map((d, i) => {
          const h = (d.value / max) * (height - 4);
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={i * w} y={0} width={w} height={height} fill="transparent" />
              <rect x={i * w + w * 0.15} y={height - h} width={w * 0.7} height={h} rx="0.6" fill={color} opacity={hover === null || hover === i ? 1 : 0.45} />
              {d.secondary !== undefined && <rect x={i * w + w * 0.15} y={height - (d.secondary / max) * (height - 4)} width={w * 0.7} height={(d.secondary / max) * (height - 4)} rx="0.6" fill="#f59e0b" opacity={0.85} />}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex text-[10px] text-slate-400">
        {data.map((d, i) => <div key={i} className="truncate text-center" style={{ width: `${w}%` }}>{data.length > 14 && i % Math.ceil(data.length / 7) ? '' : d.label}</div>)}
      </div>
      {hover !== null && (
        <div className="pointer-events-none absolute top-0 rounded bg-slate-900 px-2 py-1 text-xs text-white" style={{ left: `min(calc(${hover * w}% ), calc(100% - 120px))` }}>
          {data[hover].label}: {format(data[hover].value)}{data[hover].secondary !== undefined ? ` · ${format(data[hover].secondary!)}` : ''}
        </div>
      )}
    </div>
  );
}

export function Spark({ values, color = 'rgb(var(--brand-600))', height = 36 }: { values: number[]; color?: string; height?: number }) {
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 100},${height - (v / max) * (height - 3) - 1}`).join(' ');
  return (
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function SplitBar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = Math.max(1, parts.reduce((a, p) => a + p.value, 0));
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100">
        {parts.map((p) => <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={`${p.label}: ${p.value}`} />)}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
        {parts.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.label} <b>{p.value}</b></span>
        ))}
      </div>
    </div>
  );
}
