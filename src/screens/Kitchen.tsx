import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { kitchenView, markServed, type DishPlan, type KitchenView } from '../kitchen';
import { freshness } from '../batches';
import { useSettings, useToast } from '../ui';
import { DeliveryList, KitchenSend, LeftoverLog, SentList } from './Deliveries';
import { ChefStrip } from './Chefs';
import Menu from './Menu';

const time = (ms: number) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
const dur = (min: number) => (min < 60 ? `${Math.round(min)}m` : `${Math.floor(min / 60)}h ${Math.round(min % 60)}m`);
const COLORS: Record<DishPlan['status'], string> = { ok: 'rgba(34,197,94,.55)', low: 'rgba(245,158,11,.7)', out: 'rgba(239,68,68,.7)', untracked: 'rgba(148,163,184,.4)' };

/** Kitchen screen: what to cook next, how fast orders come in, and the open tickets. */
/** `start` opens a tab straight away, e.g. from the commissary sign-in shortcuts. */
export type KitchenTab = 'plan' | 'menu' | 'tickets' | 'deliveries' | 'leftovers';
/** menuOnly: people who may set the menu but not run the kitchen (cashiers), and register tablets, see only the Menu. */
export default function Kitchen({ start, menuOnly }: { start?: Exclude<KitchenTab, 'plan' | 'tickets'>; menuOnly?: boolean }) {
  const [view, setView] = useState<KitchenTab>(menuOnly ? 'menu' : start ?? 'plan');
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const k = useLiveQuery(async () => { await Promise.all([db.sales.count(), db.moves.count(), db.shifts.count()]); return kitchenView(now); }, [now]);
  if (menuOnly) return <Menu />;
  if (!k) return null;

  return (
    <>
      <div className="head">
        <div className="grow"><div className="muted small">Tonight's orders, live</div><div className="row" style={{ gap: 14, flexWrap: 'wrap' }}><h1 style={{ fontSize: 28 }}>Kitchen</h1><ChefStrip /></div></div>
        <div className="row" role="tablist" aria-label="Kitchen view">
          {([['plan', 'Cook plan'], ['menu', 'Menu'], ['deliveries', 'Dispatch delivery'], ['leftovers', 'Leftovers'], ['tickets', `Tickets (${k.tickets.length})`]] as const).map(([v, l]) => (
            <button key={v} role="tab" aria-selected={view === v} className={'btn' + (view === v ? ' primary' : '')} style={{ height: 48, fontSize: 17 }} onClick={() => setView(v)}>{l}</button>
          ))}
        </div>
      </div>
      {(view === 'plan' || view === 'tickets') && <VelocityStrip k={k} now={now} />}
      {view === 'plan' && <SendMore k={k} />}
      {view === 'plan' ? <CookPlan dishes={k.dishes} now={now} /> : view === 'menu' ? <Menu /> : view === 'deliveries' ? <Deliveries /> : view === 'leftovers' ? <div className="scroll" style={{ flex: 1, minHeight: 0 }}><LeftoverLog /></div> : <Tickets k={k} now={now} />}
    </>
  );
}

function VelocityStrip({ k, now }: { k: KitchenView; now: number }) {
  const v = k.velocity;
  const max = Math.max(1, ...v.buckets.map((b) => b.orders));
  const stat = (label: string, value: string, sub?: string, color?: string) => (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 120 }}>
      <span className="muted small">{label}</span>
      <strong style={{ fontSize: 24, color }}>{value}</strong>
      {sub && <span className="muted small">{sub}</span>}
    </div>
  );
  return (
    <section className="glass row" style={{ padding: '12px 16px', gap: 24, flexWrap: 'wrap', alignItems: 'center' }} aria-label="Order velocity">
      {stat('Orders since shift opened', String(v.orders), `since ${time(v.since)} · ${dur((now - v.since) / 60_000)}`)}
      {stat('Average', `${v.perHour.toFixed(1)} / hr`, v.orders ? `about ${dur(60 / Math.max(v.perHour, 0.01))} between orders` : 'no orders yet')}
      {stat('Last 30 minutes', `${v.last30PerHour} / hr`, v.trend === 'busier' ? '▲ busier than average' : v.trend === 'slower' ? '▼ slower than average' : 'about the same', v.trend === 'busier' ? 'var(--warn)' : undefined)}
      {stat('Order to done', v.avgTicketMin === null ? '—' : dur(v.avgTicketMin), 'average ticket time')}
      <div className="grow" style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 56, minWidth: 160 }} role="img" aria-label="Orders per half hour since the shift opened">
        {v.buckets.slice(-24).map((b, i, a) => (
          <div key={b.start} title={`${time(b.start)}: ${b.orders} orders`} style={{ flex: 1, height: `${Math.max(4, (b.orders / max) * 100)}%`, borderRadius: 4, background: i === a.length - 1 ? 'var(--a)' : 'rgba(148,163,184,.45)' }} />
        ))}
      </div>
    </section>
  );
}

