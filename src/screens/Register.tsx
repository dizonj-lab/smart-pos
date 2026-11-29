import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Tab } from '../App';
import { currentShift, getMenu, today } from '../db';
import { computeTotals, peso, type Line } from '../money';
import { swatch, useItems, useSettings, useStock, useToast, useUser } from '../ui';
import Payment from './Payment';

export default function Register({ go }: { go: (t: Tab) => void }) {
  const [day, setDay] = useState('');
  useEffect(() => { today().then(setDay); }, []);
  const menu = useLiveQuery(() => (day ? getMenu(day) : undefined), [day]);
  const shift = useLiveQuery(() => currentShift().then((s) => s ?? null), []);
  // Only tonight's menu is sold. With no menu set yet, every active item shows.
  const items = useItems().filter((i) => i.active && (!menu || menu.itemIds.includes(i.id!)));
  const stock = useStock();
  const settings = useSettings();
  const user = useUser();
  const toast = useToast();
  const [cat, setCat] = useState('All');
  const [q, setQ] = useState('');
  const [cart, setCart] = useState<Line[]>([]);
  const [mode, setMode] = useState<'Dine-in' | 'Take-out'>('Dine-in');
  const [paying, setPaying] = useState(false);

  const cats = useMemo(() => ['All', ...new Set(items.map((i) => i.category))], [items]);
  const shown = items.filter((i) => (cat === 'All' || i.category === cat) && i.name.toLowerCase().includes(q.toLowerCase()));
  const inCart = (id: number) => cart.find((l) => l.itemId === id)?.qty ?? 0;
  const left = (id: number, track: boolean) => (track ? (stock.get(id) ?? 0) - inCart(id) : Infinity);

  const add = (id: number) => {
    const it = items.find((i) => i.id === id)!;
    if (left(id, it.trackStock) <= 0) {
      toast({ text: `${it.name} is out of stock. Add stock in Inventory first.`, bad: true });
      return;
    }
    setCart((c) => (c.some((l) => l.itemId === id) ? c.map((l) => (l.itemId === id ? { ...l, qty: l.qty + 1 } : l)) : [...c, { itemId: id, name: it.name, price: it.price, qty: 1 }]));
  };
  const dec = (id: number) => setCart((c) => c.flatMap((l) => (l.itemId !== id ? [l] : l.qty > 1 ? [{ ...l, qty: l.qty - 1 }] : [])));

  const totals = computeTotals(cart, settings.vatMode, settings.customPct, 'none');
  const vatLabel = settings.vatMode === 'vat12' ? 'VAT 12% (included)' : settings.vatMode === 'zero' ? 'Zero-rated (Ecozone)' : `VAT ${settings.customPct}% (included)`;

  return (
    <div className="row" style={{ alignItems: 'stretch', gap: 14, height: '100%', minHeight: 0 }}>
      <section className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}>
        <div className="head">
          <div className="grow">
            <div className="muted small">{settings.outlet} · {user?.name ?? "Cashier"}</div>
            <h1 style={{ fontSize: 28 }}>New order</h1>
          </div>
          <input className="fld" style={{ width: 280 }} placeholder="Search menu" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search menu" />
        </div>
        {shift === null && (
          <div className="row" style={{ padding: '10px 14px', borderRadius: 14, background: 'rgba(245,158,11,.22)', color: 'var(--warn)' }}>
            <span className="grow">No shift is open. Count the starting cash before taking orders.</span>
            <button className="btn" onClick={() => go('shift')}>Open shift</button>
          </div>
        )}
        {menu && menu.itemIds.length <= 4 && (
          <div className="row" style={{ padding: '10px 14px', borderRadius: 14, background: 'var(--chipbg)', color: 'var(--chip)' }}>
            <span className="grow">Tonight's menu only has {menu.itemIds.length} items. Bring over last night's dishes in Menu.</span>
            <button className="btn" onClick={() => go('menu')}>Set tonight's menu</button>
          </div>
        )}
        <div className="row" style={{ flexWrap: 'nowrap', overflowX: 'auto', flex: 'none', paddingBottom: 4 }}>
          {cats.map((c) => <button key={c} style={{ flex: 'none' }} className={'pill' + (cat === c ? ' on' : '')} aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}
        </div>
        <div className="grid scroll" style={{ flex: 1 }}>
          {shown.map((i) => {
            const l = left(i.id!, i.trackStock);
            const out = l <= 0;
            return (
              <button key={i.id} className={'card' + (out ? ' out' : '')} onClick={() => add(i.id!)} aria-label={`${i.name}, ${peso(i.price)}${out ? ', out of stock' : ''}`}>
                <span className="swatch" style={{ background: swatch(i.category) }} />
                <span style={{ fontWeight: 600 }}>{i.name}</span>
                <span className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--a2)', fontWeight: 600 }}>{peso(i.price)}</span>
                  {!i.trackStock ? <span className="muted small">Always available</span>
                    : out ? <span className="chip bad">Out of stock</span>
                    : l <= 3 ? <span className="chip warn">{l} left</span>
                    : <span className="muted small">{l} left</span>}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <aside className="glass" style={{ width: 360, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }} aria-label="Current order">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ fontSize: 22 }}>Order</h2>
          <button className="btn ghost" style={{ height: 40 }} onClick={() => setCart([])} disabled={!cart.length}>Clear</button>
        </div>
        <div className="row" role="group" aria-label="Order type" style={{ background: 'var(--tile)', borderRadius: 14, padding: 4 }}>
          {(['Dine-in', 'Take-out'] as const).map((m) => (
            <button key={m} className="grow" aria-pressed={mode === m} onClick={() => setMode(m)}
              style={{ height: 40, borderRadius: 10, fontWeight: 600, background: mode === m ? 'var(--tile2)' : 'transparent' }}>{m}</button>
          ))}
        </div>
        <div className="scroll" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {!cart.length && <p className="muted" style={{ textAlign: 'center', marginTop: 40 }}>Tap a dish to add it.</p>}
          {cart.map((l) => (
            <div key={l.itemId} className="row" style={{ background: 'var(--tile)', borderRadius: 14, padding: '8px 10px' }}>
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{l.name}</div>
                <div className="muted small">{l.qty} × {peso(l.price)} = {peso(l.qty * l.price)}</div>
              </div>
              <button className="btn" style={{ width: 44, padding: 0 }} onClick={() => dec(l.itemId)} aria-label={`One less ${l.name}`}>−</button>
              <span style={{ width: 24, textAlign: 'center', fontWeight: 600 }}>{l.qty}</span>
              <button className="btn" style={{ width: 44, padding: 0 }} onClick={() => add(l.itemId)} aria-label={`One more ${l.name}`}>+</button>
            </div>
          ))}
        </div>
        <div className="row muted small" style={{ justifyContent: 'space-between' }}><span>{vatLabel}</span><span>{peso(totals.vat)}</span></div>
        <div className="row" style={{ justifyContent: 'space-between', fontSize: 22, fontWeight: 700 }}><span>Total</span><span>{peso(totals.due)}</span></div>
        <button className="btn primary big" disabled={!cart.length || !shift} onClick={() => setPaying(true)}>Charge {peso(totals.due)}</button>
      </aside>

      {paying && <Payment lines={cart} mode={mode} onClose={() => setPaying(false)} onDone={() => { setPaying(false); setCart([]); }} />}
    </div>
  );
}
