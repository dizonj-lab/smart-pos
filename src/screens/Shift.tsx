import { useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { checkPin, lockedFor, ROLE_NAMES } from '../auth';
import { closeShift, countAll, currentShift, db, logNoSale, openShift, summarizeShift, type ShiftSummary, type User } from '../db';
import { peso } from '../money';
import { toCentavos, useItems, useSettings, useStock, useToast, useUser } from '../ui';
import { PinPad } from './Lock';
import { terminal } from '../terminal';
import { kickBytes, sendToRawBT } from '../escpos';
import { LeftoverLog } from './Deliveries';
import { DEFAULT_SHIFTS, describeShift, suggestShift } from '../shifts';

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
  const settings = useSettings();
  const templates = settings.shifts ?? DEFAULT_SHIFTS;
  const [pickId, setPickId] = useState<string | null>(null);
  const picked = templates.find((t) => t.id === pickId) ?? suggestShift(templates, new Date());

  if (shift === undefined && summary === undefined) return null;

  if (!shift) {
    return (
      <>
        <Head sub="No shift is open" />
        <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
          <section className="glass" style={{ width: 420, padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2 style={{ fontSize: 22 }}>Open a shift</h2>
            <p className="muted" style={{ margin: 0 }}>Count the starting cash (float) in the drawer. The register can take orders once the shift is open.</p>
            <div className="f">Which shift
              <div className="row" role="group" aria-label="Which shift" style={{ flexWrap: 'wrap' }}>
                {templates.map((t) => <button key={t.id} className={'pill' + (picked?.id === t.id ? ' on' : '')} aria-pressed={picked?.id === t.id} onClick={() => setPickId(t.id)}>{t.name}</button>)}
              </div>
              {picked && <span className="muted small">{describeShift(picked)}</span>}
            </div>
            <label className="f">Starting cash in the drawer (₱)<input className="fld" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} /></label>
            <button className="btn primary big" onClick={async () => {
              const f = toCentavos(float || '0');
              if (isNaN(f)) return toast({ text: 'Enter the float like 1000 or 1000.50', bad: true });
              try { await openShift(f, picked); toast({ text: `${picked?.name ?? 'Shift'} open with ${peso(f)} in the drawer` }); } catch (e) { toast({ text: (e as Error).message, bad: true }); }
            }}>Open shift</button>
          </section>
          {lastClosed && <LastShift s={lastClosed} />}
          <LeftoverLog />
        </div>
      </>
    );
  }

  return (
    <>
      <Head sub={`${shift.shiftName ? shift.shiftName + ' · ' : ''}Shift open since ${new Date(shift.openedAt).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })} · float ${peso(shift.float)}`}><NoSaleButton count={shift.noSales?.length ?? 0} /></Head>
      <div className="row" style={{ alignItems: 'stretch', gap: 14, flex: 1, minHeight: 0 }}>
        {summary && <CloseDrawer summary={summary} />}
        <CountPanel />
      </div>
    </>
  );
}

// Philippine bills and coins, in centavos.
const BILLS = [100000, 50000, 20000, 10000, 5000, 2000];
const COINS = [2000, 1000, 500, 100];

/** Count the drawer by bills and coins, so nobody has to add up in their head. */
function MoneyCounter({ onDone, label }: { onDone: (total: number) => void; label: string }) {
  const [n, setN] = useState<Record<string, number>>({});
  const [loose, setLoose] = useState('');
  const looseC = loose.trim() ? toCentavos(loose) : 0;
  const total = Object.entries(n).reduce((a, [k, v]) => a + Number(k.slice(1)) * v, 0) + (isNaN(looseC) ? 0 : looseC);
  const row = (kind: 'b' | 'c', v: number) => {
    const k = kind + v; const q = n[k] ?? 0;
    const set = (x: number) => setN({ ...n, [k]: Math.max(0, x) });
    return (
      <div key={k} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
        <span style={{ width: 70, fontWeight: 600 }}>₱{(v / 100).toLocaleString('en-PH')}</span>
        <button className="btn" style={{ width: 44, height: 44, padding: 0, fontSize: 22 }} aria-label={`One less ₱${v / 100}`} onClick={() => set(q - 1)}>−</button>
        <input className="fld" style={{ width: 64, height: 44, textAlign: 'center', fontSize: 18 }} inputMode="numeric" aria-label={`How many ₱${v / 100} ${kind === 'b' ? 'bills' : 'coins'}`} value={q || ''} placeholder="0" onChange={(e) => set(Number(e.target.value.replace(/\D/g, '') || 0))} />
        <button className="btn" style={{ width: 44, height: 44, padding: 0, fontSize: 22 }} aria-label={`One more ₱${v / 100}`} onClick={() => set(q + 1)}>+</button>
        <span className="num muted" style={{ width: 90, textAlign: 'right' }}>{q ? peso(q * v) : ''}</span>
      </div>
    );
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minHeight: 0 }}>
      <div className="scroll" style={{ display: 'flex', flexDirection: 'column', gap: 6, minHeight: 0 }}>
        <div className="muted small">Bills</div>
        {BILLS.map((v) => row('b', v))}
        <div className="muted small" style={{ marginTop: 4 }}>Coins</div>
        {COINS.map((v) => row('c', v))}
        <label className="row" style={{ justifyContent: 'space-between' }}><span>Other coins (₱)</span><input className="fld" style={{ width: 120, height: 44, textAlign: 'right' }} inputMode="decimal" placeholder="0.00" value={loose} onChange={(e) => setLoose(e.target.value)} /></label>
      </div>
      <div className="row" style={{ justifyContent: 'space-between', fontSize: 22, padding: '8px 4px', borderTop: '1px solid var(--line)' }}><span>Total counted</span><strong>{peso(total)}</strong></div>
      <button className="btn primary big" disabled={isNaN(looseC)} onClick={() => onDone(total)}>{label}</button>
    </div>
  );
}

