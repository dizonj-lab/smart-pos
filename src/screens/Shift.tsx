import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { closeShift, countAll, currentShift, db, openShift, summarizeShift } from '../db';
import { peso } from '../money';
import { toCentavos, useItems, useStock, useToast } from '../ui';

/** Opening float, cash count at close, and the end-of-night stock count. */
export default function Shift() {
  const toast = useToast();
  const shift = useLiveQuery(() => currentShift(), []);
  const summary = useLiveQuery(async () => {
    const s = await currentShift();
    // Re-run whenever sales change.
    await db.sales.count();
    return s ? summarizeShift(s) : null;
  }, []);
  const lastClosed = useLiveQuery(async () => (await db.shifts.orderBy('id').reverse().filter((s) => !!s.closedAt).first()) ?? null, []);
  const [float, setFloat] = useState('1000');
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');

  if (shift === undefined && summary === undefined) return null;

  if (!shift) {
    return (
      <>
        <Head sub="No shift is open" />
        <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
          <section className="glass" style={{ width: 420, padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2 style={{ fontSize: 22 }}>Open a shift</h2>
            <p className="muted" style={{ margin: 0 }}>Count the starting cash (float) in the drawer. The register can take orders once the shift is open.</p>
            <label className="f">Starting cash in the drawer (₱)<input className="fld" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} /></label>
            <button className="btn primary big" onClick={async () => {
              const f = toCentavos(float || '0');
              if (isNaN(f)) return toast({ text: 'Enter the float like 1000 or 1000.50', bad: true });
              try { await openShift(f); toast({ text: `Shift open with ${peso(f)} in the drawer` }); } catch (e) { toast({ text: (e as Error).message, bad: true }); }
            }}>Open shift</button>
          </section>
          {lastClosed && <LastShift s={lastClosed} />}
        </div>
      </>
    );
  }

  const c = toCentavos(counted || 'x');
  const variance = isNaN(c) || !summary ? null : c - summary.expected;

  return (
    <>
      <Head sub={`Shift open since ${new Date(shift.openedAt).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}${shift.openedBy ? ` by ${shift.openedBy.name}` : ''} · float ${peso(shift.float)}`} />
      <div className="row" style={{ alignItems: 'stretch', gap: 14, flex: 1, minHeight: 0 }}>
        <section className="glass" style={{ width: 400, padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: 22 }}>Close the drawer</h2>
          {summary && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14 }}>
              <Line l="Sales this shift" r={`${summary.sales}${summary.voids ? ` (${summary.voids} voided)` : ''}`} />
              <Line l="Gross" r={peso(summary.gross)} />
              <Line l="GCash QR and tap" r={peso(summary.byMethod.gcash_qr + summary.byMethod.gcash_tap)} muted />
              <Line l="Meal stubs (bill iQOR)" r={peso(summary.byMethod.stub)} muted />
              <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
              <Line l="Starting cash" r={peso(shift.float)} muted />
              <Line l="Cash sales" r={peso(summary.cashIn)} muted />
              <Line l="Cash that should be in the drawer" r={peso(summary.expected)} bold />
            </div>
          )}
          <label className="f">Cash counted (₱)<input className="fld" inputMode="decimal" style={{ fontSize: 24, height: 60 }} value={counted} onChange={(e) => setCounted(e.target.value)} /></label>
          {variance !== null && (
            <div className="row" style={{ justifyContent: 'space-between', padding: 12, borderRadius: 14, fontSize: 18, background: variance === 0 ? 'rgba(21,128,61,.26)' : 'rgba(245,158,11,.22)' }}>
              <span>{variance === 0 ? 'Drawer matches' : variance > 0 ? 'Over' : 'Short'}</span>
              <strong>{variance === 0 ? '✓' : peso(Math.abs(variance))}</strong>
            </div>
          )}
          <label className="f">Note (needed if over or short)<input className="fld" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <button className="btn primary big" style={{ marginTop: 'auto' }} disabled={variance === null || (variance !== 0 && !note.trim())} onClick={async () => {
            try {
              const r = await closeShift(c, note.trim());
              toast({ text: `Shift closed. ${r.variance === 0 ? 'Drawer matched.' : `${r.variance > 0 ? 'Over' : 'Short'} by ${peso(Math.abs(r.variance))}.`}` });
              setCounted(''); setNote('');
            } catch (e) { toast({ text: (e as Error).message, bad: true }); }
          }}>Close shift</button>
        </section>
        <StockCount />
      </div>
    </>
  );
}

