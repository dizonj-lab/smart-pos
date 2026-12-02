import { useEffect, useId, useRef, useState } from 'react';

/** Width of an element, kept up to date, so charts draw at real pixels on any tablet. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export interface Series { name: string; values: number[]; ghost?: boolean }

/** A smooth path through points (cubic curves with level tangents, so it never overshoots below zero). */
function smooth(pts: [number, number][]) {
  if (!pts.length) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const mx = (x0 + x1) / 2;
    d += ` C${mx},${y0} ${mx},${y1} ${x1},${y1}`;
  }
  return d;
}

/**
 * Glass-style chart: gradient bars or a gradient line with a soft area, an optional ghost series (the business day
 * before) as faint bars or a dashed line, light grid lines, and a tap-or-hover readout.
 */
export function GlassChart({ labels, series, kind, fmt, height = 260, mark }: { labels: string[]; series: Series[]; kind: 'bar' | 'line'; fmt: (v: number) => string; height?: number; mark?: number | null }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const id = useId().replace(/:/g, '');
  const [hover, setHover] = useState<number | null>(null);
  const main = series.find((s) => !s.ghost);
  const ghost = series.find((s) => s.ghost);
  const n = labels.length;
  const padL = 56, padR = 12, padT = 14, padB = 30;
  const iw = W - padL - padR, ih = height - padT - padB;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const nice = (() => { const p = Math.pow(10, Math.floor(Math.log10(max))); const m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; })();
  const x = (i: number) => padL + (iw / n) * (i + 0.5);
  const y = (v: number) => padT + ih - (v / nice) * ih;
  const bw = Math.max(3, (iw / n) * (ghost && kind === 'bar' ? 0.42 : 0.62));
  const every = Math.max(1, Math.ceil(n / Math.max(4, Math.floor(iw / 64))));
  const pts = (s?: Series) => (s ? s.values.map((v, i) => [x(i), y(v)] as [number, number]) : []);
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const i = Math.floor(((e.clientX - r.left - padL) / iw) * n);
    setHover(i >= 0 && i < n ? i : null);
  };
  const mp = pts(main);
  return (
    <div ref={ref} style={{ position: 'relative', width: '100%' }}>
      <svg width={W} height={height} role="img" aria-label={`${main?.name ?? 'Chart'}${ghost ? ` compared with ${ghost.name}` : ''}`} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)} style={{ display: 'block', touchAction: 'pan-y' }}>
        <defs>
          <linearGradient id={`bar${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--a2)" stopOpacity=".95" /><stop offset="1" stopColor="var(--a)" stopOpacity=".35" /></linearGradient>
          <linearGradient id={`area${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--a)" stopOpacity=".45" /><stop offset="1" stopColor="var(--a)" stopOpacity="0" /></linearGradient>
          <linearGradient id={`line${id}`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="var(--a)" /><stop offset="1" stopColor="var(--a2)" /></linearGradient>
          <linearGradient id={`ghost${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F7C886" stopOpacity=".55" /><stop offset="1" stopColor="#F7C886" stopOpacity=".12" /></linearGradient>
          <filter id={`glow${id}`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={padL} x2={W - padR} y1={y(nice * f)} y2={y(nice * f)} stroke="rgba(255,255,255,.10)" strokeDasharray={f ? '3 5' : undefined} />
            <text x={padL - 8} y={y(nice * f) + 4} textAnchor="end" fontSize="11" fill="var(--mut)">{fmt(nice * f)}</text>
          </g>
        ))}
        {mark !== undefined && mark !== null && mark < n && <rect x={padL + (iw / n) * mark} y={padT} width={iw / n} height={ih} fill="rgba(255,255,255,.06)" rx="6" />}
        {hover !== null && <rect x={padL + (iw / n) * hover} y={padT} width={iw / n} height={ih} fill="rgba(255,255,255,.08)" rx="6" />}
        {kind === 'bar' ? (
          <>
            {ghost?.values.map((v, i) => <rect key={'g' + i} x={x(i) + (main ? 1 : -bw / 2)} y={y(v)} width={bw} height={Math.max(0, padT + ih - y(v))} rx={Math.min(6, bw / 2)} fill={`url(#ghost${id})`} />)}
            {main?.values.map((v, i) => <rect key={i} x={x(i) - (ghost ? bw + 1 : bw / 2)} y={y(v)} width={bw} height={Math.max(0, padT + ih - y(v))} rx={Math.min(6, bw / 2)} fill={`url(#bar${id})`} stroke="rgba(255,255,255,.25)" strokeWidth=".6" />)}
          </>
        ) : (
          <>
            {ghost && <path d={smooth(pts(ghost))} fill="none" stroke="#F7C886" strokeOpacity=".8" strokeWidth="2" strokeDasharray="6 6" />}
            {main && mp.length > 0 && <path d={`${smooth(mp)} L${mp[mp.length - 1][0]},${padT + ih} L${mp[0][0]},${padT + ih} Z`} fill={`url(#area${id})`} />}
            {main && <path d={smooth(mp)} fill="none" stroke={`url(#line${id})`} strokeWidth="3" strokeLinecap="round" filter={`url(#glow${id})`} />}
            {mp.map(([px, py], i) => <circle key={i} cx={px} cy={py} r={hover === i ? 5 : n > 40 ? 0 : 2.5} fill="var(--a2)" stroke="#fff" strokeWidth={hover === i ? 2 : 0} />)}
          </>
        )}
        {labels.map((l, i) => (i % every === 0 && l ? <text key={i} x={x(i)} y={height - 9} textAnchor="middle" fontSize="11" fill="var(--mut)">{l}</text> : null))}
      </svg>
      {hover !== null && (
        <div className="glass small" style={{ position: 'absolute', top: 6, left: Math.min(Math.max(padL, x(hover) - 80), W - 170), width: 160, padding: '6px 10px', pointerEvents: 'none', borderRadius: 12 }}>
          <div className="muted">{labels[hover] || labelNear(labels, hover)}</div>
          {main && <div><strong>{fmt(main.values[hover] ?? 0)}</strong> {main.name}</div>}
          {ghost && <div style={{ color: '#F7C886' }}>{fmt(ghost.values[hover] ?? 0)} {ghost.name}</div>}
        </div>
      )}
    </div>
  );
}
const labelNear = (labels: string[], i: number) => { for (let k = i; k >= 0; k--) if (labels[k]) return `${labels[k]} +${(i - k) * 15} min`; return ''; };

/** Two or more buttons that work like tabs, glass style. */
export function Toggle<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="row" role="group" aria-label={label} style={{ gap: 4, padding: 3, borderRadius: 999, background: 'var(--tile)' }}>
      {options.map(([k, l]) => <button key={k} className={'pill' + (value === k ? ' on' : '')} aria-pressed={value === k} onClick={() => onChange(k)} style={{ height: 34 }}>{l}</button>)}
    </div>
  );
}
