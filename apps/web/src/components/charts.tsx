import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * Small SVG charts for the dashboard. No chart library: thin marks, one y-axis, a legend whenever there is
 * more than one series, a hover tooltip on every mark, and a "Show as table" switch on every chart.
 * Colours come from .viz in pages/dashboard.css (s1, s2, s3 = series; s0 = "no choice"; mag = magnitude).
 */
export type Tone = "s1" | "s2" | "s3" | "s0";
export interface Series { key: string; label: string; tone: Tone; values: (number | null)[] }

const fmt = (n: number | null | undefined, unit = "") => (n == null ? "–" : `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}${unit}`);
export const fmtNumber = (n: number | null | undefined) => fmt(n);

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Round the axis maximum up to a tidy number and return about four ticks. */
function ticks(max: number, pct: boolean) {
  if (pct) return { top: 100, steps: [0, 25, 50, 75, 100] };
  if (max <= 0) return { top: 4, steps: [0, 1, 2, 3, 4] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = step * Math.ceil(max / step);
  const steps: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) steps.push(Math.round(v * 100) / 100);
  return { top, steps };
}
const short = (n: number) => (n >= 1e6 ? `${Math.round(n / 1e5) / 10}M` : n >= 1e4 ? `${Math.round(n / 100) / 10}k` : n.toLocaleString());

export function Legend({ items }: { items: { label: string; tone: Tone }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-sm b-${i.tone}`} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** A card with a title, optional note, and a switch between the chart and a table of the same numbers. */
export function ChartCard({ title, note, legend, table, children, actions }: {
  title: string; note?: ReactNode; legend?: { label: string; tone: Tone }[]; table?: { head: string[]; rows: (string | number)[][] };
  children: ReactNode; actions?: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="viz print-break flex min-w-0 flex-col gap-3 rounded-xl border border-rule bg-surface p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{title}</h3>
          {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
        </div>
        <div className="no-print flex items-center gap-3">
          {actions}
          {table && (
            <button type="button" className="text-xs font-semibold text-notary underline-offset-2 hover:underline" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
              {asTable ? "Show chart" : "Show as table"}
            </button>
          )}
        </div>
      </div>
      {legend && legend.length > 1 && !asTable && <Legend items={legend} />}
      {asTable && table ? (
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-sm">
            <thead><tr>{table.head.map((h, i) => <th key={h} className={`px-2 py-1.5 ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
            <tbody>
              {table.rows.map((r, ri) => (
                <tr key={ri} className="border-t border-rule">
                  {r.map((c, ci) => <td key={ci} className={`px-2 py-1.5 ${ci ? "text-right tabular-nums" : ""}`}>{typeof c === "number" ? fmt(c) : c}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : children}
    </section>
  );
}

/**
 * Columns over time: stacked (parts of one total), grouped (side by side), or lines.
 * `labels` are the period buckets; every series has one value per bucket.
 */
export function TimeChart({ labels, series, kind, unit = "", height = 200, label }: {
  labels: string[]; series: Series[]; kind: "stacked" | "grouped" | "lines"; unit?: string; height?: number; label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const clip = useId();
  const pad = { l: 40, r: 8, t: 8, b: 24 };
  const iw = width - pad.l - pad.r, ih = height - pad.t - pad.b;
  const n = labels.length;
  const totals = labels.map((_, i) => series.reduce((t, s) => t + (s.values[i] ?? 0), 0));
  const max = kind === "stacked" ? Math.max(0, ...totals) : Math.max(0, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
  const { top, steps } = ticks(max, unit === "%");
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const band = iw / Math.max(1, n);
  const x = (i: number) => pad.l + band * i + band / 2;
  const barW = Math.max(2, Math.min(28, band * (kind === "grouped" ? 0.8 : 0.62)));
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 64))));
  const empty = max === 0;

  const tipLeft = hover == null ? 0 : Math.min(Math.max(x(hover) - 80, 0), width - 170);
  return (
    <div ref={ref} className="relative w-full min-w-0" onMouseLeave={() => setHover(null)}>
      <svg width={width} height={height} role="img" aria-label={label} className="block overflow-visible">
        <defs><clipPath id={clip}><rect x={pad.l} y={pad.t - 2} width={iw} height={ih + 2} /></clipPath></defs>
        {steps.map((s) => (
          <g key={s}>
            <line x1={pad.l} x2={width - pad.r} y1={y(s)} y2={y(s)} className="grid-line" />
            <text x={pad.l - 6} y={y(s) + 3.5} textAnchor="end" className="fill-muted text-[10px] tabular-nums">{unit === "%" ? `${s}%` : short(s)}</text>
          </g>
        ))}
        {labels.map((l, i) => i % every === 0 ? (
          <text key={l} x={x(i)} y={height - 6} textAnchor="middle" className="fill-muted text-[10px]">{l}</text>
        ) : null)}
        {hover != null && <rect x={pad.l + band * hover} y={pad.t} width={band} height={ih} className="fill-ink/5" />}
        <g clipPath={`url(#${clip})`}>
          {kind === "stacked" && labels.map((_, i) => {
            let acc = 0;
            const segs = series.map((s) => { const v = s.values[i] ?? 0; const y0 = y(acc); acc += v; return { s, v, y0, y1: y(acc) }; }).filter((g) => g.v > 0);
            return segs.map((g, k) => {
              const h = Math.max(0, g.y0 - g.y1 - (k < segs.length - 1 ? 1 : 0));
              const isTop = k === segs.length - 1;
              return isTop
                ? <path key={g.s.key + i} d={roundedTop(x(i) - barW / 2, g.y1, barW, h)} className={`f-${g.s.tone}`} />
                : <rect key={g.s.key + i} x={x(i) - barW / 2} y={g.y1 + 1} width={barW} height={h} className={`f-${g.s.tone}`} />;
            });
          })}
          {kind === "grouped" && labels.map((_, i) => series.map((s, k) => {
            const v = s.values[i] ?? 0; if (!v) return null;
            const w = barW / series.length - 1;
            return <path key={s.key + i} d={roundedTop(x(i) - barW / 2 + k * (w + 2), y(v), w, y(0) - y(v))} className={`f-${s.tone}`} />;
          }))}
          {kind === "lines" && series.map((s) => {
            const pts = s.values.map((v, i) => (v == null ? null : [x(i), y(v)] as const));
            let d = "", pen = false;
            for (const p of pts) { if (!p) { pen = false; continue; } d += `${pen ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`; pen = true; }
            return (
              <g key={s.key}>
                <path d={d} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className={`k-${s.tone}`} />
                {pts.map((p, i) => p && (n <= 16 || hover === i) ? <circle key={i} cx={p[0]} cy={p[1]} r={hover === i ? 4.5 : 3} strokeWidth={2} className={`f-${s.tone} surface-ring`} /> : null)}
              </g>
            );
          })}
        </g>
        {labels.map((l, i) => (
          <rect key={`hit-${l}`} x={pad.l + band * i} y={pad.t} width={band} height={ih} fill="transparent"
            onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={-1} />
        ))}
      </svg>
      {empty && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted">No data in this period yet.</p>}
      {hover != null && !empty && (
        <div role="tooltip" className="pointer-events-none absolute top-0 z-10 w-[170px] rounded-md border border-rule bg-surface px-3 py-2 text-xs shadow-lift" style={{ left: tipLeft }}>
          <p className="mb-1 font-semibold">{labels[hover]}</p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 text-muted"><span aria-hidden="true" className={`h-2 w-2 rounded-sm b-${s.tone}`} />{s.label}</span>
              <span className="font-semibold tabular-nums">{fmt(s.values[hover], unit)}</span>
            </p>
          ))}
          {kind === "stacked" && <p className="mt-1 flex justify-between border-t border-rule pt-1 text-muted"><span>Total</span><span className="font-semibold tabular-nums text-ink">{fmt(totals[hover])}</span></p>}
        </div>
      )}
    </div>
  );
}

