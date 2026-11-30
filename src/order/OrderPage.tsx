import { useEffect, useMemo, useState } from 'react';
import { peso } from '../money';
import type { Shop, ShopItem } from '../weborders';

/**
 * The customers' ordering page: /?order=<outlet>. Works on any phone browser, no app or login.
 * Talks only to the public web-order endpoints of the sync service.
 */
type Line = { uid: string; half: boolean; qty: number };
type Placed = { id: number; code: string; token: string };
type Status = { id: number; code: string; status: 'new' | 'accepted' | 'ready' | 'done' | 'rejected'; lines: { name: string; qty: number; price: number }[]; total: number; pay: 'gcash' | 'pickup'; reason?: string; name: string };

const API = '/api';
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } } };

export default function OrderPage({ outlet }: { outlet: string }) {
  const key = `weborder.${outlet}`;
  const [shop, setShop] = useState<Shop | null | undefined>(undefined);
  const [cart, setCart] = useState<Line[]>([]);
  const [step, setStep] = useState<'menu' | 'details'>('menu');
  const [placed, setPlaced] = useState<Placed | null>(() => { const v = store.get(key); return v ? JSON.parse(v) : null; });
  const load = () => fetch(`${API}/shop?outlet=${encodeURIComponent(outlet)}`).then((r) => (r.ok ? r.json() : null)).then(setShop).catch(() => setShop(null));
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, []);
  useEffect(() => { document.title = shop?.outlet ? `Order · ${shop.outlet}` : 'Order'; }, [shop?.outlet]);

  if (placed) return <Wrap title={shop?.outlet}><Tracking placed={placed} shop={shop ?? null} onNew={() => { store.set(key, null); setPlaced(null); setCart([]); setStep('menu'); load(); }} /></Wrap>;
  if (shop === undefined) return <Wrap><p className="muted">Loading the menu…</p></Wrap>;
  if (shop === null) return <Wrap><h1>Store not found</h1><p className="muted">This link doesn't take online orders. Check the QR code at the counter.</p></Wrap>;

  const byUid = new Map(shop.items.map((i) => [i.uid, i]));
  const total = cart.reduce((a, l) => { const it = byUid.get(l.uid); return a + (it ? (l.half ? it.halfPrice! : it.price) * l.qty : 0); }, 0);
  const count = cart.reduce((a, l) => a + l.qty, 0);
  const used = (uid: string) => cart.filter((l) => l.uid === uid).reduce((a, l) => a + l.qty * (l.half ? 0.5 : 1), 0);
  const change = (uid: string, half: boolean, d: number) => setCart((c) => {
    const it = byUid.get(uid)!;
    if (d > 0 && it.left !== null && used(uid) + (half ? 0.5 : 1) > it.left) return c;
    const has = c.find((l) => l.uid === uid && l.half === half);
    if (!has) return d > 0 ? [...c, { uid, half, qty: 1 }] : c;
    return c.flatMap((l) => (l !== has ? [l] : l.qty + d > 0 ? [{ ...l, qty: l.qty + d }] : []));
  });

  if (step === 'details') return <Wrap title={shop.outlet}><Details outlet={outlet} shop={shop} cart={cart} total={total} onBack={() => setStep('menu')} onPlaced={(p) => { store.set(key, JSON.stringify(p)); setPlaced(p); }} /></Wrap>;

  return (
    <Wrap title={shop.outlet}>
      {!shop.open && <div className="note warn">Online orders are closed right now. You can still look at the menu.</div>}
      <Menu items={shop.items} cart={cart} used={used} change={change} open={shop.open} />
      {count > 0 && shop.open && (
        <div style={{ position: 'sticky', bottom: 12, marginTop: 12 }}>
          <button className="btn primary big" style={{ width: '100%', height: 60, fontSize: 18 }} onClick={() => setStep('details')}>Review order · {count} item{count === 1 ? '' : 's'} · {peso(total)}</button>
        </div>
      )}
    </Wrap>
  );
}

