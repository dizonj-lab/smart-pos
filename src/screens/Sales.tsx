import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { cashCheck, db, today, voidSale, type Sale } from '../db';
import { peso } from '../money';
import { useToast } from '../ui';

const NAMES: Record<string, string> = { cash: 'Cash', gcash_qr: 'GCash QR', gcash_tap: 'GCash tap', stub: 'Meal stub' };
const REASONS = ['Wrong order', 'Customer cancelled', 'Refund: food problem', 'Payment problem', 'Training sale'];

export default function Sales() {
  const toast = useToast();
  const [day, setDay] = useState('');
  const [voiding, setVoiding] = useState<Sale | null>(null);
  const [reason, setReason] = useState('');
  useEffect(() => { today().then(setDay); }, []);
  const sales = useLiveQuery(() => (day ? db.sales.where('day').equals(day).reverse().sortBy('no') : Promise.resolve([] as Sale[])), [day]) ?? [];
  const ok = sales.filter((s) => s.status !== 'void');
  const gross = ok.reduce((s, x) => s + x.totals.due, 0);
  const by = Object.keys(NAMES).map((k) => ({ k, n: ok.reduce((a, s) => a + s.payments.filter((p) => p.method === k).reduce((b, p) => b + p.amount, 0), 0) }));
  const disc = ok.filter((s) => s.discount !== 'none');
  const voids = sales.length - ok.length;

  const confirmVoid = async () => {
    if (!voiding) return;
    try {
      await voidSale(voiding.id!, reason);
      toast({ text: `Sale #${voiding.no} voided. Stock was put back.` });
      setVoiding(null); setReason('');
    } catch (e) {
      toast({ text: (e as Error).message, bad: true });
    }
  };

  return (
    <>
      <div className="head">
        <div className="grow">
          <div className="muted small">Business day starting {day} at 7 PM{voids ? ` · ${voids} voided` : ''}</div>
          <h1 style={{ fontSize: 28 }}>Sales tonight</h1>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 10 }}>
        <div className="glass" style={{ padding: 14 }}><div className="muted small">Gross sales</div><div style={{ fontSize: 24, fontWeight: 700 }}>{peso(gross)}</div></div>
        <div className="glass" style={{ padding: 14 }}><div className="muted small">Transactions</div><div style={{ fontSize: 24, fontWeight: 700 }}>{ok.length}</div></div>
        {by.map((b) => <div key={b.k} className="glass" style={{ padding: 14 }}><div className="muted small">{NAMES[b.k]}</div><div style={{ fontSize: 20, fontWeight: 600 }}>{peso(b.n)}</div></div>)}
      </div>
      {day && <CashCheckPanel day={day} />}
      <section className="glass scroll" style={{ padding: 12, flex: 1 }}>
        {!sales.length && <p className="muted" style={{ textAlign: 'center' }}>No sales yet tonight.</p>}
        {sales.length > 0 && (
          <table>
            <thead><tr><th>#</th><th>Time</th><th>Items</th><th>Payment</th><th>Discount</th><th className="num">Total</th><th></th></tr></thead>
            <tbody>
              {sales.map((s) => {
                const v = s.status === 'void';
                return (
                  <tr key={s.id} style={{ opacity: v ? 0.55 : 1 }}>
                    <td>{s.no}</td>
                    <td className="muted">{new Date(s.at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}</td>
                    <td style={{ textDecoration: v ? 'line-through' : undefined }}>{s.lines.map((l) => `${l.qty} ${l.name}`).join(', ')}</td>
                    <td>
                      {s.payments.map((p, i) => (
                        <div key={i}>
                          {NAMES[p.method]}{s.payments.length > 1 ? ` ${peso(p.amount)}` : ''}
                          {p.reference ? <div className="muted small">Ref {p.reference}</div> : null}
                          {p.stub ? <div className="muted small">{p.stub.color} #{p.stub.serial}</div> : null}
                        </div>
                      ))}
                    </td>
                    <td>{s.discount === 'none' ? <span className="muted">—</span> : <span className="chip">{s.discount === 'senior' ? 'Senior' : 'PWD'} · ID photo {s.discountInfo?.photo ? 'saved' : 'missing'}</span>}</td>
                    <td className="num" style={{ fontWeight: 600, textDecoration: v ? 'line-through' : undefined }}>{peso(s.totals.due)}</td>
                    <td className="num">
                      {v ? <span className="chip bad" title={s.voidReason}>Void · {s.voidReason}</span>
                        : <button className="btn" style={{ height: 40 }} onClick={() => { setVoiding(s); setReason(''); }}>Void / refund</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {disc.length > 0 && <p className="muted small" style={{ margin: 0 }}>{disc.length} Senior/PWD sale(s) tonight, each with an ID photo kept on this tablet.</p>}

      {voiding && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={`Void sale ${voiding.no}`}>
          <div className="glass" style={{ width: 460, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h2 style={{ fontSize: 22 }}>Void sale #{voiding.no}?</h2>
            <p className="muted" style={{ margin: 0 }}>
              {peso(voiding.totals.due)} comes off tonight's sales and the stock goes back.
              {voiding.payments.some((p) => p.method === 'cash') ? ' Give back the cash from the drawer.' : ''}
              {voiding.payments.some((p) => p.method.startsWith('gcash')) ? ' Refund the GCash payment from the GCash for Business app.' : ''}
            </p>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {REASONS.map((r) => <button key={r} className={'pill' + (reason === r ? ' on' : '')} aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}
            </div>
            <label className="f">Reason<input className="fld" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Pick one above or type it" /></label>
            <div className="row">
              <button className="btn grow" onClick={() => setVoiding(null)}>Keep sale</button>
              <button className="btn grow" style={{ background: 'rgba(220,60,60,.35)' }} disabled={!reason.trim()} onClick={confirmVoid}>Void sale</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const time = (t: number) => new Date(t).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });

/** Cash in the drawers next to tonight's cash sales, for every tablet. */
function CashCheckPanel({ day }: { day: string }) {
  const c = useLiveQuery(() => cashCheck(day), [day]);
  const [open, setOpen] = useState(false);
  const [spot, setSpot] = useState(''); // a quick count of the cash in the drawer right now; not saved
  if (!c) return null;
  const spotC = spot.trim() === '' ? NaN : Math.round(Number(spot) * 100);
  const spotDiff = isNaN(spotC) ? undefined : spotC - c.shouldHave;
  const openCount = c.drawers.filter((d) => d.counted === undefined).length;
  const tone = (v?: number) => (v === undefined ? undefined : v === 0 ? 'var(--ok)' : 'var(--warn)');
  const ovs = (v: number) => (v === 0 ? 'Matches ✓' : `${v > 0 ? 'Over' : 'Short'} ${peso(Math.abs(v))}`);
  return (
    <section className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }} aria-label="Cash drawer compared with sales">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ fontSize: 20 }}>Cash drawer vs sales tonight</h2>
        {c.drawers.length > 0 && <button className="btn ghost" style={{ height: 36 }} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} each drawer ({c.drawers.length})</button>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 10 }}>
        <Stat l="Cash sales tonight" v={peso(c.cashSales)} />
        <Stat l="+ Starting cash (floats)" v={peso(c.floats)} />
        <Stat l="= Should be in the drawers" v={peso(c.shouldHave)} bold />
        {c.allClosed
          ? <Stat l="Counted at close" v={peso(c.counted)} />
          : <label style={{ padding: '10px 12px', borderRadius: 14, background: 'var(--tile)' }}><div className="muted small">Count the drawer now (₱){openCount ? ` · ${openCount} open` : ''}</div>
              <input className="fld" inputMode="decimal" placeholder="Type the cash on hand" aria-label="Cash counted in the drawer now" style={{ height: 34, marginTop: 2, fontSize: 16, fontWeight: 600 }} value={spot} onChange={(e) => setSpot(e.target.value.replace(/[^\d.]/g, ''))} /></label>}
        <Stat l={c.allClosed ? 'Difference' : 'Difference (quick check, not saved)'} v={c.variance !== undefined ? ovs(c.variance) : spotDiff !== undefined ? ovs(spotDiff) : c.drawers.length ? 'Type a count' : 'No shift yet'} color={tone(c.variance ?? spotDiff)} bold />
      </div>
      {c.outside.count > 0 && (
        <p className="chip warn" style={{ margin: 0, padding: '8px 12px', fontSize: 13, borderRadius: 12 }}>
          {peso(c.outside.amount)} cash from {c.outside.count} sale(s) (#{c.outside.nos.join(', #')}) was taken with no shift open, so it belongs to no drawer. It is included in "Should be in the drawers" above.
        </p>
      )}
      {open && (
        <table>
          <thead><tr><th>Drawer</th><th className="num">Starting cash</th><th className="num">Cash sales</th><th className="num">Should have</th><th className="num">Counted</th><th className="num">Difference</th></tr></thead>
          <tbody>
            {c.drawers.map((d) => (
              <tr key={d.shift.id}>
                <td><strong>{d.mine ? 'This tablet' : 'Tablet ' + (d.shift.device ?? '').slice(0, 4).toUpperCase()}</strong><div className="muted small">Opened {time(d.shift.openedAt)}{d.shift.closedAt ? ` · closed ${time(d.shift.closedAt)}` : ' · open'}</div></td>
                <td className="num">{peso(d.shift.float)}</td>
                <td className="num">{peso(d.cashIn)}</td>
                <td className="num" style={{ fontWeight: 600 }}>{peso(d.expected)}</td>
                <td className="num">{d.counted === undefined ? <span className="muted">Not closed</span> : peso(d.counted)}</td>
                <td className="num" style={{ fontWeight: 600, color: tone(d.variance) }}>{d.variance === undefined ? '—' : ovs(d.variance)}{d.shift.note ? <div className="muted small">{d.shift.note}</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Stat({ l, v, bold, color }: { l: string; v: string; bold?: boolean; color?: string }) {
  return <div style={{ padding: '10px 12px', borderRadius: 14, background: 'var(--tile)' }}><div className="muted small">{l}</div><div style={{ fontSize: 18, fontWeight: bold ? 700 : 600, color }}>{v}</div></div>;
}
