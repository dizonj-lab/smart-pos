import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addDays, db, today } from '../db';
import { peso } from '../money';
import { dayHours, heatmap, hourly, openAt, velocity, weekOf, type Metric } from '../dashboard';
import { GlassChart, Toggle } from './Charts';
import Monitor from './Monitor';

type View = 'overview' | 'heatmap' | 'velocity' | 'monitor';
const VIEWS: [View, string][] = [['overview', 'Overview'], ['heatmap', 'Heatmap'], ['velocity', 'Order speed'], ['monitor', 'Sales monitor']];

/** Saved per tablet: the last tab, bar or line, and whether yesterday is overlaid. */
function useLocal<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => { try { const s = localStorage.getItem('smartpos.dash.' + key); return s ? (JSON.parse(s) as T) : init; } catch { return init; } });
  return [v, (x: T) => { setV(x); try { localStorage.setItem('smartpos.dash.' + key, JSON.stringify(x)); } catch { /* private mode */ } }];
}

const dayLabel = (day: string) => new Date(day + 'T12:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' });
const shortPeso = (c: number) => (c >= 100_000_00 ? `₱${(c / 100_000_00).toFixed(1)}M` : c >= 1_000_00 ? `₱${(c / 1_000_00).toFixed(c >= 10_000_00 ? 0 : 1)}k` : `₱${Math.round(c / 100)}`);

