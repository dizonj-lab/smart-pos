import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { recordSale, StockError, type PayMethod, type Payment as Part, type Sale } from '../db';
import { computeTotals, peso, type DiscountKind, type Line } from '../money';
import { toCentavos, useSettings, useToast } from '../ui';
import { addBill, BILLS } from '../cash';

const METHODS: { id: PayMethod; label: string; sub: string }[] = [
  { id: 'cash', label: 'Cash', sub: 'Drawer opens' },
  { id: 'gcash_qr', label: 'GCash QR', sub: 'Customer scans' },
  { id: 'gcash_tap', label: 'GCash tap', sub: 'Tap device' },
  { id: 'stub', label: 'Meal stub', sub: 'Billed to iQOR' },
];

export default function Payment({ lines, mode, onClose, onDone }: { lines: Line[]; mode: 'Dine-in' | 'Take-out'; onClose: () => void; onDone: () => void }) {
  const s = useSettings();
  const toast = useToast();
  const [method, setMethod] = useState<PayMethod>('cash');
  const [disc, setDisc] = useState<DiscountKind>('none');
  const [idName, setIdName] = useState('');
  const [idNo, setIdNo] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState('');
  const [tendered, setTendered] = useState('');
  const [ref, setRef] = useState('');
  const [stubColor, setStubColor] = useState(s.stubColors[0] ?? '');
  const [serial, setSerial] = useState('');
  const [amount, setAmount] = useState('');
  const [parts, setParts] = useState<Part[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Sale | null>(null);

  useEffect(() => () => { if (photoUrl) URL.revokeObjectURL(photoUrl); }, [photoUrl]);

  const t = computeTotals(lines, s.vatMode, s.customPct, disc);
  const paidSoFar = parts.reduce((a, p) => a + p.amount, 0);
  const remaining = t.due - paidSoFar;
  const cash = toCentavos(tendered || '0');
  // Cash: what is applied to the bill is capped at what is left; the rest is change.
  const cashApplied = isNaN(cash) ? 0 : Math.min(cash, remaining);
  const change = cash - remaining;
  // GCash: the amount defaults to everything left. A smaller amount means the rest is paid another way.
  const typed = amount.trim() ? toCentavos(amount) : remaining;
  const applied = method === 'cash' ? cashApplied : method === 'stub' ? remaining : typed;
  const covers = applied === remaining;
  const quick = [remaining, ...[10000, 20000, 50000, 100000].filter((v) => v > remaining)].slice(0, 4);

  const problems: string[] = [];
  if (disc !== 'none') {
    if (!idName.trim()) problems.push('ID holder name');
    if (!idNo.trim()) problems.push('ID number');
    if (!photo) problems.push('ID photo');
  }
  if (method === 'cash' && (isNaN(cash) || cash <= 0)) problems.push('cash received');
  if ((method === 'gcash_qr' || method === 'gcash_tap') && !/^\d{6,15}$/.test(ref.trim())) problems.push('GCash reference number (6 to 15 digits)');
  if ((method === 'gcash_qr' || method === 'gcash_tap') && (isNaN(typed) || typed <= 0 || typed > remaining)) problems.push(`an amount up to ${peso(remaining)}`);
  if (method === 'stub' && !serial.trim()) problems.push('stub serial number');

  const currentPart = (): Part => ({
    method, amount: applied,
    tendered: method === 'cash' ? cash : undefined,
    reference: method === 'gcash_qr' || method === 'gcash_tap' ? ref.trim() : undefined,
    stub: method === 'stub' ? { color: stubColor, serial: serial.trim() } : undefined,
  });
  const addPart = () => {
    if (problems.length || covers) return;
    setParts([...parts, currentPart()]);
    setTendered(''); setRef(''); setSerial(''); setAmount('');
    setMethod(method === 'cash' ? 'gcash_qr' : 'cash');
  };

  const pay = async () => {
    if (problems.length || busy || !covers) return;
    setBusy(true);
    try {
      const sale = await recordSale({
        mode, lines, totals: t, discount: disc, payments: [...parts, currentPart()],
        discountInfo: disc !== 'none' ? { name: idName.trim(), idNo: idNo.trim(), photo: photo ?? undefined } : undefined,
      });
      setDone(sale);
    } catch (e) {
      toast({ text: e instanceof StockError ? e.message : 'Could not save the sale: ' + (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };

  if (done) return <Receipt sale={done} outlet={s.outlet} onNext={onDone} />;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Payment">
      <div className="glass sheet">
        <section style={{ width: 300, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 style={{ fontSize: 22 }}>Summary</h2>
          {lines.map((l, i) => <div key={i} className="row" style={{ justifyContent: 'space-between' }}><span>{l.qty} × {l.name}</span><span>{peso(l.qty * l.price)}</span></div>)}
          <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
          <div className="row" role="group" aria-label="Discount" style={{ background: 'var(--tile)', borderRadius: 14, padding: 4 }}>
            {([['none', 'No discount'], ['senior', 'Senior'], ['pwd', 'PWD']] as const).map(([k, l]) => (
              <button key={k} className="grow" aria-pressed={disc === k} disabled={parts.length > 0} onClick={() => setDisc(k)} style={{ height: 40, borderRadius: 10, fontWeight: 600, background: disc === k ? 'var(--tile2)' : 'transparent' }}>{l}</button>
            ))}
          </div>
          {disc !== 'none' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label className="f">Name on ID<input className="fld" value={idName} onChange={(e) => setIdName(e.target.value)} /></label>
              <label className="f">{disc === 'senior' ? 'OSCA / Senior ID no.' : 'PWD ID no.'}<input className="fld" value={idNo} onChange={(e) => setIdNo(e.target.value)} /></label>
              <label className="btn" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                {photo ? 'Retake ID photo' : 'Take ID photo'}
                <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0] ?? null; setPhoto(f); setPhotoUrl(f ? URL.createObjectURL(f) : ''); }} />
              </label>
              {photoUrl && <img src={photoUrl} alt="ID photo taken" style={{ width: '100%', maxHeight: 120, objectFit: 'cover', borderRadius: 12 }} />}
            </div>
          )}
          <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }} className="small">
            <div className="row muted" style={{ justifyContent: 'space-between' }}><span>Gross</span><span>{peso(t.gross)}</span></div>
            {disc === 'none'
              ? <div className="row muted" style={{ justifyContent: 'space-between' }}><span>VAT ({Math.round(t.vatRate * 100)}%) included</span><span>{peso(t.vat)}</span></div>
              : <>
                  <div className="row muted" style={{ justifyContent: 'space-between' }}><span>VAT-exempt sale</span><span>{peso(t.vatExemptSales)}</span></div>
                  <div className="row muted" style={{ justifyContent: 'space-between' }}><span>{disc === 'senior' ? 'Senior' : 'PWD'} 20% and VAT removed</span><span>−{peso(t.discount)}</span></div>
                </>}
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 24, fontWeight: 700, marginTop: 4 }}><span>Due</span><span>{peso(t.due)}</span></div>
            {parts.map((p, i) => (
              <div key={i} className="row" style={{ justifyContent: 'space-between' }}>
                <span>Paid · {METHODS.find((m) => m.id === p.method)!.label}{p.reference ? ` ${p.reference}` : ''}</span>
                <span className="row">−{peso(p.amount)}<button className="btn ghost" style={{ height: 28, padding: '0 6px', fontSize: 12 }} aria-label="Remove this payment" onClick={() => setParts(parts.filter((_, j) => j !== i))}>✕</button></span>
              </div>
            ))}
            {parts.length > 0 && <div className="row" style={{ justifyContent: 'space-between', fontSize: 18, fontWeight: 700 }}><span>Left to pay</span><span>{peso(remaining)}</span></div>}
          </div>
        </section>

        <section className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ fontSize: 22 }}>Payment</h2>
            <button className="btn ghost" onClick={onClose}>Back to order</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
            {METHODS.map((m) => (
              <button key={m.id} aria-pressed={method === m.id} onClick={() => setMethod(m.id)}
                style={{ height: 68, borderRadius: 14, background: method === m.id ? 'var(--chipbg)' : 'var(--tile)', border: '1px solid ' + (method === m.id ? 'var(--a)' : 'var(--line)'), display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                <span style={{ fontWeight: 600 }}>{m.label}</span><span className="muted small">{m.sub}</span>
              </button>
            ))}
          </div>

          {method === 'cash' && <>
            <label className="f">Cash received<input className="fld" inputMode="decimal" style={{ fontSize: 28, height: 64 }} value={tendered} placeholder={(remaining / 100).toFixed(2)} onChange={(e) => setTendered(e.target.value)} /></label>
            {s.billButtons !== false ? <>
              <span className="muted small">Tap each bill the customer hands over. They add up: ₱500 + ₱100 + ₱20 = ₱620.</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 8 }}>
                {BILLS.map((v) => <button key={v} className="btn" aria-label={`Add ${peso(v)}`} onClick={() => setTendered((t) => addBill(t, v))}>+{peso(v).replace('.00', '')}</button>)}
              </div>
              <div className="row">
                <button className="btn grow" onClick={() => setTendered((remaining / 100).toFixed(2))}>Exact amount</button>
                <button className="btn ghost grow" onClick={() => setTendered('')}>Start over</button>
              </div>
            </> : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                {quick.map((v, i) => <button key={v} className="btn" onClick={() => setTendered((v / 100).toFixed(2))}>{i === 0 ? 'Exact' : peso(v).replace('.00', '')}</button>)}
              </div>
            )}
            <div className="row" style={{ justifyContent: 'space-between', padding: 14, borderRadius: 14, background: change >= 0 && tendered ? 'rgba(21,128,61,.26)' : 'var(--tile)', fontSize: 20 }}>
              {tendered && !isNaN(change) && change < 0
                ? <><span>Short by {peso(-change)}</span><span className="muted small">Add the cash, then pay the rest another way</span></>
                : <><span>Change</span><strong style={{ color: change >= 0 && tendered ? 'var(--ok)' : undefined }}>{tendered && !isNaN(change) && change >= 0 ? peso(change) : '—'}</strong></>}
            </div>
            <p className="muted small" style={{ margin: 0 }}>The cash drawer opens through the receipt printer when the receipt prints.</p>
          </>}

          {(method === 'gcash_qr' || method === 'gcash_tap') && <>
            <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
              {method === 'gcash_qr' && (s.qrImage
                ? <img src={s.qrImage} alt="Store GCash QR" style={{ width: 180, height: 180, borderRadius: 14, background: '#fff', padding: 8, objectFit: 'contain', imageRendering: 'pixelated' }} />
                : <div style={{ width: 180, height: 180, borderRadius: 14, background: '#fff', color: '#333', display: 'grid', placeItems: 'center', textAlign: 'center', fontSize: 12, padding: 10 }}>No QR yet. Upload your store's GCash QR in Settings › GCash QR, or point to the QR stand.</div>)}
              <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {method === 'gcash_qr' && <strong style={{ fontSize: 18 }}>{s.qrHeading || 'Pay with GCash'}</strong>}
                <p className="muted" style={{ margin: 0 }}>{method === 'gcash_qr' ? (s.qrNote || 'Scan with GCash, then show the cashier your receipt.') + ' Amount to pay: ' : 'Ask the customer to tap their card or phone on the GCash device for '}<strong style={{ color: 'var(--ink)' }}>{peso(isNaN(typed) ? remaining : typed)}</strong>. Then type the reference number from the GCash confirmation.</p>
              </div>
            </div>
            <label className="f">Amount (leave blank for the full {peso(remaining)})<input className="fld" inputMode="decimal" value={amount} placeholder={(remaining / 100).toFixed(2)} onChange={(e) => setAmount(e.target.value)} /></label>
            <label className="f">GCash reference number<input className="fld" inputMode="numeric" value={ref} onChange={(e) => setRef(e.target.value.replace(/\D/g, ''))} /></label>
          </>}

          {method === 'stub' && <>
            <p className="muted" style={{ margin: 0 }}>Collect the stub. It covers {parts.length ? 'the rest of this order' : 'this order'} ({peso(remaining)}) and is billed to iQOR.</p>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {s.stubColors.map((c) => <button key={c} className={'pill' + (stubColor === c ? ' on' : '')} aria-pressed={stubColor === c} onClick={() => setStubColor(c)}>{c}</button>)}
            </div>
            <label className="f">Stub serial number<input className="fld" value={serial} onChange={(e) => setSerial(e.target.value)} /></label>
          </>}

          <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {problems.length > 0 && <span className="muted small">Still needed: {problems.join(', ')}</span>}
            {covers
              ? <button className="btn primary big" disabled={problems.length > 0 || busy} onClick={pay}>{busy ? 'Saving…' : `Complete sale · ${peso(t.due)}`}</button>
              : <button className="btn primary big" disabled={problems.length > 0 || applied <= 0} onClick={addPart}>Take {peso(applied)}, pay {peso(remaining - applied)} another way</button>}
          </div>
        </section>
      </div>
    </div>
  );
}

