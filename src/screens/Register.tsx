import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Tab } from '../App';
import { currentShift, getMenu, saleNo, today } from '../db';
import { computeTotals, peso, portions, type Line } from '../money';
import type { Item, WebOrder } from '../db';
import { activeOrders, chime, linkSale } from '../weborders';
import WebOrders from './WebOrders';
import { servingText } from '../photo';
import { swatch, useItems, useSettings, useStock, useToast, useUser } from '../ui';
import Payment from './Payment';
import { DeliveryButton } from './Deliveries';
import { ChefStrip } from './Chefs';
import { groupOptions, splitOption } from '../options';

export default function Register({ go }: { go: (t: Tab) => void }) {
  const [day, setDay] = useState('');
  useEffect(() => { today().then(setDay); }, []);
  const menu = useLiveQuery(() => (day ? getMenu(day) : undefined), [day]);
  const shift = useLiveQuery(() => currentShift().then((s) => s ?? null), []);
  // Only tonight's menu is sold. With no menu set yet, every active item shows.
  const allItems = useItems();
  const items = allItems.filter((i) => i.active && (!menu || menu.itemIds.includes(i.id!)));
  const stock = useStock();
  const settings = useSettings();
  const user = useUser();
  const toast = useToast();
  const [cat, setCat] = useState('All');
  const [q, setQ] = useState('');
  const [cart, setCart] = useState<Line[]>([]);
  const [mode, setMode] = useState<'Dine-in' | 'Take-out'>('Dine-in');
  const [paying, setPaying] = useState(false);
  // Web orders: a chime when a new one comes in; "Ring up" loads one into this cart.
  const orders = useLiveQuery(() => activeOrders(), []) ?? [];
  const fresh = orders.filter((o) => o.status === 'new').length;
  const seen = useRef(fresh);
  useEffect(() => { if (fresh > seen.current) chime(); seen.current = fresh; }, [fresh]);
  const [showOrders, setShowOrders] = useState(false);
  const [webOrder, setWebOrder] = useState<WebOrder | null>(null);
  const ringUp = (o: WebOrder) => {
    const lines: Line[] = [];
    for (const l of o.lines) {
      const it = allItems.find((i) => i.uid === l.uid);
      if (!it) return toast({ text: `${l.name} is not on this tablet yet. Sync and try again.`, bad: true });
      lines.push({ itemId: it.id!, name: l.name, price: l.price, qty: l.qty, ...(l.half ? { half: true } : {}) });
    }
    setCart(lines); setMode('Take-out'); setWebOrder(o); setShowOrders(false);
  };

  const cats = useMemo(() => ['All', ...new Set(items.map((i) => i.category))], [items]);
  const shown = items.filter((i) => (cat === 'All' || i.category === cat) && i.name.toLowerCase().includes(q.toLowerCase()));
  // A dish can be in the order twice: as a full serving and as a half. Stock is counted in portions.
  const keyOf = (l: Pick<Line, 'itemId' | 'half'>) => `${l.itemId}:${l.half ? 'h' : 'f'}`;
  const inCart = (id: number) => cart.filter((l) => l.itemId === id).reduce((a, l) => a + portions(l), 0);
  const left = (id: number, track: boolean) => (track ? (stock.get(id) ?? 0) - inCart(id) : Infinity);
  const lineFor = (it: Item, half: boolean, qty: number): Line => ({ itemId: it.id!, name: half ? `${it.name} · Half` : it.name, price: half ? it.halfPrice! : it.price, qty, ...(half ? { half: true } : {}) });

  const add = (id: number, half = false) => {
    const it = items.find((i) => i.id === id) ?? allItems.find((i) => i.id === id)!;
    if (left(id, it.trackStock) < (half ? 0.5 : 1)) {
      toast({ text: `${it.name} is out of stock. Add stock in Inventory first.`, bad: true });
      return;
    }
    const k = keyOf({ itemId: id, half });
    setCart((c) => (c.some((l) => keyOf(l) === k) ? c.map((l) => (keyOf(l) === k ? { ...l, qty: l.qty + 1 } : l)) : [...c, lineFor(it, half, 1)]));
  };
  const dec = (k: string) => setCart((c) => c.flatMap((l) => (keyOf(l) !== k ? [l] : l.qty > 1 ? [{ ...l, qty: l.qty - 1 }] : [])));
  /** Full/Half switch on an order line: moves the whole line over, joining a line already there. */
  const switchHalf = (line: Line, half: boolean) => {
    const it = allItems.find((i) => i.id === line.itemId)!;
    if (half && !it.halfPrice) return;
    if (!half && it.trackStock && left(it.id!, true) < line.qty * 0.5) return toast({ text: `Not enough ${it.name} left for full servings.`, bad: true });
    setCart((c) => {
      const rest = c.filter((l) => keyOf(l) !== keyOf(line));
      const k = keyOf({ itemId: line.itemId, half });
      return rest.some((l) => keyOf(l) === k) ? rest.map((l) => (keyOf(l) === k ? { ...l, qty: l.qty + line.qty } : l)) : [...rest, lineFor(it, half, line.qty)];
    });
  };

  /** Ala Carte / Combo switch on an order line: moves the line to the other item of the same dish. */
  const switchOption = (line: Line, to: Item) => {
    if (to.id === line.itemId) return;
    const half = !!line.half && !!to.halfPrice;
    if (to.trackStock && left(to.id!, true) < line.qty * (half ? 0.5 : 1)) return toast({ text: `Not enough ${to.name} left.`, bad: true });
    setCart((c) => {
      const rest = c.filter((l) => keyOf(l) !== keyOf(line));
      const k = keyOf({ itemId: to.id!, half });
      return rest.some((l) => keyOf(l) === k) ? rest.map((l) => (keyOf(l) === k ? { ...l, qty: l.qty + line.qty } : l)) : [...rest, lineFor(to, half, line.qty)];
    });
  };
  /** Other ways the same dish is sold on tonight's menu (Ala Carte and Combo), for the order line switch. */
  const optionsOf = (itemId: number) => groupOptions(items).find((g) => g.items.some((i) => i.id === itemId))?.items ?? [];

  const single = (i: Item) => {
            const l = left(i.id!, i.trackStock);
            const out = l < (i.halfPrice ? 0.5 : 1);
            const serving = servingText(i);
            const stockChip = !i.trackStock ? <span className="muted small">Always available</span>
              : out ? <span className="chip bad">Out of stock</span>
              : l <= 3 ? <span className="chip warn">{l} left</span>
              : <span className="muted small">{l} left</span>;
            return (
              <div key={i.id} className={'card' + (out ? ' out' : '')} style={{ padding: 10, gap: 6 }}>
                <button onClick={() => add(i.id!)} disabled={l < 1} aria-label={`${i.name}, ${peso(i.price)}${serving ? `, ${serving}` : ''}${out ? ', out of stock' : ''}`}
                  style={{ background: 'none', border: 0, padding: 0, color: 'inherit', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {i.photo || i.servingPhoto ? (
                    <span style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                      <Square src={i.photo} label={`Photo of ${i.name}`} bg={swatch(i.category)} />
                      <Square src={i.servingPhoto} label={`One serving of ${i.name}`} bg="var(--tile)" />
                    </span>
                  ) : <span className="swatch" style={{ background: swatch(i.category) }} />}
                  <span style={{ fontWeight: 600 }}>{i.name}</span>
                  {serving && <span className="muted small">{serving} per serving</span>}
                  <span className="row" style={{ justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--a2)', fontWeight: 600 }}>{peso(i.price)}</span>
                    {stockChip}
                  </span>
                </button>
                {i.halfPrice ? (
                  <button className="btn" style={{ minHeight: 40, fontSize: 14, lineHeight: 1.15, padding: '4px 8px', display: 'flex', flexDirection: 'column', alignItems: 'center' }} disabled={l < 0.5} onClick={() => add(i.id!, true)} aria-label={`Half ${i.name}, ${peso(i.halfPrice)}`}>
                    <span>+ Half {peso(i.halfPrice)}</span>
                    {servingText(i, true) && <span className="small" style={{ opacity: 0.75 }}>{servingText(i, true)}</span>}
                  </button>
                ) : null}
              </div>
            );
  };

  /** One card for a dish sold two ways: tap Ala Carte or Combo. */
  const optionCard = (base: string, opts: Item[]) => {
    const i = opts[0];
    const serving = servingText(i);
    const allOut = opts.every((o) => left(o.id!, o.trackStock) < 1);
    return (
      <div key={'g' + i.id} className={'card' + (allOut ? ' out' : '')} style={{ padding: 10, gap: 8 }}>
        {i.photo || i.servingPhoto ? (
          <span style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <Square src={i.photo} label={`Photo of ${base}`} bg={swatch(i.category)} />
            <Square src={i.servingPhoto} label={`One serving of ${base}`} bg="var(--tile)" />
          </span>
        ) : <span className="swatch" style={{ background: swatch(i.category) }} />}
        <span style={{ fontWeight: 600 }}>{base}</span>
        {serving && <span className="muted small">{serving} per serving</span>}
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${opts.length}, 1fr)`, gap: 6 }}>
          {opts.map((o) => {
            const l = left(o.id!, o.trackStock);
            const out = l < 1;
            const opt = splitOption(o.name).option ?? o.name;
            return (
              <button key={o.id} className={'btn' + (opt === 'Combo' && !out ? ' primary' : '')} disabled={out} onClick={() => add(o.id!)}
                aria-label={`${o.name}, ${peso(o.price)}${out ? ', out of stock' : o.trackStock ? `, ${l} left` : ''}`}
                style={{ minHeight: 52, height: 'auto', padding: '4px 6px', display: 'flex', flexDirection: 'column', alignItems: 'center', lineHeight: 1.15, fontSize: 14 }}>
                <span>{opt}</span>
                <span style={{ fontWeight: 700 }}>{peso(o.price)}</span>
                <span className="small" style={{ opacity: 0.8, fontWeight: 500 }}>{out ? 'Out' : o.trackStock ? `${l} left` : ''}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const totals = computeTotals(cart, settings.vatMode, settings.customPct, 'none');
  const vatLabel = settings.vatMode === 'vat12' ? 'VAT 12% (included)' : settings.vatMode === 'zero' ? 'Zero-rated (Ecozone)' : `VAT ${settings.customPct}% (included)`;

  return (
    <div className="row" style={{ alignItems: 'stretch', gap: 14, height: '100%', minHeight: 0 }}>
      <section className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}>
        <div className="head">
          <div className="grow">
            <div className="muted small">{settings.outlet} · {user?.name ?? "Cashier"}</div>
            <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}><h1 style={{ fontSize: 28 }}>New order</h1><ChefStrip /></div>
          </div>
          {(orders.length > 0 || settings.webOrders) && (
            <button className={'btn' + (fresh ? ' primary' : '')} onClick={() => setShowOrders(true)} style={{ height: 48 }}>
              Online orders{orders.length ? ` (${fresh ? `${fresh} new` : orders.length})` : ''}
            </button>
          )}
          <DeliveryButton />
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
            <span className="grow">Tonight's menu only has {menu.itemIds.length} items. Bring over last night's dishes in Kitchen › Menu.</span>
            <button className="btn" onClick={() => go('menu')}>Set tonight's menu</button>
          </div>
        )}
        <div className="row" style={{ flexWrap: 'nowrap', overflowX: 'auto', flex: 'none', paddingBottom: 4 }}>
          {cats.map((c) => <button key={c} style={{ flex: 'none' }} className={'pill' + (cat === c ? ' on' : '')} aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}
        </div>
        <div className="grid scroll" style={{ flex: 1 }}>
          {groupOptions(shown).map((g) => (g.items.length > 1 ? optionCard(g.base, g.items) : single(g.items[0])))}
        </div>
      </section>

      <aside className="glass" style={{ width: 360, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }} aria-label="Current order">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ fontSize: 22 }}>{webOrder ? `Online #${webOrder.code}` : 'Order'}</h2>
          <button className="btn ghost" style={{ height: 40 }} onClick={() => { setCart([]); setWebOrder(null); }} disabled={!cart.length}>Clear</button>
        </div>
        {webOrder && <div className="small" style={{ padding: '6px 10px', borderRadius: 10, background: 'var(--chipbg)', color: 'var(--chip)' }}>For {webOrder.name}{webOrder.pay === 'gcash' ? ' · paid by GCash: check the reference in the GCash app' : ' · pays at pickup'}</div>}
        <div className="row" role="group" aria-label="Order type" style={{ background: 'var(--tile)', borderRadius: 14, padding: 4 }}>
          {(['Dine-in', 'Take-out'] as const).map((m) => (
            <button key={m} className="grow" aria-pressed={mode === m} onClick={() => setMode(m)}
              style={{ height: 40, borderRadius: 10, fontWeight: 600, background: mode === m ? 'var(--tile2)' : 'transparent' }}>{m}</button>
          ))}
        </div>
        <div className="scroll" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {!cart.length && <p className="muted" style={{ textAlign: 'center', marginTop: 40 }}>Tap a dish to add it.</p>}
          {cart.map((l) => {
            const it = allItems.find((i) => i.id === l.itemId);
            const k = keyOf(l);
            return (
              <div key={k} style={{ background: 'var(--tile)', borderRadius: 14, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className="row">
                  <div className="grow">
                    <div style={{ fontWeight: 600 }}>{l.name}</div>
                    <div className="muted small">{l.qty} × {peso(l.price)} = {peso(l.qty * l.price)}</div>
                  </div>
                  <button className="btn" style={{ width: 44, padding: 0 }} onClick={() => dec(k)} aria-label={`One less ${l.name}`}>−</button>
                  <span style={{ width: 24, textAlign: 'center', fontWeight: 600 }}>{l.qty}</span>
                  <button className="btn" style={{ width: 44, padding: 0 }} onClick={() => add(l.itemId, !!l.half)} aria-label={`One more ${l.name}`}>+</button>
                </div>
                {it?.halfPrice ? (
                  <div className="row" role="group" aria-label={`Serving size for ${it.name}`} style={{ background: 'rgba(0,0,0,.15)', borderRadius: 10, padding: 3 }}>
                    {([false, true] as const).map((h) => (
                      <button key={String(h)} className="grow" aria-pressed={!!l.half === h} onClick={() => switchHalf(l, h)}
                        style={{ height: 32, borderRadius: 8, fontWeight: 600, fontSize: 13, background: !!l.half === h ? 'var(--tile2)' : 'transparent' }}>
                        {h ? `Half ${peso(it.halfPrice!)}` : `Full ${peso(it.price)}`}
                      </button>
                    ))}
                  </div>
                ) : null}
                {optionsOf(l.itemId).length > 1 ? (
                  <div className="row" role="group" aria-label={`Ala Carte or Combo for ${splitOption(l.name.replace(/ · Half$/, '')).base}`} style={{ background: 'rgba(0,0,0,.15)', borderRadius: 10, padding: 3 }}>
                    {optionsOf(l.itemId).map((o) => (
                      <button key={o.id} className="grow" aria-pressed={o.id === l.itemId} onClick={() => switchOption(l, o)}
                        style={{ height: 32, borderRadius: 8, fontWeight: 600, fontSize: 13, background: o.id === l.itemId ? 'var(--tile2)' : 'transparent' }}>
                        {splitOption(o.name).option ?? o.name} {peso(o.price)}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        <div className="row muted small" style={{ justifyContent: 'space-between' }}><span>{vatLabel}</span><span>{peso(totals.vat)}</span></div>
        <div className="row" style={{ justifyContent: 'space-between', fontSize: 22, fontWeight: 700 }}><span>Total</span><span>{peso(totals.due)}</span></div>
        <button className="btn primary big" disabled={!cart.length || !shift} onClick={() => setPaying(true)}>Charge {peso(totals.due)}</button>
      </aside>

      {paying && <Payment lines={cart} mode={mode} prefer={webOrder?.pay === 'gcash' ? 'gcash_qr' : 'cash'} onClose={() => setPaying(false)}
        onSaved={(sale) => { if (webOrder) linkSale(webOrder, saleNo(sale), user?.name).catch((e) => toast({ text: (e as Error).message, bad: true })); }}
        onDone={() => { setPaying(false); setCart([]); setWebOrder(null); }} />}
      {showOrders && <WebOrders orders={orders} onClose={() => setShowOrders(false)} onRingUp={ringUp} />}
    </div>
  );
}

/** A square photo space; empty spaces show a dashed square so staff know a photo can go there. */
function Square({ src, label, bg }: { src?: string; label: string; bg: string }) {
  return src
    ? <img src={src} alt={label} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 10, display: 'block' }} />
    : <span aria-hidden="true" style={{ width: '100%', aspectRatio: '1', borderRadius: 10, background: bg, border: '1px dashed var(--line)', display: 'block' }} />;
}
