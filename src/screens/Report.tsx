import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addDays, db, today } from '../db';
import { peso } from '../money';
import { buildReport, dayLabel, METHOD_NAMES, subject, toCsv, toText } from '../report';
import { useSettings, useToast } from '../ui';
import CashCheckPanel from './CashCheck';
import { linksOf, reportEmails } from '../principals';
import LossCheckPanel from './LossCheck';

/** The daily report for iQOR: gross sales, menu plan, refills and inventory, ready to email. */
export default function Report() {
  const toast = useToast();
  const s = useSettings();
  const [base, setBase] = useState('');
  const [day, setDay] = useState('');
  useEffect(() => { today().then((t) => { setBase(t); setDay(t); }); }, []);
  // Rebuild whenever sales, stock or menus change.
  const r = useLiveQuery(async () => { if (!day) return undefined; await Promise.all([db.sales.count(), db.moves.count(), db.menus.count(), db.shifts.count()]); return buildReport(day); }, [day]);
  if (!r) return null;
  const S = r.sales;
  const file = () => new File([toCsv(r)], `${r.outlet.replace(/[^\w-]+/g, '-')}-${r.day}.csv`, { type: 'text/csv' });

  const share = async () => {
    const data = { title: subject(r), text: toText(r), files: [file()] };
    try {
      if (navigator.canShare?.(data)) return await navigator.share(data);
      if (navigator.share) return await navigator.share({ title: data.title, text: data.text });
      toast({ text: 'This browser cannot share. Use Email or Download instead.', bad: true });
    } catch (e) { if ((e as Error).name !== 'AbortError') toast({ text: (e as Error).message, bad: true }); }
  };
  const email = () => {
    const to = reportEmails(linksOf(s)).join(',');
    location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject(r))}&body=${encodeURIComponent(toText(r))}`;
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file()); a.download = file().name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const rel = day === base ? 'Tonight' : day === addDays(base, -1) ? 'Last night' : '';
  const tile = (l: string, v: string, sub?: string) => <div className="glass" style={{ padding: 14 }}><div className="muted small">{l}</div><div style={{ fontSize: 22, fontWeight: 700 }}>{v}</div>{sub && <div className="muted small">{sub}</div>}</div>;

  return (
    <>
      <div className="head">
        <div className="grow">
          <div className="muted small">Daily report for iQOR · {dayLabel(r.day)}</div>
          <h1 style={{ fontSize: 28 }}>Report</h1>
        </div>
        <div className="glass row" role="group" aria-label="Report date" style={{ padding: 4, borderRadius: 14, gap: 4 }}>
          <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Previous day" onClick={() => setDay(addDays(day, -1))}>‹</button>
          <div style={{ minWidth: 110, textAlign: 'center', lineHeight: 1.2 }}><div style={{ fontWeight: 600 }}>{r.day}</div><div className="muted small">{rel}</div></div>
          <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Next day" disabled={day >= base} onClick={() => setDay(addDays(day, 1))}>›</button>
        </div>
        <button className="btn" onClick={download}>Download CSV</button>
        <button className="btn" onClick={email} title={reportEmails(linksOf(s)).length ? `To ${reportEmails(linksOf(s)).join(', ')}` : 'Set a principal report email in Settings › Principals'}>Email</button>
        <button className="btn primary" onClick={share}>Share report</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 10 }}>
        {tile('Gross sales', peso(S.gross), `${S.count} transactions`)}
        {tile('Cash', peso(S.byMethod.cash))}
        {tile('GCash', peso(S.byMethod.gcash_qr + S.byMethod.gcash_tap))}
        {tile('Meal stubs to bill iQOR', peso(S.byMethod.stub), `${S.stubs.length} stub(s)`)}
        {tile('Voids', String(S.voids.count), S.voids.count ? peso(S.voids.amount) + ' not in gross' : undefined)}
      </div>

      <CashCheckPanel c={r.cash} />

      <LossCheckPanel day={day} />

      <div className="row" style={{ alignItems: 'stretch', gap: 14, flex: 1, minHeight: 0 }}>
        <section className="glass scroll" style={{ width: 380, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <h2 style={{ fontSize: 18 }}>Menu plan</h2>
            {r.menu.length ? <p style={{ margin: '6px 0 0' }}>{r.menu.map((m) => m.name).join(', ')}</p> : <p className="muted" style={{ margin: '6px 0 0' }}>No menu was set for this day.</p>}
            {r.nextMenu.length > 0 && <p className="muted small" style={{ margin: '6px 0 0' }}>Next day: {r.nextMenu.map((m) => m.name).join(', ')}</p>}
          </div>
          <div>
            <h2 style={{ fontSize: 18 }}>Refills</h2>
            {r.carriedOver.length > 0 && <p className="small" style={{ margin: '6px 0' }}>Carried over and reheated: {r.carriedOver.map((c) => `${c.name} (${c.qty})`).join(', ')}</p>}
            {r.refills.length ? r.refills.map((f, i) => <div key={i} className="row small" style={{ justifyContent: 'space-between' }}><span>{new Date(f.at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })} · {f.name}</span><strong>+{f.qty}</strong></div>)
              : <p className="muted small" style={{ margin: '6px 0 0' }}>No refills logged. Add cooked batches of warm meals in Inventory &gt; Stock in.</p>}
          </div>
          <div>
            <h2 style={{ fontSize: 18 }}>Sales detail</h2>
            <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
              {Object.entries(S.byMethod).filter(([, v]) => v).map(([k, v]) => <div key={k} className="row" style={{ justifyContent: 'space-between' }}><span>{METHOD_NAMES[k as keyof typeof METHOD_NAMES]}</span><span>{peso(v)}</span></div>)}
              <div className="row muted" style={{ justifyContent: 'space-between' }}><span>VAT included</span><span>{peso(S.vat)}</span></div>
              {(S.discounts.senior + S.discounts.pwd) > 0 && <div className="row muted" style={{ justifyContent: 'space-between' }}><span>Senior {S.discounts.senior} · PWD {S.discounts.pwd}</span><span>−{peso(S.discounts.amount)}</span></div>}
              {S.stubs.map((st, i) => <div key={i} className="row muted" style={{ justifyContent: 'space-between' }}><span>Stub {st.color} #{st.serial}</span><span>{peso(st.amount)}</span></div>)}
            </div>
          </div>
          {S.top.length > 0 && <div>
            <h2 style={{ fontSize: 18 }}>Best sellers</h2>
            {S.top.slice(0, 5).map((t) => <div key={t.name} className="row small" style={{ justifyContent: 'space-between', marginTop: 4 }}><span>{t.name}</span><span>{t.qty}</span></div>)}
          </div>}
        </section>

        <section className="glass grow scroll" style={{ padding: 12 }}>
          <h2 style={{ fontSize: 18, margin: '4px 4px 0' }}>Inventory</h2>
          {!r.inventory.length && <p className="muted" style={{ textAlign: 'center' }}>No stock activity for this day.</p>}
          {r.inventory.length > 0 && (
            <table>
              <thead><tr><th>Item</th><th className="num">Opening</th><th className="num">Added</th><th className="num">Sold</th><th className="num">Waste</th><th className="num">Count adj.</th><th className="num">Closing</th></tr></thead>
              <tbody>
                {r.inventory.map((i) => (
                  <tr key={i.name}>
                    <td><strong>{i.name}</strong><div className="muted small">{i.category}</div></td>
                    <td className="num">{i.opening}</td><td className="num">{i.added || ''}</td><td className="num">{i.sold || ''}</td><td className="num">{i.waste || ''}</td>
                    <td className="num" style={{ color: i.adjusted ? 'var(--warn)' : undefined }}>{i.adjusted ? (i.adjusted > 0 ? '+' : '') + i.adjusted : ''}</td>
                    <td className="num" style={{ fontWeight: 700 }}>{i.closing}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}