function Receipt({ sale, outlet, onNext }: { sale: Sale; outlet: string; onNext: () => void }) {
  const name = (m: PayMethod) => METHODS.find((x) => x.id === m)?.label ?? m;
  const cashPart = sale.payments.find((p) => p.method === 'cash');
  const changeGiven = cashPart?.tendered !== undefined ? cashPart.tendered - cashPart.amount : undefined;
  const body = (
    <div id="receipt">
      <div className="c"><strong>KUSINAKU</strong><br />{outlet}<br />Sale #{sale.no} · {sale.mode}<br />{new Date(sale.at).toLocaleString('en-PH')}</div>
      <hr />
      {sale.lines.map((l, i) => <div key={i} className="r"><span>{l.qty} {l.name}</span><span>{(l.qty * l.price / 100).toFixed(2)}</span></div>)}
      <hr />
      {sale.discount !== 'none' && <div className="r"><span>{sale.discount === 'senior' ? 'Senior' : 'PWD'} disc.</span><span>-{(sale.totals.discount / 100).toFixed(2)}</span></div>}
      <div className="r"><strong>TOTAL</strong><strong>{(sale.totals.due / 100).toFixed(2)}</strong></div>
      <div className="r"><span>VATable</span><span>{(sale.totals.vatableSales / 100).toFixed(2)}</span></div>
      <div className="r"><span>VAT</span><span>{(sale.totals.vat / 100).toFixed(2)}</span></div>
      <div className="r"><span>VAT-exempt</span><span>{(sale.totals.vatExemptSales / 100).toFixed(2)}</span></div>
      {sale.payments.map((p, i) => (
        <div key={i}>
          <div className="r"><span>{name(p.method)}</span><span>{((p.tendered ?? p.amount) / 100).toFixed(2)}</span></div>
          {p.reference && <div>Ref: {p.reference}</div>}
          {p.stub && <div>Stub: {p.stub.color} #{p.stub.serial}</div>}
        </div>
      ))}
      {changeGiven !== undefined && <div className="r"><span>Change</span><span>{(changeGiven / 100).toFixed(2)}</span></div>}
      <hr />
      <div className="c">This is not an official receipt.<br />Salamat!</div>
    </div>
  );
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Sale complete">
      <div className="glass" style={{ width: 420, padding: 24, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', textAlign: 'center' }}>
        <div style={{ width: 72, height: 72, borderRadius: '50%', background: 'rgba(21,128,61,.26)', color: 'var(--ok)', display: 'grid', placeItems: 'center', fontSize: 34 }}>✓</div>
        <h2 style={{ fontSize: 26 }}>Sale #{sale.no} saved</h2>
        {changeGiven !== undefined && <div style={{ fontSize: 20 }}>Change <strong>{peso(changeGiven)}</strong></div>}
        <div className="row" style={{ width: '100%' }}>
          <button className="btn grow" onClick={() => window.print()}>Print receipt</button>
          <button className="btn primary grow" onClick={onNext}>New order</button>
        </div>
      </div>
      {createPortal(body, document.body)}
    </div>
  );
}