function Menu({ items, cart, used, change, open }: { items: ShopItem[]; cart: Line[]; used: (u: string) => number; change: (u: string, h: boolean, d: number) => void; open: boolean }) {
  const cats = useMemo(() => [...new Set(items.map((i) => i.category))], [items]);
  const qty = (uid: string, half: boolean) => cart.find((l) => l.uid === uid && l.half === half)?.qty ?? 0;
  return (
    <>
      {cats.map((c) => (
        <section key={c} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 style={{ fontSize: 18, margin: '14px 0 2px' }}>{c}</h2>
          {items.filter((i) => i.category === c).map((i) => {
            const left = i.left === null ? Infinity : i.left - used(i.uid);
            const out = i.left !== null && i.left < (i.halfPrice ? 0.5 : 1);
            return (
              <div key={i.uid} className="glass" style={{ padding: 10, display: 'flex', gap: 10, alignItems: 'center', opacity: out ? 0.5 : 1 }}>
                {i.photo ? <img src={i.photo} alt="" style={{ width: 72, height: 72, borderRadius: 12, objectFit: 'cover', flex: 'none' }} /> : null}
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{i.name}</div>
                  {i.serving && <div className="muted small">{i.serving}</div>}
                  <div className="small">{out ? <span style={{ color: 'var(--bad)' }}>Sold out</span> : i.left !== null && i.left <= 5 ? <span style={{ color: 'var(--warn)' }}>{i.left} left</span> : null}</div>
                  <Stepper label={peso(i.price)} n={qty(i.uid, false)} can={open && left >= 1} onAdd={() => change(i.uid, false, 1)} onSub={() => change(i.uid, false, -1)} name={i.name} />
                  {i.halfPrice ? <Stepper label={`Half ${peso(i.halfPrice)}`} n={qty(i.uid, true)} can={open && left >= 0.5} onAdd={() => change(i.uid, true, 1)} onSub={() => change(i.uid, true, -1)} name={`half ${i.name}`} /> : null}
                </div>
              </div>
            );
          })}
        </section>
      ))}
      {!items.length && <p className="muted">Tonight's menu isn't up yet. Please check again in a bit.</p>}
    </>
  );
}

function Stepper({ label, n, can, onAdd, onSub, name }: { label: string; n: number; can: boolean; onAdd: () => void; onSub: () => void; name: string }) {
  return (
    <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
      <span style={{ color: 'var(--a2)', fontWeight: 600 }}>{label}</span>
      {n ? (
        <span className="row" style={{ gap: 6 }}>
          <button className="btn" style={{ width: 40, height: 40, padding: 0, fontSize: 20 }} aria-label={`One less ${name}`} onClick={onSub}>−</button>
          <strong style={{ width: 22, textAlign: 'center' }}>{n}</strong>
          <button className="btn" style={{ width: 40, height: 40, padding: 0, fontSize: 20 }} aria-label={`One more ${name}`} disabled={!can} onClick={onAdd}>+</button>
        </span>
      ) : <button className="btn" style={{ height: 40 }} disabled={!can} aria-label={`Add ${name}`} onClick={onAdd}>Add</button>}
    </div>
  );
}