/** The Dashboard: tonight at a glance, the weekly purchase heatmap, order speed, and the full sales monitor. */
export default function Dashboard() {
  const [view, setView] = useLocal<View>('view', 'overview');
  const [night, setNight] = useState('');
  const [day, setDay] = useState('');
  const [now, setNow] = useState(Date.now());
  // Before tonight opens (e.g. 3 PM), start on the business day that just ended, which has the numbers.
  useEffect(() => { (async () => { const d = await today(); const { open } = await dayHours(); setNight(d); setDay(Date.now() < openAt(d, open) ? addDays(d, -1) : d); })(); const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  if (!night) return null;
  return (
    <>
      <div className="head">
        <div className="grow"><div className="muted small">Sales, orders and speed · compare with the business day before</div><h1 style={{ fontSize: 28 }}>Dashboard</h1></div>
        <div className="row" role="tablist" aria-label="Dashboard view" style={{ gap: 6 }}>
          {VIEWS.map(([k, l]) => <button key={k} role="tab" aria-selected={view === k} className={'btn' + (view === k ? ' primary' : '')} style={{ height: 46 }} onClick={() => setView(k)}>{l}</button>)}
        </div>
      </div>
      {(view === 'overview' || view === 'velocity') && (
        <div className="row" style={{ gap: 6 }} role="group" aria-label="Business day">
          <button className="btn ghost" aria-label="Day before" onClick={() => setDay(addDays(day, -1))}>‹</button>
          <strong style={{ minWidth: 150, textAlign: 'center' }}>{day === night ? 'Tonight' : dayLabel(day)}</strong>
          <button className="btn ghost" aria-label="Next day" disabled={day >= night} onClick={() => setDay(addDays(day, 1))}>›</button>
          {day !== night && <button className="pill" onClick={() => setDay(night)}>Back to tonight</button>}
        </div>
      )}
      <div className="scroll dash-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 }}>
        {view === 'overview' && <Overview day={day} now={now} />}
        {view === 'heatmap' && <Heatmap night={night} />}
        {view === 'velocity' && <Speed day={day} now={now} />}
        {view === 'monitor' && <Monitor embedded />}
      </div>
    </>
  );
}

function ChartControls({ kind, setKind, overlay, setOverlay, metric, setMetric }: { kind: 'bar' | 'line'; setKind: (k: 'bar' | 'line') => void; overlay: boolean; setOverlay: (v: boolean) => void; metric?: Metric; setMetric?: (m: Metric) => void }) {
  return (
    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
      {metric && setMetric && <Toggle label="Show" value={metric} onChange={setMetric} options={[['sales', 'Sales'], ['orders', 'Orders']]} />}
      <Toggle label="Chart" value={kind} onChange={setKind} options={[['bar', 'Bars'], ['line', 'Line']]} />
      <button className={'pill' + (overlay ? ' on' : '')} aria-pressed={overlay} onClick={() => setOverlay(!overlay)} style={{ height: 40 }}>{overlay ? '✓ ' : ''}Last business day</button>
    </div>
  );
}

function Stat({ label, value, now, before, sub }: { label: string; value: string; now?: number; before?: number; sub?: string }) {
  let delta = sub, color: string | undefined;
  if (now !== undefined && before !== undefined) {
    if (!before) delta = now ? 'new' : '—';
    else { const pct = Math.round(((now - before) / before) * 100); delta = `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs last business day`; color = pct > 0 ? 'var(--ok)' : pct < 0 ? 'var(--bad)' : undefined; }
  }
  return (
    <div className="glass" style={{ padding: '12px 16px', flex: '1 1 170px', display: 'flex', flexDirection: 'column', gap: 2, background: 'linear-gradient(160deg, color-mix(in srgb, var(--a) 22%, transparent), rgba(255,255,255,.03))' }}>
      <span className="muted small">{label}</span>
      <strong style={{ fontSize: 26 }}>{value}</strong>
      {delta && <span className="small" style={{ color }}>{delta}</span>}
    </div>
  );
}

function Overview({ day, now }: { day: string; now: number }) {
  const [metric, setMetric] = useLocal<Metric>('metric', 'sales');
  const [kind, setKind] = useLocal<'bar' | 'line'>('kind', 'bar');
  const [overlay, setOverlay] = useLocal('overlay', true);
  const h = useLiveQuery(async () => { await db.sales.count(); return hourly(day, metric, now); }, [day, metric, now]);
  if (!h) return null;
  const fmt = metric === 'sales' ? shortPeso : (v: number) => String(Math.round(v));
  return (
    <>
      <section className="row" style={{ gap: 10, flexWrap: 'wrap' }} aria-label="Totals">
        <Stat label={h.running ? 'Sales so far' : 'Sales'} value={peso(h.kpi.gross)} now={h.kpi.gross} before={h.prevKpi.gross} />
        <Stat label="Orders" value={String(h.kpi.orders)} now={h.kpi.orders} before={h.prevKpi.orders} />
        <Stat label="Average order" value={peso(h.kpi.avg)} now={h.kpi.avg} before={h.prevKpi.avg} />
        <Stat label="Busiest hour" value={busiest(h.labels, h.cur)} sub={`last business day ${busiest(h.labels, h.prev)}`} />
      </section>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 3fr) minmax(240px, 1fr)', gap: 12 }}>
        <section className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }} aria-label="Sales by hour">
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 18 }}>{metric === 'sales' ? 'Sales' : 'Orders'} by hour</strong>
            <ChartControls kind={kind} setKind={setKind} overlay={overlay} setOverlay={setOverlay} metric={metric} setMetric={setMetric} />
          </div>
          <GlassChart labels={h.labels} kind={kind} fmt={fmt} mark={h.nowIndex} height={290}
            series={[{ name: h.running ? 'tonight' : dayLabel(day), values: h.cur }, ...(overlay ? [{ name: dayLabel(h.prevDay), values: h.prev, ghost: true }] : [])]} />
          {overlay && <Legend a={h.running ? 'Tonight' : dayLabel(day)} b={dayLabel(h.prevDay)} />}
        </section>
        <section className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }} aria-label="Top dishes">
          <strong style={{ fontSize: 18 }}>Top dishes</strong>
          {!h.top.length && <span className="muted">No sales yet.</span>}
          {h.top.map((t) => (
            <div key={t.name} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div className="row small" style={{ justifyContent: 'space-between' }}><span>{t.name}</span><strong>{peso(t.amt)}</strong></div>
              <div style={{ height: 6, borderRadius: 6, background: 'var(--tile)' }}><div style={{ width: `${(t.amt / h.top[0].amt) * 100}%`, height: '100%', borderRadius: 6, background: 'linear-gradient(90deg, var(--a), var(--a2))' }} /></div>
              <span className="muted small">{t.qty} sold</span>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

const busiest = (labels: string[], v: number[]) => { const m = Math.max(...v); return m > 0 ? labels[v.indexOf(m)] : '—'; };
function Legend({ a, b }: { a: string; b: string }) {
  return <div className="row muted small" style={{ gap: 14 }}><span><Dot c="linear-gradient(180deg, var(--a2), var(--a))" /> {a}</span><span><Dot c="#F7C886" /> {b}</span></div>;
}
function Dot({ c }: { c: string }) { return <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 4, background: c, verticalAlign: 'middle', marginRight: 4 }} />; }

/**
 * Order speed, read like a speedometer: the big gauge is orders in the last hour, against the busiest hour seen,
 * with how it compares with the same time on the last business day. The chart is the same "orders per hour"
 * measured every 15 minutes, so the line is smooth and the unit is one people already use.
 */
function Speed({ day, now }: { day: string; now: number }) {
  const [kind, setKind] = useLocal<'bar' | 'line'>('vkind', 'line');
  const [overlay, setOverlay] = useLocal('voverlay', true);
  const v = useLiveQuery(async () => { await db.sales.count(); return velocity(day, 15, now); }, [day, now]);
  if (!v) return null;
  const t = (ms: number) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  const diff = v.running && v.perHourNow !== null && v.prevAtSameTime !== null ? v.perHourNow - v.prevAtSameTime : null;
  return (
    <>
      <section className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'stretch' }} aria-label="Order speed">
        {v.running && v.perHourNow !== null && (
          <div className="glass" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 16, flex: '2 1 360px' }}>
            <Gauge value={v.perHourNow} max={v.peakEver} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="muted small">Speed now</span>
              <strong style={{ fontSize: 30, lineHeight: 1 }}>{v.perHourNow} <span style={{ fontSize: 15, fontWeight: 600 }}>orders an hour</span></strong>
              {diff !== null && (
                <span style={{ fontWeight: 700, color: diff > 0 ? 'var(--ok)' : diff < 0 ? 'var(--warn)' : 'var(--mut)' }}>
                  {diff > 0 ? `▲ ${diff} faster` : diff < 0 ? `▼ ${-diff} slower` : 'Same pace'} than last business day at this time ({v.prevAtSameTime})
                </span>
              )}
              <span className="muted small">{v.last15} orders in the last 15 minutes</span>
            </div>
          </div>
        )}
        <Stat label="Average per hour" value={String(v.avgPerHour)} sub={`${v.orders} orders${v.running ? ' so far' : ''}`} />
        <Stat label="Busiest hour" value={v.peak ? `${v.peak.perHour} an hour` : '—'} sub={v.peak ? `${t(v.peak.at)} to ${t(v.peak.until)}` : undefined} />
        {!v.running && <Stat label="Orders vs last business day" value={`${v.orders} / ${v.prevOrders}`} />}
      </section>
      <section className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }} aria-label="Orders per hour through the day">
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <strong style={{ fontSize: 18 }}>Orders per hour, through the day</strong>
            <span className="muted small">Checked every 15 minutes: each point counts the orders in the hour before it.</span>
          </div>
          <ChartControls kind={kind} setKind={setKind} overlay={overlay} setOverlay={setOverlay} />
        </div>
        <GlassChart labels={v.labels} kind={kind} fmt={(x) => String(Math.round(x))} height={320} mark={v.nowIndex}
          series={[{ name: 'orders an hour', values: v.rate }, ...(overlay ? [{ name: 'last business day', values: v.prevRate, ghost: true }] : [])]} />
        {overlay && <Legend a={v.running ? 'Tonight' : dayLabel(day)} b={dayLabel(addDays(day, -1))} />}
        <p className="muted small" style={{ margin: 0 }}>Use it to time deliveries: when the line climbs toward the busiest hour, the kitchen should already be sending the next batch.</p>
      </section>
    </>
  );
}

