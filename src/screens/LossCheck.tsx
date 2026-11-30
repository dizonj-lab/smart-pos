import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { lossCheck } from '../leak';
import { nightFlags } from '../flags';
import { peso } from '../money';

/** Owner and auditor view: signs of food served without a sale, and of cash leaving the drawer. */
export default function LossCheckPanel({ day }: { day: string }) {
  const c = useLiveQuery(async () => { await Promise.all([db.moves.count(), db.sales.count(), db.shifts.count()]); return lossCheck(day); }, [day]);
  const flags = useLiveQuery(async () => { await Promise.all([db.sales.count(), db.shifts.count()]); return nightFlags(day); }, [day]) ?? [];
  if (!c) return null;
  const tone = c.level === 'check' ? { bg: 'rgba(220,60,60,.22)', fg: 'var(--bad)', t: 'Worth checking tonight' } : c.level === 'watch' ? { bg: 'rgba(245,158,11,.22)', fg: 'var(--warn)', t: 'Keep an eye on it' } : { bg: 'rgba(21,128,61,.26)', fg: 'var(--ok)', t: 'Nothing missing' };
  return (
    <section className="glass" aria-label="Loss check" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2 style={{ fontSize: 20 }}>Loss check</h2>
          <span className="muted small">Food that left without a sale shows up at the end-of-night count, even when the drawer matches.</span>
        </div>
        <span style={{ padding: '6px 12px', borderRadius: 999, background: tone.bg, color: tone.fg, fontWeight: 700, fontSize: 13 }}>{tone.t}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
        <Tile l="Missing at count (menu price)" v={peso(c.missingValue)} sub={`${c.missing.reduce((a, m) => a + m.portions, 0)} portions not explained by sales or waste`} bad={c.missingValue > 0} />
        <Tile l="Drawers closed short" v={peso(c.drawerShort)} bad={c.drawerShort > 0} />
        <Tile l="Voids" v={String(c.voids)} sub={c.voids ? peso(c.voidedValue) + ' voided' : 'none'} />
        <Tile l="Logged as waste" v={`${c.waste} portions`} sub="With a reason, not counted as missing" />
      </div>
      {c.missing.length > 0 && (
        <table>
          <thead><tr><th>Missing at the count</th><th className="num">Portions</th><th className="num">At menu price</th></tr></thead>
          <tbody>{c.missing.slice(0, 6).map((m) => <tr key={m.itemId}><td>{m.name}</td><td className="num">{m.portions}</td><td className="num">{peso(m.value)}</td></tr>)}</tbody>
        </table>
      )}
      {c.people.length > 0 && (
        <table>
          <thead><tr><th>Person</th><th className="num">Sales</th><th className="num">Voids</th><th className="num">Senior/PWD</th><th className="num">Drawer short</th></tr></thead>
          <tbody>{c.people.map((p) => <tr key={p.name}><td>{p.name}</td><td className="num">{p.sales}</td><td className="num">{p.voids ? `${p.voids} · ${peso(p.voided)}` : '0'}</td><td className="num">{p.discounts}</td><td className="num" style={{ color: p.short ? 'var(--bad)' : undefined }}>{p.short ? peso(p.short) : '—'}</td></tr>)}</tbody>
        </table>
      )}
      {flags.length > 0 && (
        <div>
          <strong>Worth asking about</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {flags.map((f, i) => <li key={i} style={{ color: f.level === 'warn' ? 'var(--warn)' : undefined }}>{f.text}</li>)}
          </ul>
        </div>
      )}
      <span className="muted small">No single number proves anything. Look for the same person showing up night after night, and compare with the kitchen's cook log.</span>
    </section>
  );
}

function Tile({ l, v, sub, bad }: { l: string; v: string; sub?: string; bad?: boolean }) {
  return <div style={{ padding: '10px 12px', borderRadius: 14, background: 'var(--tile)' }}><div className="muted small">{l}</div><div style={{ fontSize: 20, fontWeight: 700, color: bad ? 'var(--bad)' : undefined }}>{v}</div>{sub && <div className="muted small">{sub}</div>}</div>;
}
