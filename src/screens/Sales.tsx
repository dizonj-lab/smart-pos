import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, saleNo, today, voidSale, type Sale } from '../db';
import { peso } from '../money';
import { useSettings, useToast, useUser } from '../ui';
import { can, supervisorByPin } from '../auth';
import { buildReport } from '../report';
import CashCheckPanel from './CashCheck';

const NAMES: Record<string, string> = { cash: 'Cash', gcash_qr: 'GCash QR', gcash_tap: 'GCash tap', stub: 'Meal stub' };
const REASONS = ['Wrong order', 'Customer cancelled', 'Refund: food problem', 'Payment problem', 'Training sale'];

export default function Sales() {
  const toast = useToast();
  const [day, setDay] = useState('');
  const [voiding, setVoiding] = useState<Sale | null>(null);
  const [reason, setReason] = useState('');
  const [supPin, setSupPin] = useState('');
  const user = useUser();
  const needsApproval = !can(user, 'void');
  const readOnly = user?.role === 'auditor';
  const blind = useSettings().blindCount ?? true;
  const anyOpen = useLiveQuery(async () => (await db.shifts.where('day').equals(day || '-').filter((x) => !x.closedAt).count()) > 0, [day]) ?? true;
  // With blind counting on, someone who can't void (a cashier) doesn't see tonight's takings until the drawer is counted.
  const hide = blind && !can(user, 'void') && anyOpen;
  useEffect(() => { today().then(setDay); }, []);
  const cash = useLiveQuery(async () => { if (!day) return undefined; await Promise.all([db.sales.count(), db.shifts.count()]); return (await buildReport(day)).cash; }, [day]);
  const sales = useLiveQuery(() => (day ? db.sales.where('day').equals(day).reverse().sortBy('no') : Promise.resolve([] as Sale[])), [day]) ?? [];
  const ok = sales.filter((s) => s.status !== 'void');
  const gross = ok.reduce((s, x) => s + x.totals.due, 0);
  const by = Object.keys(NAMES).map((k) => ({ k, n: ok.reduce((a, s) => a + s.payments.filter((p) => p.method === k).reduce((b, p) => b + p.amount, 0), 0) }));
  const disc = ok.filter((s) => s.discount !== 'none');
  const voids = sales.length - ok.length;

  const confirmVoid = async () => {
    if (!voiding) return;
    try {
      let approvedBy: string | undefined;
      if (needsApproval) {
        const sup = await supervisorByPin(supPin);
        if (!sup) { setSupPin(''); return toast({ text: 'That PIN cannot approve voids', bad: true }); }
        approvedBy = sup.name;
      }
      await voidSale(voiding.id!, reason, approvedBy);
      toast({ text: `Sale #${saleNo(voiding)} voided. Stock was put back.` });
      setVoiding(null); setReason(''); setSupPin('');
    } catch (e) {
      toast({ text: (e as Error).message, bad: true });
    }
  };

  return (
    <>
      <div className="head">
        <div className="grow">
          <div className="muted small">Business day {day}{voids ? ` · ${voids} voided` : ''}</div>
          <h1 style={{ fontSize: 28 }}>Sales tonight</h1>
        </div>
      </div>
      {hide ? <div className="glass" style={{ padding: 14 }}><strong>{ok.length} sale(s) tonight.</strong> <span className="muted">Totals show after the drawer is counted at close.</span></div> :
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 10 }}>
        <div className="glass" style={{ padding: 14 }}><div className="muted small">Gross sales</div><div style={{ fontSize: 24, fontWeight: 700 }}>{peso(gross)}</div></div>
        <div className="glass" style={{ padding: 14 }}><div className="muted small">Transactions</div><div style={{ fontSize: 24, fontWeight: 700 }}>{ok.length}</div></div>
        {by.map((b) => <div key={b.k} className="glass" style={{ padding: 14 }}><div className="muted small">{NAMES[b.k]}</div><div style={{ fontSize: 20, fontWeight: 600 }}>{peso(b.n)}</div></div>)}
      </div>}
      {cash && <CashCheckPanel c={cash} />}
      <section className="glass scroll" style={{ padding: 12, flex: 1, minHeight: 160 }}>
        {!sales.length && <p className="muted" style={{ textAlign: 'center' }}>No sales yet tonight.</p>}
        {sales.length > 0 && (
          <table>
            <thead><tr><th>#</th><th>Time</th><th>Items</th><th>Payment</th><th>Discount</th>{!hide && <th className="num">Total</th>}<th></th></tr></thead>
            <tbody>
              {sales.map((s) => {
                const v = s.status === 'void';
                return (
                  <tr key={s.id} style={{ opacity: v ? 0.55 : 1 }}>
                    <td>{saleNo(s)}</td>
                    <td className="muted">{new Date(s.at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}{s.by && <div className="small">{s.by}</div>}</td>
                    <td style={{ textDecoration: v ? 'line-through' : undefined }}>{s.lines.map((l) => `${l.qty} ${l.name}`).join(', ')}</td>
                    <td>
                      {s.payments.map((p, i) => (
                        <div key={i}>
                          {NAMES[p.method]}{s.payments.length > 1 && !hide ? ` ${peso(p.amount)}` : ''}
                          {p.reference ? <div className="muted small">Ref {p.reference}</div> : null}
                          {p.stub ? <div className="muted small">{p.stub.color} #{p.stub.serial}</div> : null}
                        </div>
                      ))}
                    </td>
                    <td>{s.discount === 'none' ? <span className="muted">—</span> : <span className="chip">{s.discount === 'senior' ? 'Senior' : 'PWD'} · ID photo {s.discountInfo?.photo ? 'saved' : 'missing'}</span>}</td>
                    {!hide && <td className="num" style={{ fontWeight: 600, textDecoration: v ? 'line-through' : undefined }}>{peso(s.totals.due)}</td>}
                    <td className="num">
                      {v ? <span className="chip bad" title={s.voidReason}>Void · {s.voidReason}{s.voidBy ? ` · ${s.voidBy}` : ''}</span>
                        : readOnly ? null : <button className="btn" style={{ height: 40 }} onClick={() => { setVoiding(s); setReason(''); }}>Void / refund</button>}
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
        <div className="overlay" role="dialog" aria-modal="true" aria-label={`Void sale ${saleNo(voiding)}`}>
          <div className="glass" style={{ width: 460, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h2 style={{ fontSize: 22 }}>Void sale #{saleNo(voiding)}?</h2>
            <p className="muted" style={{ margin: 0 }}>
              {peso(voiding.totals.due)} comes off tonight's sales and the stock goes back.
              {voiding.payments.some((p) => p.method === 'cash') ? ' Give back the cash from the drawer.' : ''}
              {voiding.payments.some((p) => p.method.startsWith('gcash')) ? ' Refund the GCash payment from the GCash for Business app.' : ''}
            </p>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {REASONS.map((r) => <button key={r} className={'pill' + (reason === r ? ' on' : '')} aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}
            </div>
            <label className="f">Reason<input className="fld" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Pick one above or type it" /></label>
            {needsApproval && <label className="f">Supervisor PIN to approve<input className="fld" type="password" inputMode="numeric" autoComplete="off" value={supPin} onChange={(e) => setSupPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>}
            <div className="row">
              <button className="btn grow" onClick={() => { setVoiding(null); setSupPin(''); }}>Keep sale</button>
              <button className="btn grow" style={{ background: 'rgba(220,60,60,.35)' }} disabled={!reason.trim() || (needsApproval && supPin.length < 4)} onClick={confirmVoid}>Void sale</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