/** A half-circle speedometer: green when quiet, amber when busy, red near the busiest hour seen. */
function Gauge({ value, max }: { value: number; max: number }) {
  const f = Math.max(0, Math.min(1, value / max));
  const R = 52, cx = 64, cy = 62;
  const pt = (k: number) => [cx - R * Math.cos(Math.PI * k), cy - R * Math.sin(Math.PI * k)];
  const arc = (k0: number, k1: number) => { const [x0, y0] = pt(k0), [x1, y1] = pt(k1); return `M${x0},${y0} A${R},${R} 0 0 1 ${x1},${y1}`; };
  const [nx, ny] = [cx - (R - 12) * Math.cos(Math.PI * f), cy - (R - 12) * Math.sin(Math.PI * f)];
  return (
    <svg width="128" height="74" viewBox="0 0 128 74" role="img" aria-label={`${value} orders an hour, ${Math.round(f * 100)}% of the busiest hour`}>
      <path d={arc(0, 0.5)} stroke="rgba(34,197,94,.55)" strokeWidth="10" fill="none" strokeLinecap="round" />
      <path d={arc(0.5, 0.8)} stroke="rgba(245,158,11,.65)" strokeWidth="10" fill="none" />
      <path d={arc(0.8, 1)} stroke="rgba(239,68,68,.7)" strokeWidth="10" fill="none" strokeLinecap="round" />
      <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="5" fill="#fff" />
      <text x="10" y="73" fontSize="9" fill="var(--mut)">Quiet</text>
      <text x="118" y="73" fontSize="9" fill="var(--mut)" textAnchor="end">Rush</text>
    </svg>
  );
}