type Step = { k: 'count1' } | { k: 'pick' } | { k: 'pin'; who: User } | { k: 'count2'; who: User } | { k: 'recount' } | { k: 'reveal' };

/**
 * Closing the drawer, blind by default: the cashier counts without seeing what the drawer should hold,
 * then a second person counts without seeing the first count. Only then does the app show the expected cash.
 * If the two counts differ, they count again together. Settings > Closing the drawer turns either part off.
 */
function CloseDrawer({ summary }: { summary: ShiftSummary }) {
  const toast = useToast();
  const me = useUser();
  const s = useSettings();
  const blind = s.blindCount ?? true;
  const second = s.secondCount ?? true;
  const others = useLiveQuery(() => db.users.filter((u) => u.active && u.id !== me?.id).sortBy('name'), [me?.id]) ?? [];
  const [step, setStep] = useState<Step>({ k: 'count1' });
  const [c1, setC1] = useState<number | null>(null);
  const [c2, setC2] = useState<{ v: number; by: string } | null>(null);
  const [agreed, setAgreed] = useState<number | null>(null);
  const [pin, setPin] = useState('');
  const [note, setNote] = useState('');
  const restart = () => { setStep({ k: 'count1' }); setC1(null); setC2(null); setAgreed(null); setNote(''); setPin(''); };

  const final = agreed ?? c1;
  const variance = final === null ? null : final - summary.expected;
  const close = async () => {
    if (final === null) return;
    try {
      const r = await closeShift(final, note.trim(), { count1: c1!, count1By: me?.name, count2: c2?.v, count2By: c2?.by, recounted: agreed !== null, blind });
      toast({ text: `Shift closed. ${r.variance === 0 ? 'Drawer matched.' : `${r.variance > 0 ? 'Over' : 'Short'} by ${peso(Math.abs(r.variance))}.`}` });
      restart();
    } catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  const steps = second ? 3 : 2;
  const title = (n: number, t: string) => <><div className="muted small">Step {n} of {steps}</div><h2 style={{ fontSize: 22 }}>{t}</h2></>;
  const box: React.CSSProperties = { width: 420, padding: 18, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 };

  if (step.k === 'count1') return (
    <section className="glass" style={box}>
      {title(1, `${me?.name ?? 'You'}: count the drawer`)}
      <p className="muted" style={{ margin: 0 }}>Count every bill and coin in the drawer, including the starting cash. {blind ? 'The app shows what it should be only after the count.' : ''}</p>
      {!blind && <div className="row" style={{ justifyContent: 'space-between', fontWeight: 700 }}><span>Cash that should be in the drawer</span><span>{peso(summary.expected)}</span></div>}
      <MoneyCounter label={second ? 'Done. Next: second person' : 'Done counting'} onDone={(v) => { setC1(v); setStep(second ? { k: 'pick' } : { k: 'reveal' }); }} />
    </section>
  );
  if (step.k === 'pick') return (
    <section className="glass" style={box}>
      {title(2, 'Hand the tablet to a second person')}
      <p className="muted" style={{ margin: 0 }}>Someone else counts the same drawer without seeing your count. Tap their name.</p>
      {!others.length && <p className="small" style={{ margin: 0, color: 'var(--warn)' }}>There is nobody else in Staff and PINs. A supervisor can add people in Settings, or turn off the second count there.</p>}
      <div className="scroll" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
        {others.map((u) => <button key={u.id} className="card" style={{ minHeight: 64 }} onClick={() => { setPin(''); setStep({ k: 'pin', who: u }); }}><strong>{u.name}</strong><span className="muted small">{ROLE_NAMES[u.role]}</span></button>)}
      </div>
      <button className="btn ghost" onClick={restart}>Start over</button>
    </section>
  );
  if (step.k === 'pin') {
    const who = step.who;
    const enter = async (v = pin) => {
      if (await checkPin(who, v)) { setPin(''); setStep({ k: 'count2', who }); return; }
      const wait = lockedFor(who.uid!);
      toast({ text: wait ? `Too many wrong PINs. Wait ${wait} seconds.` : 'Wrong PIN. Try again.', bad: true }); setPin('');
    };
    return (
      <section className="glass" style={{ ...box, alignItems: 'center' }}>
        {title(2, `${who.name}, enter your PIN`)}
        <PinPad value={pin} onChange={setPin} onEnter={enter} />
        <button className="btn ghost" onClick={() => setStep({ k: 'pick' })}>Back</button>
      </section>
    );
  }
  if (step.k === 'count2') return (
    <section className="glass" style={box}>
      {title(2, `${step.who.name}: count the drawer again`)}
      <p className="muted" style={{ margin: 0 }}>Count it yourself from the start. You won't see the first count.</p>
      <MoneyCounter label="Done counting" onDone={(v) => { setC2({ v, by: step.who.name }); setStep(v === c1 ? { k: 'reveal' } : { k: 'recount' }); }} />
    </section>
  );
  if (step.k === 'recount') return (
    <section className="glass" style={box}>
      {title(2, 'The two counts are different')}
      <div className="row" style={{ justifyContent: 'space-around', fontSize: 18 }}>
        <span>{me?.name}: <strong>{peso(c1!)}</strong></span><span>{c2?.by}: <strong>{peso(c2!.v)}</strong></span>
      </div>
      <p className="muted" style={{ margin: 0 }}>Please count together one more time, slowly. Both counts are saved for the supervisor.</p>
      <MoneyCounter label="This is our count" onDone={(v) => { setAgreed(v); setStep({ k: 'reveal' }); }} />
    </section>
  );
  return (
    <section className="glass" style={box}>
      {title(steps, 'Result')}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14 }}>
        <Line l="Sales this shift" r={`${summary.sales}${summary.voids ? ` (${summary.voids} voided)` : ''}`} />
        <Line l="Gross" r={peso(summary.gross)} />
        <Line l="GCash QR and tap" r={peso(summary.byMethod.gcash_qr + summary.byMethod.gcash_tap)} muted />
        <Line l="Meal stubs (bill iQOR)" r={peso(summary.byMethod.stub)} muted />
        <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
        <Line l="Starting cash" r={peso(summary.shift.float)} muted />
        <Line l="Cash sales" r={peso(summary.cashIn)} muted />
        <Line l="Cash that should be in the drawer" r={peso(summary.expected)} bold />
        <Line l={`Counted by ${me?.name ?? 'you'}`} r={peso(c1!)} muted />
        {c2 && <Line l={`Counted by ${c2.by}`} r={peso(c2.v)} muted />}
        {agreed !== null && <Line l="Counted again together" r={peso(agreed)} muted />}
      </div>
      {variance !== null && (
        <div className="row" style={{ justifyContent: 'space-between', padding: 12, borderRadius: 14, fontSize: 20, background: variance === 0 ? 'rgba(21,128,61,.26)' : 'rgba(245,158,11,.22)' }}>
          <span>{variance === 0 ? 'Drawer matches' : variance > 0 ? 'Over' : 'Short'}</span>
          <strong>{variance === 0 ? '✓' : peso(Math.abs(variance))}</strong>
        </div>
      )}
      <label className="f">Note (needed if over or short)<input className="fld" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="row" style={{ marginTop: 'auto' }}>
        <button className="btn ghost" onClick={restart}>Count again</button>
        <button className="btn primary big grow" disabled={variance === null || (variance !== 0 && !note.trim())} onClick={close}>Close shift</button>
      </div>
    </section>
  );
}