function Details({ outlet, shop, cart, total, onBack, onPlaced }: { outlet: string; shop: Shop; cart: Line[]; total: number; onBack: () => void; onPlaced: (p: Placed) => void }) {
  const [name, setName] = useState(() => store.get('weborder.name') ?? '');
  const [phone, setPhone] = useState(() => store.get('weborder.phone') ?? '');
  const [note, setNote] = useState('');
  const [pay, setPay] = useState<'gcash' | 'pickup'>(shop.gcash ? 'gcash' : 'pickup');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const byUid = new Map(shop.items.map((i) => [i.uid, i]));
  const send = async () => {
    setErr(''); setBusy(true);
    try {
      store.set('weborder.name', name.trim()); store.set('weborder.phone', phone.trim());
      const r = await fetch(`${API}/order`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ outlet, name, phone, note, pay, lines: cart }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || 'Could not send the order. Please try again.');
      onPlaced({ id: b.id, code: b.code, token: b.token });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={onBack}>‹ Back to the menu</button>
      <section className="glass" style={{ padding: 14 }}>
        {cart.map((l, i) => { const it = byUid.get(l.uid)!; const p = l.half ? it.halfPrice! : it.price; return <div key={i} className="row" style={{ justifyContent: 'space-between' }}><span>{l.qty} × {it.name}{l.half ? ' · Half' : ''}</span><span>{peso(p * l.qty)}</span></div>; })}
        <div className="row" style={{ justifyContent: 'space-between', fontWeight: 700, fontSize: 18, marginTop: 8 }}><span>Total</span><span>{peso(total)}</span></div>
      </section>
      <label className="f">Your name<input className="fld" value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" /></label>
      <label className="f">Mobile number (so we can reach you)<input className="fld" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="09XX XXX XXXX" /></label>
      <label className="f">Note for the kitchen (optional)<input className="fld" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Extra rice, no onions…" /></label>
      <div className="f">How will you pay?
        <div className="row" role="group" aria-label="How will you pay">
          {shop.gcash && <button className={'pill' + (pay === 'gcash' ? ' on' : '')} aria-pressed={pay === 'gcash'} onClick={() => setPay('gcash')}>GCash now</button>}
          <button className={'pill' + (pay === 'pickup' ? ' on' : '')} aria-pressed={pay === 'pickup'} onClick={() => setPay('pickup')}>Pay at pickup</button>
        </div>
        {pay === 'gcash' && <span className="muted small">After you send the order, scan the store's QR and pay {peso(total)}. Show the GCash receipt at pickup.</span>}
      </div>
      {err && <div className="note bad">{err}</div>}
      <button className="btn primary big" style={{ height: 60, fontSize: 18 }} disabled={busy || !name.trim()} onClick={send}>{busy ? 'Sending…' : `Send order · ${peso(total)}`}</button>
    </div>
  );
}

const STEPS = [['new', 'Sent to the store'], ['accepted', 'Being prepared'], ['ready', 'Ready for pickup'], ['done', 'Picked up']] as const;

function Tracking({ placed, shop, onNew }: { placed: Placed; shop: Shop | null; onNew: () => void }) {
  const [s, setS] = useState<Status | null>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await fetch(`${API}/order?id=${placed.id}&token=${placed.token}`);
        if (r.status === 404) { setGone(true); return; }
        if (r.ok && !stop) setS(await r.json());
      } catch { /* offline: try again */ }
    };
    tick(); const t = setInterval(tick, 8000);
    return () => { stop = true; clearInterval(t); };
  }, [placed.id]);
  if (gone) return <><p>We couldn't find this order.</p><button className="btn primary" onClick={onNew}>Start a new order</button></>;
  if (!s) return <p className="muted">Checking your order…</p>;
  const at = STEPS.findIndex(([k]) => k === s.status);
  const finished = s.status === 'done' || s.status === 'rejected';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <section className="glass" style={{ padding: 16, textAlign: 'center' }}>
        <div className="muted">Order number</div>
        <div style={{ fontSize: 56, fontWeight: 800, letterSpacing: 4 }}>{s.code}</div>
        <div className="muted small">Show this at the counter, {s.name}.</div>
      </section>
      {s.status === 'rejected' ? <div className="note bad">Sorry, the store couldn't take this order{s.reason ? `: ${s.reason}` : ''}.</div> : (
        <ol className="glass" style={{ padding: '12px 16px 12px 36px', margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {STEPS.map(([k, label], i) => <li key={k} style={{ fontWeight: i === at ? 700 : 400, opacity: i > at ? 0.45 : 1, color: i === at && k === 'ready' ? 'var(--ok)' : undefined }}>{label}{i === at && k === 'ready' ? ' 🎉' : ''}</li>)}
        </ol>
      )}
      {s.pay === 'gcash' && !finished && shop?.qrImage && (
        <section className="glass" style={{ padding: 14, textAlign: 'center' }}>
          <strong>{shop.qrHeading || 'Pay with GCash'}</strong>
          <img src={shop.qrImage} alt="Store GCash QR code" style={{ width: '100%', maxWidth: 260, margin: '10px auto', display: 'block', borderRadius: 12, background: '#fff' }} />
          <div style={{ fontSize: 22, fontWeight: 700 }}>{peso(s.total)}</div>
          <div className="muted small">{shop.qrNote || 'Show the GCash receipt at pickup.'}</div>
        </section>
      )}
      <section className="glass" style={{ padding: 14 }}>
        {s.lines.map((l, i) => <div key={i} className="row" style={{ justifyContent: 'space-between' }}><span>{l.qty} × {l.name}</span><span>{peso(l.price * l.qty)}</span></div>)}
        <div className="row" style={{ justifyContent: 'space-between', fontWeight: 700, marginTop: 6 }}><span>Total · {s.pay === 'gcash' ? 'GCash' : 'pay at pickup'}</span><span>{peso(s.total)}</span></div>
      </section>
      {finished && <button className="btn primary big" onClick={onNew}>Order again</button>}
    </div>
  );
}

function Wrap({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div style={{ minHeight: '100%', overflowY: 'auto', height: '100%' }}>
      <main style={{ maxWidth: 560, margin: '0 auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <header className="row" style={{ gap: 10 }}>
          <div style={{ width: 40, height: 40, borderRadius: 99, background: '#000', color: '#fff', display: 'grid', placeItems: 'center', fontFamily: 'Fraunces, serif', fontSize: 18, border: '1px solid rgba(255,255,255,.3)', flex: 'none' }}>K</div>
          <div><div style={{ fontWeight: 700, fontSize: 18 }}>{title ?? 'Kusinaku'}</div><div className="muted small">Order ahead, pick up at the counter</div></div>
        </header>
        {children}
      </main>
    </div>
  );
}