/** Weekday × hour: when customers buy. Scroll back week by week. */
function Heatmap({ night }: { night: string }) {
  const [metric, setMetric] = useLocal<Metric>('hmetric', 'orders');
  const thisWeek = weekOf(night);
  const [week, setWeek] = useState(thisWeek);
  const [sel, setSel] = useState<{ r: number; c: number } | null>(null);
  const h = useLiveQuery(async () => { await db.sales.count(); return heatmap(week); }, [week]);
  if (!h) return null;
  const grid = metric === 'orders' ? h.orders : h.sales;
  const max = Math.max(1, ...grid.flat());
  const fmt = metric === 'orders' ? (v: number) => String(v) : shortPeso;
  const rowTotal = (r: number) => grid[r].reduce((a, b) => a + b, 0);
  const colTotal = (c: number) => grid.reduce((a, row) => a + row[c], 0);
  const cell = (v: number) => {
    const f = v / max;
    return v === 0 ? 'rgba(255,255,255,.04)' : `linear-gradient(160deg, color-mix(in srgb, var(--a2) ${Math.round(20 + f * 80)}%, transparent), color-mix(in srgb, var(--a) ${Math.round(15 + f * 75)}%, transparent))`;
  };
  const endLabel = dayLabel(addDays(week, 6));
  return (
    <section className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }} aria-label="Purchase heatmap">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn ghost" aria-label="Week before" onClick={() => { setWeek(addDays(week, -7)); setSel(null); }}>‹</button>
          <strong style={{ minWidth: 220, textAlign: 'center' }}>{week === thisWeek ? 'This week' : `${dayLabel(week)} – ${endLabel}`}</strong>
          <button className="btn ghost" aria-label="Next week" disabled={week >= thisWeek} onClick={() => { setWeek(addDays(week, 7)); setSel(null); }}>›</button>
          {week !== thisWeek && <button className="pill" onClick={() => setWeek(thisWeek)}>This week</button>}
        </div>
        <Toggle label="Show" value={metric} onChange={setMetric} options={[['orders', 'Number of orders'], ['sales', 'Total sales']]} />
      </div>
      <div style={{ overflowX: 'auto' }}>
        <div style={{ display: 'grid', gridTemplateColumns: `86px repeat(${h.hours.length}, minmax(34px, 1fr)) 70px`, gap: 4, minWidth: 86 + h.hours.length * 38 + 70 }} role="grid" aria-label={`${metric === 'orders' ? 'Orders' : 'Sales'} by weekday and hour`}>
          <span />
          {h.labels.map((l, c) => <span key={c} className="muted small" style={{ textAlign: 'center', whiteSpace: 'nowrap', opacity: c >= h.openHours ? 0.55 : 1 }}>{l.replace(' ', '')}</span>)}
          <span className="muted small" style={{ textAlign: 'right' }}>Total</span>
          {h.days.map((d, r) => (
            <div key={d} role="row" style={{ display: 'contents' }}>
              <span className="small" style={{ alignSelf: 'center', fontWeight: 600 }}>{(() => { const x = new Date(d + 'T12:00'); return `${x.toLocaleDateString('en-PH', { weekday: 'short' })} ${x.getDate()}`; })()}</span>
              {grid[r].map((v, c) => (
                <button key={c} role="gridcell" aria-label={`${dayLabel(d)} ${h.labels[c]}${c >= h.openHours ? ' (closed)' : ''}: ${fmt(v)}`} onClick={() => setSel({ r, c })}
                  style={{ height: 38, border: 0, borderRadius: 9, background: v === 0 && c >= h.openHours ? 'repeating-linear-gradient(135deg, rgba(255,255,255,.05) 0 4px, transparent 4px 8px)' : cell(v), color: v / max > 0.55 ? '#fff' : 'var(--mut)', fontSize: 11, fontWeight: 600, boxShadow: sel?.r === r && sel?.c === c ? 'inset 0 0 0 2px #fff' : v === max ? '0 0 14px color-mix(in srgb, var(--a2) 60%, transparent)' : 'inset 0 1px 0 rgba(255,255,255,.12)' }}>
                  {v ? fmt(v) : c < h.openHours && d <= night ? '0' : ''}
                </button>
              ))}
              <span className="small" style={{ alignSelf: 'center', textAlign: 'right', fontWeight: 700 }}>{fmt(rowTotal(r))}</span>
            </div>
          ))}
          <span className="muted small">Total</span>
          {h.hours.map((_, c) => <span key={c} className="muted small" style={{ textAlign: 'center' }}>{fmt(colTotal(c))}</span>)}
          <span />
        </div>
      </div>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div className="row small muted" style={{ gap: 8, flexWrap: 'wrap' }}>Fewer<span style={{ width: 160, height: 10, borderRadius: 6, background: 'linear-gradient(90deg, rgba(255,255,255,.06), color-mix(in srgb, var(--a) 60%, transparent), var(--a2))' }} />More<span style={{ width: 22, height: 12, borderRadius: 4, marginLeft: 10, background: 'repeating-linear-gradient(135deg, rgba(255,255,255,.18) 0 3px, transparent 3px 6px)' }} />Closed hours</div>
        {sel && <span className="small"><strong>{dayLabel(h.days[sel.r])}, {h.labels[sel.c]}</strong>: {h.orders[sel.r][sel.c]} orders · {peso(h.sales[sel.r][sel.c])}</span>}
      </div>
    </section>
  );
}