function Head({ sub }: { sub: string }) {
  return <div className="head"><div className="grow"><div className="muted small">{sub}</div><h1 style={{ fontSize: 28 }}>Shift and cash drawer</h1></div></div>;
}

function Line({ l, r, muted, bold }: { l: string; r: string; muted?: boolean; bold?: boolean }) {
  return <div className={'row' + (muted ? ' muted' : '')} style={{ justifyContent: 'space-between', fontWeight: bold ? 700 : undefined, fontSize: bold ? 16 : undefined }}><span>{l}</span><span>{r}</span></div>;
}

function LastShift({ s }: { s: { closedAt?: number; counted?: number; expected?: number; note?: string; openedBy?: { name: string }; closedBy?: { name: string } } }) {
  const v = (s.counted ?? 0) - (s.expected ?? 0);
  return (
    <section className="glass" style={{ width: 360, padding: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <h2 style={{ fontSize: 20 }}>Last shift</h2>
      <Line l="Closed" r={new Date(s.closedAt!).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })} muted />
      {(s.openedBy || s.closedBy) && <Line l="Opened / closed by" r={`${s.openedBy?.name ?? '—'} / ${s.closedBy?.name ?? '—'}`} muted />}
      <Line l="Expected cash" r={peso(s.expected ?? 0)} />
      <Line l="Counted" r={peso(s.counted ?? 0)} />
      <Line l={v === 0 ? 'Matched' : v > 0 ? 'Over' : 'Short'} r={v === 0 ? '✓' : peso(Math.abs(v))} bold />
      {s.note && <p className="muted small" style={{ margin: 0 }}>{s.note}</p>}
    </section>
  );
}

/** End-of-night count: type what is actually left for each tracked item. */
function StockCount() {
  const toast = useToast();
  const all = useItems().filter((i) => i.trackStock && i.active);
  const stock = useStock();
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const cats = ['All', ...new Set(all.map((i) => i.category))];
  const items = all.filter((i) => (cat === 'All' || i.category === cat) && i.name.toLowerCase().includes(q.toLowerCase()));
  const filled = Object.entries(counts).filter(([, v]) => v !== '');
  const save = async () => {
    const payload: Record<number, number> = {};
    for (const [k, v] of filled) payload[Number(k)] = Number(v);
    try {
      const res = await countAll(payload);
      const off = res.filter((r) => r.diff !== 0);
      toast({ text: off.length ? `Counts saved. ${off.length} item(s) differed from the system.` : 'Counts saved. Everything matched.' });
      setCounts({});
    } catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  return (
    <section className="glass grow" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ fontSize: 22 }}>End-of-night stock count</h2>
        <span className="muted small">Also use this for the first starting count</span>
      </div>
      <div className="row">
        <input className="fld grow" placeholder="Search items" aria-label="Search items to count" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="fld" style={{ width: 200 }} aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)}>
          {cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div className="scroll" style={{ flex: 1 }}>
        <table>
          <thead><tr><th>Item</th><th className="num">System says</th><th className="num">Counted</th><th className="num">Difference</th></tr></thead>
          <tbody>
            {items.map((i) => {
              const sys = stock.get(i.id!) ?? 0;
              const v = counts[i.id!] ?? '';
              const d = v === '' ? null : Number(v) - sys;
              return (
                <tr key={i.id}>
                  <td><strong>{i.name}</strong><div className="muted small">{i.unit}{i.warm ? ' · warm meal' : ''}</div></td>
                  <td className="num">{sys}</td>
                  <td className="num"><input className="fld" aria-label={`Counted ${i.name}`} inputMode="numeric" style={{ width: 90, height: 40, textAlign: 'right' }} value={v} onChange={(e) => setCounts({ ...counts, [i.id!]: e.target.value.replace(/\D/g, '') })} /></td>
                  <td className="num" style={{ fontWeight: 600, color: d === null || d === 0 ? undefined : 'var(--warn)' }}>{d === null ? '' : d === 0 ? '✓' : d > 0 ? `+${d}` : d}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button className="btn primary" disabled={!filled.length} onClick={save}>Save {filled.length || ''} count{filled.length === 1 ? '' : 's'}</button>
    </section>
  );
}