function Head({ sub, children }: { sub: string; children?: ReactNode }) {
  return <div className="head"><div className="grow"><div className="muted small">{sub}</div><h1 style={{ fontSize: 28 }}>Shift and cash drawer</h1></div>{children}</div>;
}

function Line({ l, r, muted, bold }: { l: string; r: string; muted?: boolean; bold?: boolean }) {
  return <div className={'row' + (muted ? ' muted' : '')} style={{ justifyContent: 'space-between', fontWeight: bold ? 700 : undefined, fontSize: bold ? 16 : undefined }}><span>{l}</span><span>{r}</span></div>;
}

function LastShift({ s }: { s: { closedAt?: number; counted?: number; expected?: number; note?: string } }) {
  const v = (s.counted ?? 0) - (s.expected ?? 0);
  return (
    <section className="glass" style={{ width: 360, padding: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <h2 style={{ fontSize: 20 }}>Last shift</h2>
      <Line l="Closed" r={new Date(s.closedAt!).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })} muted />
      <Line l="Expected cash" r={peso(s.expected ?? 0)} />
      <Line l="Counted" r={peso(s.counted ?? 0)} />
      <Line l={v === 0 ? 'Matched' : v > 0 ? 'Over' : 'Short'} r={v === 0 ? '✓' : peso(Math.abs(v))} bold />
      {s.note && <p className="muted small" style={{ margin: 0 }}>{s.note}</p>}
    </section>
  );
}