function CookPlan({ dishes, now }: { dishes: DishPlan[]; now: number }) {
  if (!dishes.length) return <section className="glass" style={{ padding: 24 }}><p className="muted" style={{ margin: 0, fontSize: 18 }}>No menu for tonight yet. Set it in the Menu tab, and the dishes appear here with what's ordered and what's left.</p></section>;
  const most = Math.max(1, ...dishes.map((d) => d.ordered + (d.left ?? 0)));
  return (
    <section className="glass scroll" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 }} aria-label="Cook plan">
      <div className="row muted small" style={{ gap: 16 }}>
        <span><Swatch c="var(--a)" /> ordered</span><span><Swatch c={COLORS.ok} /> left</span><span>Dishes that will run out soonest are at the top.</span>
      </div>
      {dishes.map((d) => {
        const total = d.ordered + (d.left ?? 0);
        const label = d.status === 'out' ? 'Sold out · cook more?' : d.status === 'low' ? `Low · ${d.left} left` : d.status === 'untracked' ? 'Stock not tracked' : `OK · ${d.left} left`;
        return (
          <div key={d.itemId} style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 1.2fr) 3fr minmax(170px, 1fr)', gap: 14, alignItems: 'center' }}>
            <div>
              <strong style={{ fontSize: 18 }}>{d.name}</strong>
              <div className="muted small">{d.perHour > 0 ? `${d.perHour.toFixed(1)} per hour` : 'no orders yet'}{d.runsOutMin !== null ? ` · runs out ~${time(now + d.runsOutMin * 60_000)}` : ''}</div>
              {d.delivered > 0 && <div className="muted small">{d.delivered} delivered in {d.trays.filter((t) => !t.carried).length} batch{d.trays.filter((t) => !t.carried).length === 1 ? '' : 'es'}</div>}
              <Trays d={d} now={now} />
            </div>
            <div style={{ height: 30, borderRadius: 10, background: 'var(--tile)', overflow: 'hidden', display: 'flex', width: `${Math.max(12, (total / most) * 100)}%` }} role="img" aria-label={`${d.name}: ${d.ordered} ordered${d.left !== null ? `, ${d.left} left` : ''}`}>
              {d.ordered > 0 && <div style={{ width: `${total ? (d.ordered / total) * 100 : 0}%`, background: 'var(--a)', color: '#fff', fontWeight: 700, display: 'grid', placeItems: 'center', fontSize: 14 }}>{d.ordered}</div>}
              {(d.left ?? 0) > 0 && <div style={{ flex: 1, background: COLORS[d.status], fontWeight: 700, display: 'grid', placeItems: 'center', fontSize: 14 }}>{d.left}</div>}
            </div>
            <span style={{ fontSize: 16, fontWeight: 700, padding: '6px 10px', borderRadius: 10, background: COLORS[d.status], textAlign: 'center' }}>{label}</span>
          </div>
        );
      })}
    </section>
  );
}

const FRESH = { ok: 'rgba(34,197,94,.35)', soon: 'rgba(245,158,11,.55)', due: 'rgba(239,68,68,.6)' };
/** One chip per tray still holding food: when it came, how many are left, and its refresh time. */
function Trays({ d, now }: { d: DishPlan; now: number }) {
  const left = d.trays.filter((t) => t.left > 0);
  if (!left.length) return null;
  return (
    <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
      {left.map((t, i) => {
        const f = freshness(t, now);
        const text = t.carried ? `${t.left} from before · reheat` : `${t.left} from ${time(t.at)} · ${f === 'due' ? 'refresh now' : 'refresh by ' + time(t.refreshBy)}`;
        return <span key={i} className="small" style={{ padding: '2px 8px', borderRadius: 8, background: FRESH[f], fontWeight: f === 'ok' ? 400 : 700 }}>{text}</span>;
      })}
    </div>
  );
}

