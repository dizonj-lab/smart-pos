import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, today } from '../db';
import { peso } from '../money';
import { useSettings } from '../ui';
import { DEFAULT_SHIFTS, describeShift } from '../shifts';
import { buildMonitor, hourLabel, preset, type Group, type Kpis, type Range } from '../monitor';

type Preset = 'tonight' | 'yesterday' | '7d' | '8w' | '6m' | 'custom';
const PRESETS: [Preset, string][] = [['tonight', 'Tonight'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['8w', 'Last 8 weeks'], ['6m', 'Last 6 months'], ['custom', 'Custom']];
const GROUPS: [Group, string][] = [['hour', 'By hour'], ['day', 'By day'], ['week', 'By week'], ['month', 'By month']];
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const best: Record<Exclude<Preset, 'custom'>, Group> = { tonight: 'hour', yesterday: 'hour', '7d': 'day', '8w': 'week', '6m': 'month' };

/** Sales monitor: how much sold, when, and which dishes, for any range of business days. */
export default function Monitor({ embedded = false }: { embedded?: boolean }) {
  const [night, setNight] = useState('');
  const [p, setP] = useState<Preset>('tonight');
  const [group, setGroup] = useState<Group>('hour');
  const [custom, setCustom] = useState<Range>({ from: '', to: '' });
  const [shift, setShift] = useState('');
  const shifts = useSettings().shifts ?? DEFAULT_SHIFTS;
  useEffect(() => { today().then((d) => { setNight(d); setCustom({ from: d, to: d }); }); }, []);

  const base: Range | null = !night ? null : p === 'custom' ? (custom.from && custom.to && custom.from <= custom.to ? custom : null) : preset(p, night);
  const range: Range | null = base && shift ? { ...base, shift } : base;
  const m = useLiveQuery(async () => { if (!range) return undefined; await Promise.all([db.sales.count(), db.moves.count(), db.menus.count()]); return buildMonitor(range, group, night); }, [JSON.stringify(range), group, night]);

  const pick = (x: Preset) => { setP(x); if (x !== 'custom') setGroup(best[x]); };
  const max = Math.max(1, ...(m?.bars ?? []).flatMap((b) => [b.value, b.prev ?? 0]));
  const single = range && range.from === range.to;

  return (
    <>
      {!embedded && <div className="head">
        <div className="grow"><div className="muted small">{m ? `Business day opens ${hourLabel(m.hours[0])}, closes ${hourLabel(m.hours[1])}` : 'Sales'}</div><h1 style={{ fontSize: 28 }}>Sales monitor</h1></div>
      </div>}

      <section className="glass" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }} aria-label="Filters">
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }} role="group" aria-label="Range">
          {PRESETS.map(([k, l]) => <button key={k} className={'btn' + (p === k ? ' primary' : '')} aria-pressed={p === k} onClick={() => pick(k)}>{l}</button>)}
        </div>
        {shifts.length > 1 && (
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }} role="group" aria-label="Shift">
            <button className={'btn' + (!shift ? ' primary' : '')} aria-pressed={!shift} onClick={() => setShift('')}>All shifts</button>
            {shifts.map((t) => <button key={t.id} className={'btn' + (shift === t.id ? ' primary' : '')} aria-pressed={shift === t.id} title={describeShift(t)} onClick={() => setShift(t.id)}>{t.name}</button>)}
          </div>
        )}
        {p === 'custom' && (
          <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
            <label className="f">From night of<input type="date" className="fld" value={custom.from} max={night} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></label>
            <label className="f">To night of<input type="date" className="fld" value={custom.to} max={night} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></label>
            <label className="f">From time<select className="fld" value={custom.fromHour ?? ''} onChange={(e) => setCustom({ ...custom, fromHour: e.target.value === '' ? undefined : Number(e.target.value) })}><option value="">All night</option>{HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select></label>
            <label className="f">To time<select className="fld" value={custom.toHour ?? ''} onChange={(e) => setCustom({ ...custom, toHour: e.target.value === '' ? undefined : Number(e.target.value) })}><option value="">All night</option>{HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select></label>
            {custom.from > custom.to && <span className="small" style={{ color: 'var(--bad)' }}>The first night must come before the last.</span>}
          </div>
        )}
      </section>

      {m && (
        <>
          <section className="row" style={{ gap: 10, flexWrap: 'wrap' }} aria-label="Totals">
            <Kpi label="Gross sales" value={peso(m.kpi.gross)} now={m.kpi.gross} before={m.prev.gross} live={m.range.to >= night} />
            <Kpi label="Orders" value={String(m.kpi.orders)} now={m.kpi.orders} before={m.prev.orders} live={m.range.to >= night} />
            <Kpi label="Average order" value={peso(m.kpi.avg)} now={m.kpi.avg} before={m.prev.avg} live={m.range.to >= night} />
            <Kpi label="Busiest hour" value={busy(m.kpi)} sub={m.prev.busiestHour === null ? undefined : `was ${busy(m.prev)}`} />
          </section>

          {/* On its own page the chart fills the screen; inside the Dashboard the page scrolls, so it takes a set height. */}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 3fr) minmax(260px, 2fr)', gap: 10, ...(embedded ? { height: 460 } : { flex: 1, minHeight: 0 }) }}>
            <section className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }} aria-label="Sales chart">
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <strong>Sales {group === 'hour' ? 'by hour' : group === 'day' ? 'by night' : group === 'week' ? 'by week' : 'by month'}</strong>
                <div className="row" role="group" aria-label="Group by" style={{ gap: 6 }}>
                  {GROUPS.map(([k, l]) => <button key={k} className={'btn' + (group === k ? ' primary' : '')} aria-pressed={group === k} style={{ height: 40 }} onClick={() => setGroup(k)}>{l}</button>)}
                </div>
              </div>
              {group === 'hour' && <div className="muted small"><Sw c="var(--a)" /> this period &nbsp; <Sw c="#F7C886" /> the {single ? 'night' : 'period'} before</div>}
              <div style={{ flex: 1, minHeight: 180, display: 'flex', alignItems: 'flex-end', gap: 6, overflowX: 'auto' }} role="img" aria-label="Sales bars">
                {m.bars.map((b) => (
                  <div key={b.key} style={{ flex: 1, minWidth: 34, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 4 }} title={`${b.label}: ${peso(b.value)}${b.prev !== undefined ? ` (before: ${peso(b.prev)})` : ''}`}>
                    <span className="small" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{b.value ? short(b.value) : ''}</span>
                    <div style={{ width: '100%', flex: 1, display: 'flex', alignItems: 'flex-end', gap: 2 }}>
                      <div style={{ flex: 1, height: `${Math.max(b.value ? 2 : 0, (b.value / max) * 100)}%`, background: 'linear-gradient(180deg, var(--a2), color-mix(in srgb, var(--a) 45%, transparent))', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.35)', borderRadius: '8px 8px 0 0' }} />
                      {b.prev !== undefined && <div style={{ flex: 0.6, height: `${(b.prev / max) * 100}%`, background: 'linear-gradient(180deg, rgba(247,200,134,.55), rgba(247,200,134,.12))', borderRadius: '8px 8px 0 0' }} />}
                    </div>
                    <span className="muted small" style={{ whiteSpace: 'nowrap' }}>{b.label}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="glass scroll" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }} aria-label="Menu">
              <strong>{m.menuDay === night ? "Tonight's menu" : `Menu, night of ${m.menuDay}`}</strong>
              {!m.menu.length ? <p className="muted" style={{ margin: 0 }}>No menu or sales for that night.</p> : (
                <table style={{ width: '100%' }}>
                  <thead><tr><th style={{ textAlign: 'left' }}>Dish</th><th>Sold</th>{m.menuDay === night && <th>Left</th>}<th style={{ textAlign: 'right' }}>Sales</th></tr></thead>
                  <tbody>{m.menu.map((r) => (
                    <tr key={r.itemId}><td>{r.name}</td><td style={{ textAlign: 'center' }}>{r.sold}</td>{m.menuDay === night && <td style={{ textAlign: 'center', color: r.left === 0 ? 'var(--bad)' : undefined }}>{r.left ?? '—'}</td>}<td style={{ textAlign: 'right' }}>{peso(r.sales)}</td></tr>
                  ))}</tbody>
                </table>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}

const busy = (k: Kpis) => (k.busiestHour === null ? '—' : `${hourLabel(k.busiestHour)}–${hourLabel((k.busiestHour + 1) % 24)}`);
const short = (c: number) => (c >= 100_000_00 ? `₱${(c / 100_000_00).toFixed(1)}M` : c >= 1_000_00 ? `₱${(c / 1_000_00).toFixed(1)}k` : `₱${Math.round(c / 100)}`);
function Sw({ c }: { c: string }) { return <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 3, background: c, verticalAlign: 'middle' }} />; }

function Kpi({ label, value, now, before, sub, live }: { label: string; value: string; now?: number; before?: number; sub?: string; live?: boolean }) {
  let delta: string | undefined; let color: string | undefined;
  if (now !== undefined && before !== undefined) {
    if (!before) delta = now ? 'new' : 'no change';
    else { const pct = Math.round(((now - before) / before) * 100); delta = `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs ${live ? 'same time before' : 'before'}`; color = pct > 0 ? 'var(--ok)' : pct < 0 ? 'var(--bad)' : undefined; }
  }
  return (
    <div className="glass" style={{ padding: '10px 14px', flex: '1 1 160px', display: 'flex', flexDirection: 'column' }}>
      <span className="muted small">{label}</span>
      <strong style={{ fontSize: 24 }}>{value}</strong>
      {(delta || sub) && <span className="small" style={{ color }}>{delta ?? sub}</span>}
    </div>
  );
}