function roundedTop(x: number, y: number, w: number, h: number) {
  if (h <= 0 || w <= 0) return "";
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** Horizontal bars for comparing a handful of named things. One hue; the value is printed at the end. */
export function BarList({ items, unit = "", max, label }: {
  items: { key: string; label: ReactNode; value: number | null; note?: ReactNode; tone?: "mag" | "danger" | "caution" }[];
  unit?: string; max?: number; label: string;
}) {
  const top = max ?? Math.max(1, ...items.map((i) => i.value ?? 0));
  return (
    <ul className="flex flex-col gap-2.5" aria-label={label}>
      {items.map((i) => {
        const w = i.value == null ? 0 : Math.max(i.value > 0 ? 1.5 : 0, (i.value / top) * 100);
        return (
          <li key={i.key} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm" title={`${typeof i.label === "string" ? i.label : i.key}: ${fmt(i.value, unit)}`}>
            <span className="truncate">{i.label}</span>
            <span className="relative h-2.5 overflow-hidden rounded-full bg-rule/60">
              <span className={`absolute inset-y-0 left-0 rounded-full ${i.tone === "danger" ? "bg-danger" : i.tone === "caution" ? "bg-caution" : "b-mag"}`} style={{ width: `${w}%` }} />
            </span>
            <span className="min-w-[3.5rem] text-right tabular-nums">
              <span className="font-semibold">{fmt(i.value, unit)}</span>
              {i.note && <span className="block text-[11px] leading-tight text-muted">{i.note}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** One 100% bar split into parts, with each part named and its share printed underneath. */
export function SplitBar({ parts, label }: { parts: { key: string; label: string; tone: Tone; value: number }[]; label: string }) {
  const total = parts.reduce((t, p) => t + p.value, 0);
  const [hover, setHover] = useState<string | null>(null);
  const share = (v: number) => (total ? Math.round((v / total) * 1000) / 10 : 0);
  return (
    <div className="viz flex flex-col gap-3">
      <div className="flex h-4 w-full gap-[2px] overflow-hidden rounded-full bg-rule/60" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${share(p.value)}%`).join(", ")}`}>
        {total > 0 && parts.filter((p) => p.value > 0).map((p) => (
          <span key={p.key} className={`h-full b-${p.tone} ${hover && hover !== p.key ? "opacity-40" : ""}`} style={{ width: `${(p.value / total) * 100}%` }}
            onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)} title={`${p.label}: ${share(p.value)}% (${p.value.toLocaleString()})`} />
        ))}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        {parts.map((p) => (
          <div key={p.key} onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)}>
            <dt className="flex items-center gap-1.5 text-xs text-muted"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-sm b-${p.tone}`} />{p.label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{share(p.value)}%<span className="ml-1.5 text-xs font-normal text-muted">{p.value.toLocaleString()}</span></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