/** Dishes that run out before the next batch could get here. */
function SendMore({ k }: { k: KitchenView }) {
  const need = k.dishes.filter((d) => d.sendMore);
  if (!need.length) return null;
  return (
    <section className="glass" role="alert" style={{ padding: '10px 16px', background: 'rgba(239,68,68,.28)' }}>
      <strong style={{ fontSize: 18 }}>Send the next batch: </strong>
      {need.map((d) => `${d.name} (${d.left === 0 ? 'sold out' : `${d.left} left, runs out in ~${dur(d.runsOutMin!)}`})`).join(' · ')}
      <div className="muted small">The kitchen needs about {k.leadMin} minutes to cook and deliver. Change it under Dispatch delivery.</div>
    </section>
  );
}

function Deliveries() {
  const s = useSettings();
  return (
    <div className="scroll" style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 }}>
      <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ fontSize: 20 }}>Send a delivery to the counter</h2>
        <p className="muted small" style={{ margin: 0 }}>The register shows a red badge with the number of dishes coming. The cashier accepts each dish into stock, or turns it away with a reason.</p>
        <KitchenSend />
      </section>
      <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ fontSize: 20 }}>Sent tonight</h2>
        <SentList />
      </section>
      <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 20 }}>Received at the counter tonight</h2>
          <label className="row small" style={{ gap: 6 }}>Kitchen needs
            <input className="fld" style={{ width: 70, height: 36 }} inputMode="numeric" aria-label="Minutes the kitchen needs to send a batch" defaultValue={s.deliveryLeadMin ?? 60}
              onBlur={(e) => { const v = Number(e.target.value); if (v > 0 && v <= 600) db.settings.put({ ...s, deliveryLeadMin: Math.round(v) }); }} />
            minutes to send a batch</label>
        </div>
        <DeliveryList />
      </section>
    </div>
  );
}

function Swatch({ c }: { c: string }) { return <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 3, background: c, verticalAlign: 'middle' }} />; }

function Tickets({ k, now }: { k: KitchenView; now: number }) {
  const toast = useToast();
  const [folded, setFolded] = useState<Set<number>>(new Set());
  const toggle = (id: number) => setFolded((f) => { const n = new Set(f); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  if (!k.tickets.length) return <section className="glass" style={{ padding: 24 }}><p className="muted" style={{ margin: 0, fontSize: 18 }}>No open tickets. New orders show up here.</p></section>;
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" onClick={() => setFolded(new Set(k.tickets.map((t) => t.id!)))}>Fold all</button>
        <button className="btn" onClick={() => setFolded(new Set())}>Open all</button>
      </div>
      <div className="scroll" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10, alignContent: 'start' }}>
        {k.tickets.map((t) => {
          const age = (now - t.at) / 60_000;
          const shut = folded.has(t.id!);
          const items = t.lines.reduce((a, l) => a + l.qty, 0);
          return (
            <article key={t.id} className="glass" style={{ padding: 0, overflow: 'hidden', alignSelf: 'start' }}>
              <button onClick={() => toggle(t.id!)} aria-expanded={!shut} style={{ width: '100%', textAlign: 'left', padding: '10px 14px', border: 0, color: 'inherit', background: age > 15 ? 'rgba(239,68,68,.45)' : age > 8 ? 'rgba(245,158,11,.4)' : 'rgba(91,127,224,.35)' }}>
                <div className="row" style={{ justifyContent: 'space-between' }}><strong style={{ fontSize: 18 }}>#{(t.till ? t.till + '-' : '') + String(t.no).padStart(4, '0')} · {t.mode}</strong><span>{dur(age)}</span></div>
                {shut && <div className="small" style={{ opacity: 0.85 }}>{items} item{items === 1 ? '' : 's'} · {t.lines.map((l) => l.name).join(', ')}</div>}
              </button>
              {!shut && (
                <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {t.lines.map((l, i) => <div key={i} style={{ fontSize: 17 }}><strong>{l.qty} ×</strong> {l.name}</div>)}
                  <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
                    <span className="muted small">{time(t.at)}{t.by ? ` · ${t.by}` : ''}</span>
                    <button className="btn primary" style={{ height: 44 }} onClick={async () => { await markServed(t.id!); toast({ text: `#${(t.till ? t.till + '-' : '') + String(t.no).padStart(4, '0')} done` }); }}>Done</button>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
