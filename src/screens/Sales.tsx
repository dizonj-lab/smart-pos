import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, today, type Sale } from '../db';
import { peso } from '../money';

const NAMES: Record<string, string> = { cash: 'Cash', gcash_qr: 'GCash QR', gcash_tap: 'GCash tap', stub: 'Meal stub' };

export default function Sales() {
  const [day, setDay] = useState('');
  useEffect(() => { today().then(setDay); }, []);
  const sales = useLiveQuery(() => (day ? db.sales.where('day').equals(day).reverse().sortBy('no') : Promise.resolve([] as Sale[])), [day]) ?? [];
  const gross = sales.reduce((s, x) => s + x.totals.due, 0);
  const by = Object.keys(NAMES).map((k) => ({ k, n: sales.filter((s) => s.method === k).reduce((a, s) => a + s.totals.due, 0) }));
  const disc = sales.filter((s) => s.discount !== 'none');

  return (
    <>
      <div className="head">
        <div className="grow">
          <div className="muted small">Business day starting {day} at 7 PM</div>
          <h1 style={{ fontSize: 28 }}>Sales tonight</h1>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 10 }}>
        <div className="glass" style={{ padding: 14 }}><div className="muted small">Gross sales</div><div style={{ fontSize: 24, fontWeight: 700 }}>{peso(gross)}</div></div>
        <div className="glass" style={{ padding: 14 }}><div className="muted small">Transactions</div><div style={{ fontSize: 24, fontWeight: 700 }}>{sales.length}</div></div>
        {by.map((b) => <div key={b.k} className="glass" style={{ padding: 14 }}><div className="muted small">{NAMES[b.k]}</div><div style={{ fontSize: 20, fontWeight: 600 }}>{peso(b.n)}</div></div>)}
      </div>
      <section className="glass scroll" style={{ padding: 12, flex: 1 }}>
        {!sales.length && <p className="muted" style={{ textAlign: 'center' }}>No sales yet tonight.</p>}
        {sales.length > 0 && (
          <table>
            <thead><tr><th>#</th><th>Time</th><th>Items</th><th>Payment</th><th>Discount</th><th className="num">Total</th></tr></thead>
            <tbody>
              {sales.map((s) => (
                <tr key={s.id}>
                  <td>{s.no}</td>
                  <td className="muted">{new Date(s.at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}</td>
                  <td>{s.lines.map((l) => `${l.qty} ${l.name}`).join(', ')}</td>
                  <td>{NAMES[s.method]}{s.reference ? <div className="muted small">Ref {s.reference}</div> : null}{s.stub ? <div className="muted small">{s.stub.color} #{s.stub.serial}</div> : null}</td>
                  <td>{s.discount === 'none' ? <span className="muted">—</span> : <span className="chip">{s.discount === 'senior' ? 'Senior' : 'PWD'} · ID photo {s.discountInfo?.photo ? 'saved' : 'missing'}</span>}</td>
                  <td className="num" style={{ fontWeight: 600 }}>{peso(s.totals.due)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {disc.length > 0 && <p className="muted small" style={{ margin: 0 }}>{disc.length} Senior/PWD sale(s) tonight, each with an ID photo kept on this tablet.</p>}
    </>
  );
}