/** End-of-night count: type what is actually left for each tracked item. */
/** The leftover log (end of Day shift) and the plain stock count share one panel. */
function CountPanel() {
  const [v, setV] = useState<'leftovers' | 'count'>(() => (new Date().getHours() >= 9 && new Date().getHours() < 15 ? 'leftovers' : 'count'));
  return (
    <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }}>
      <div className="row" role="tablist" aria-label="Count">
        {([['leftovers', 'Leftovers at end of day'], ['count', 'Stock count']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={v === k} className={'pill' + (v === k ? ' on' : '')} onClick={() => setV(k)}>{l}</button>
        ))}
      </div>
      {v === 'leftovers' ? <LeftoverLog /> : <StockCount />}
    </div>
  );
}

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


const NO_SALE_REASONS = ['Change for a big bill', 'Fix a wrong payment', 'Add or remove cash for a supervisor', 'Check the drawer'];

/** Opening the drawer without a sale is allowed, but every time is logged with a reason and shows on the night's checks. */
function NoSaleButton({ count }: { count: number }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const save = async () => {
    try {
      await logNoSale(reason);
      const t = terminal();
      // With the Bluetooth printer the drawer opens by itself, only after the opening is logged.
      if (t.printer === 'rawbt' && t.drawer !== false) { sendToRawBT(kickBytes()); toast({ text: 'Logged. The drawer is opening.' }); }
      else toast({ text: 'Logged. You can open the drawer now.' });
      setOpen(false); setReason('');
    }
    catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}>Open drawer, no sale{count ? ` (${count})` : ''}</button>
      {open && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Open drawer without a sale">
          <div className="glass" style={{ width: 460, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h2 style={{ fontSize: 22 }}>Open the drawer without a sale?</h2>
            <p className="muted" style={{ margin: 0 }}>This is saved with your name and the time, and the supervisor sees it in tonight's checks.</p>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {NO_SALE_REASONS.map((r) => <button key={r} className={'pill' + (reason === r ? ' on' : '')} aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}
            </div>
            <label className="f">Reason<input className="fld" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Pick one above or type it" /></label>
            <div className="row">
              <button className="btn grow" onClick={() => { setOpen(false); setReason(''); }}>Cancel</button>
              <button className="btn primary grow" disabled={!reason.trim()} onClick={save}>Log and open</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
