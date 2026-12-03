import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getMenu, sentPortions, today, type Item } from '../db';
import { ACTIONS, decideLine, isDelivery, leftoverDay, leftoversOf, openDispatches, pendingCount, recordDelivery, recordLeftovers, sendDispatch, STATES, weightCheck, type LeftoverAction, type LeftoverState } from '../batches';
import { StaffSelect } from './Chefs';
import type { Dispatch } from '../db';
import { squarePhoto } from '../photo';
import { useItems, useSettings, useStock, useToast, useUser } from '../ui';

const time = (ms: number) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
/** "21:30" for a time input, from epoch ms. */
const hhmm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/** A time typed for tonight: if it is later than now, it was yesterday evening (e.g. 23:30 typed at 0:15). */
function atTime(v: string, now = Date.now()) {
  const [h, m] = v.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return undefined;
  const d = new Date(now); d.setHours(h, m, 0, 0);
  if (d.getTime() > now + 5 * 60_000) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/** Tonight's dishes first, then the rest of the tracked catalog. */
function useDishes() {
  const items = useItems().filter((i) => i.active && i.trackStock);
  const [day, setDay] = useState('');
  useEffect(() => { today().then(setDay); }, []);
  const menu = useLiveQuery(() => (day ? getMenu(day) : undefined), [day]);
  const on = new Set(menu?.itemIds ?? []);
  return [...items.filter((i) => on.has(i.id!)), ...items.filter((i) => !on.has(i.id!))].map((i) => ({ ...i, tonight: on.has(i.id!) }));
}

/** The cashier records a delivery when it arrives: dish, portions, weight, when it was cooked, who brought it. */
export function DeliveryForm({ onDone }: { onDone?: () => void }) {
  const toast = useToast();
  const dishes = useDishes();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<Item | null>(null);
  const [portions, setPortions] = useState('');
  const [kg, setKg] = useState('');
  const [cooked, setCooked] = useState(hhmm(Date.now()));
  const [from, setFrom] = useState('');
  const [temp, setTemp] = useState('');
  const list = dishes.filter((d) => d.name.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 40 : 18);
  const n = Number(portions);
  const grams = kg.trim() ? Math.round(Number(kg) * 1000) : undefined;
  const warn = pick && n > 0 ? weightCheck(n, grams, pick.servingSize) : null;
  const ok = pick && Number.isInteger(n) && n > 0 && (!kg.trim() || (grams! > 0 && Number.isFinite(grams)));
  const save = async () => {
    if (!pick || !ok) return;
    try {
      const w = await recordDelivery(pick, { portions: n, grams, cookedAt: atTime(cooked), from, tempC: temp.trim() ? Number(temp) : undefined });
      toast({ text: `${pick.name}: ${n} portions added${w ? '. ' + w.note : ''}`, bad: !!w });
      setPick(null); setPortions(''); setKg(''); setTemp(''); setQ(''); setCooked(hhmm(Date.now()));
      onDone?.();
    } catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }}>
      {!pick ? (
        <>
          <input className="fld" aria-label="Search dishes" placeholder="Which dish came in?" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="scroll" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 8, maxHeight: 360 }}>
            {list.map((d) => (
              <button key={d.id} className="card" style={{ minHeight: 64 }} onClick={() => setPick(d)}>
                <strong>{d.name}</strong><span className="muted small">{d.tonight ? 'On tonight\'s menu' : d.category}{d.servingSize ? ` · ${d.servingSize} ${d.servingUnit ?? 'g'}` : ''}</span>
              </button>
            ))}
            {!list.length && <span className="muted">No dish with that name. Add it in Inventory first.</span>}
          </div>
        </>
      ) : (
        <>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div><strong style={{ fontSize: 20 }}>{pick.name}</strong><div className="muted small">{pick.servingSize ? `Standard portion ${pick.servingSize} ${pick.servingUnit ?? 'g'}` : 'No standard portion weight set (Inventory › Serving size)'}</div></div>
            <button className="btn ghost" onClick={() => setPick(null)}>Change dish</button>
          </div>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <label className="f" style={{ width: 150 }}>Portions<input className="fld" inputMode="numeric" autoFocus value={portions} onChange={(e) => setPortions(e.target.value.replace(/\D/g, ''))} style={{ fontSize: 22 }} /></label>
            <label className="f" style={{ width: 150 }}>Total weight (kg)<input className="fld" inputMode="decimal" placeholder="e.g. 4.2" value={kg} onChange={(e) => setKg(e.target.value.replace(/[^\d.]/g, ''))} style={{ fontSize: 22 }} /></label>
            <label className="f" style={{ width: 150 }}>Cooked at<input className="fld" type="time" value={cooked} onChange={(e) => setCooked(e.target.value)} /></label>
            <StaffSelect value={from} onChange={setFrom} />
            <label className="f" style={{ width: 130 }}>Temp °C (optional)<input className="fld" inputMode="decimal" value={temp} onChange={(e) => setTemp(e.target.value.replace(/[^\d.]/g, ''))} /></label>
          </div>
          {warn && <div className="small" style={{ padding: '8px 10px', borderRadius: 10, background: 'rgba(245,158,11,.22)', color: 'var(--warn)' }}>{warn.note} Check with the kitchen. You can still save it.</div>}
          {temp.trim() && Number(temp) < 64 && <div className="small" style={{ padding: '8px 10px', borderRadius: 10, background: 'rgba(245,158,11,.22)', color: 'var(--warn)' }}>Below 64 °C: reheat before selling.</div>}
          <button className="btn primary big" disabled={!ok} onClick={save}>Add {n > 0 ? n : ''} portion{n === 1 ? '' : 's'} of {pick.name}</button>
        </>
      )}
    </div>
  );
}

/** Tonight's deliveries, newest first. */
export function DeliveryList() {
  const items = useItems();
  const name = (id: number) => items.find((i) => i.id === id)?.name ?? 'Item ' + id;
  const list = useLiveQuery(async () => { const d = await today(); return (await db.moves.where('day').equals(d).toArray()).filter(isDelivery).sort((a, b) => b.at - a.at); }, []) ?? [];
  if (!list.length) return <p className="muted" style={{ margin: 0 }}>No deliveries recorded tonight yet.</p>;
  return (
    <table>
      <thead><tr><th>Arrived</th><th>Dish</th><th className="num">Portions</th><th className="num">Weight</th><th>Cooked</th><th>Brought by</th><th>Received by</th></tr></thead>
      <tbody>{list.map((m) => (
        <tr key={m.id}>
          <td>{time(m.at)}</td>
          <td><strong>{name(m.itemId)}</strong>{/look/.test(m.note ?? '') && <div className="small" style={{ color: 'var(--warn)' }}>{m.note!.split(' · ')[1]}</div>}</td>
          <td className="num">{m.qty}</td>
          <td className="num">{m.batch?.grams ? `${(m.batch.grams / 1000).toFixed(1)} kg` : '—'}</td>
          <td>{m.batch?.cookedAt ? time(m.batch.cookedAt) : '—'}{m.batch?.tempC !== undefined ? ` · ${m.batch.tempC} °C` : ''}</td>
          <td>{m.batch?.from ?? '—'}</td>
          <td>{m.by ?? '—'}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}

/** The register's Dispatch delivery button: a red badge with the number of dishes the kitchen has sent. */
export function DeliveryButton() {
  const [open, setOpen] = useState(false);
  const list = useLiveQuery(() => openDispatches(), []) ?? [];
  const n = pendingCount(list);
  return (
    <>
      <button className={'btn keep-badge' + (n ? ' primary' : '')} style={{ height: 48, position: 'relative' }} onClick={() => setOpen(true)} aria-label={n ? `Dispatch delivery: ${n} dishes coming` : 'Dispatch delivery'}>
        {n ? 'Delivery coming' : 'Dispatch delivery'}
        {n > 0 && <span aria-hidden="true" style={{ position: 'absolute', top: -8, right: -8, minWidth: 26, height: 26, padding: '0 7px', borderRadius: 999, background: '#E5383B', color: '#fff', fontWeight: 800, fontSize: 14, display: 'grid', placeItems: 'center', boxShadow: '0 0 0 2px rgba(255,255,255,.85)' }}>{n}</span>}
      </button>
      {open && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Dispatch delivery">
          <div className="glass" style={{ width: 'min(860px, 96vw)', maxHeight: '90vh', padding: 18, display: 'flex', flexDirection: 'column', gap: 12, background: 'rgba(22,20,32,.94)' }}>
            <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ fontSize: 22 }}>{n ? `${n} dish${n === 1 ? '' : 'es'} coming from the kitchen` : 'Dispatch delivery'}</h2><button className="btn" onClick={() => setOpen(false)}>Close</button></div>
            <ReceiveList list={list} />
          </div>
        </div>
      )}
    </>
  );
}

/** Each dish the kitchen sent, with Accept (optional comment) and Turn away (reason). */
function ReceiveList({ list }: { list: Dispatch[] }) {
  const toast = useToast();
  const items = useItems();
  const [act, setAct] = useState<{ key: string; accept: boolean } | null>(null);
  const [text, setText] = useState('');
  const [manual, setManual] = useState(false);
  const decide = async (d: Dispatch, i: number, accept: boolean, t: string) => {
    try {
      const w = await decideLine(d.id!, i, accept, t);
      const l = d.lines[i];
      toast(accept ? { text: `${l.name}: ${l.portions} portions added to stock${w ? '. ' + w.note : ''}`, bad: !!w } : { text: `${l.name} turned away` });
      setAct(null); setText('');
    } catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  if (manual) return <><button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setManual(false)}>‹ Back to deliveries</button><DeliveryForm onDone={() => setManual(false)} /></>;
  return (
    <div className="scroll" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {!list.length && <p className="muted" style={{ margin: 0, fontSize: 17 }}>Nothing on the way. When the kitchen presses Send, the dishes show here and the button turns red.</p>}
      {list.map((d) => (
        <section key={d.id} style={{ padding: 12, borderRadius: 16, background: 'var(--tile)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="muted small">Sent {time(d.at)} · brought by <strong>{d.from}</strong>{d.cookedAt ? ` · cooked ${time(d.cookedAt)}` : ''}{d.tempC !== undefined ? ` · ${d.tempC} °C` : ''}</div>
          {d.lines.map((l, i) => {
            const key = `${d.id}:${i}`;
            const item = items.find((x) => x.uid === l.itemUid);
            const warn = weightCheck(l.portions, l.grams, item?.servingSize);
            const busy = act?.key === key;
            return (
              <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 0', borderTop: i ? '1px solid var(--line)' : 0 }}>
                <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                  <div className="grow" style={{ minWidth: 180 }}>
                    <strong style={{ fontSize: 18 }}>{l.name}</strong>
                    <div className="muted small">{l.portions} portions{l.grams ? ` · ${(l.grams / 1000).toFixed(1)} kg` : ''}</div>
                    {warn && l.state === 'pending' && <div className="small" style={{ color: 'var(--warn)' }}>{warn.note}</div>}
                  </div>
                  {l.state === 'pending' && !busy && <>
                    <button className="btn" style={{ height: 46 }} onClick={() => { setAct({ key, accept: false }); setText(''); }}>Turn away</button>
                    <button className="btn primary" style={{ height: 46, minWidth: 120 }} onClick={() => { setAct({ key, accept: true }); setText(''); }}>Accept</button>
                  </>}
                  {l.state === 'accepted' && <span className="chip ok">Accepted{l.decidedBy ? ` by ${l.decidedBy}` : ''}</span>}
                  {l.state === 'denied' && <span className="chip bad">Turned away: {l.reason}</span>}
                </div>
                {busy && (
                  <div className="row" style={{ gap: 8 }}>
                    <input className="fld grow" autoFocus aria-label={act!.accept ? 'Comment (optional)' : 'Why is it turned away?'} placeholder={act!.accept ? 'Comment (optional), e.g. tray slightly short' : 'Why? e.g. not hot enough, wrong dish, spilled'} value={text} onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && (act!.accept || text.trim())) decide(d, i, act!.accept, text); }} />
                    <button className="btn" onClick={() => setAct(null)}>Cancel</button>
                    <button className={'btn' + (act!.accept ? ' primary' : '')} disabled={!act!.accept && !text.trim()} style={act!.accept ? undefined : { background: 'rgba(220,60,60,.35)' }} onClick={() => decide(d, i, act!.accept, text)}>{act!.accept ? `Add ${l.portions} to stock` : 'Turn away'}</button>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}
      <button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setManual(true)}>Record a delivery that came without a notice…</button>
    </div>
  );
}

/** The kitchen sends a delivery to the counter: dishes with portions and weight, and who brings it. */
export function KitchenSend() {
  const toast = useToast();
  const me = useUser();
  const dishes = useDishes();
  const [q, setQ] = useState('');
  const [others, setOthers] = useState(false);
  const [day, setDay] = useState('');
  useEffect(() => { today().then(setDay); }, []);
  const menu = useLiveQuery(() => (day ? getMenu(day) : undefined), [day]);
  const sent = useLiveQuery(() => (day ? sentPortions(day) : undefined), [day]) ?? new Map<string, number>();
  const [rows, setRows] = useState<Record<number, { portions: string; kg: string }>>({});
  // Portions still to send of a menu dish: what was planned less what went already.
  const due = (d: Item) => { const p = menu?.portions?.[d.id!]; return p ? Math.max(0, p - (sent.get(d.uid!) ?? 0)) : undefined; };
  const pick = (d: Item) => setRows({ ...rows, [d.id!]: { portions: due(d) ? String(due(d)) : '', kg: '' } });
  const [from, setFrom] = useState(me?.role === 'kitchen' ? me.name : '');
  const [cooked, setCooked] = useState(hhmm(Date.now()));
  const [temp, setTemp] = useState('');
  const picked = dishes.filter((d) => rows[d.id!]);
  // The menu's cooked dishes come first; packaged goods and anything off the menu are optional, under "Add an item".
  const fromMenu = (d: Item & { tonight: boolean }) => d.tonight && (d.warm || !!menu?.portions?.[d.id!]);
  const onMenu = dishes.filter((d) => fromMenu(d) && !rows[d.id!]);
  const list = dishes.filter((d) => !fromMenu(d) && !rows[d.id!] && d.name.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 30 : 12);
  const ready = picked.length > 0 && picked.every((d) => Number(rows[d.id!].portions) > 0) && !!from;
  const send = async () => {
    try {
      const rec = await sendDispatch({ from, cookedAt: atTime(cooked), tempC: temp.trim() ? Number(temp) : undefined,
        lines: picked.map((d) => ({ item: d, portions: Number(rows[d.id!].portions), grams: rows[d.id!].kg.trim() ? Math.round(Number(rows[d.id!].kg) * 1000) : undefined })) });
      toast({ text: `Sent: ${rec.lines.length} dish${rec.lines.length === 1 ? '' : 'es'}. The counter sees it now.` });
      setRows({}); setQ(''); setOthers(false); setTemp(''); setCooked(hhmm(Date.now()));
    } catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {picked.map((d) => (
        <div key={d.id} className="row" style={{ gap: 10, flexWrap: 'wrap', padding: 8, borderRadius: 12, background: 'var(--tile)' }}>
          <strong className="grow" style={{ minWidth: 160 }}>{d.name}</strong>
          <label className="f" style={{ width: 110 }}>Portions<input className="fld" inputMode="numeric" value={rows[d.id!].portions} onChange={(e) => setRows({ ...rows, [d.id!]: { ...rows[d.id!], portions: e.target.value.replace(/\D/g, '') } })} /></label>
          <label className="f" style={{ width: 110 }}>Weight kg<input className="fld" inputMode="decimal" value={rows[d.id!].kg} onChange={(e) => setRows({ ...rows, [d.id!]: { ...rows[d.id!], kg: e.target.value.replace(/[^\d.]/g, '') } })} /></label>
          <button className="btn ghost" aria-label={`Remove ${d.name}`} onClick={() => { const r = { ...rows }; delete r[d.id!]; setRows(r); }}>✕</button>
        </div>
      ))}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <strong className="grow" style={{ fontSize: 15 }}>On today's menu{onMenu.length ? ' · tap the dishes you are sending' : ''}</strong>
        {onMenu.some((d) => due(d)) && <button className="btn" style={{ height: 40 }} onClick={() => setRows({ ...rows, ...Object.fromEntries(onMenu.filter((d) => due(d)).map((d) => [d.id!, { portions: String(due(d)), kg: '' }])) })}>Add all still to send ({onMenu.filter((d) => due(d)).length})</button>}
      </div>
      {!dishes.some(fromMenu) && <p className="muted small" style={{ margin: 0 }}>Nothing on today's menu yet. Set it in Kitchen › Menu.</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 8 }}>
        {onMenu.map((d) => { const p = menu?.portions?.[d.id!]; const n = sent.get(d.uid!) ?? 0; return (
          <button key={d.id} className="card" style={{ minHeight: 64 }} onClick={() => pick(d)}><strong>{d.name}</strong>
            <span className="muted small">{p ? (n >= p ? `All ${p} sent` : `${p - n} of ${p} to send`) : n ? `${n} sent so far` : 'On the menu'}</span></button>
        ); })}
      </div>
      {!others ? (
        <button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setOthers(true)}>+ Add another item (optional)</button>
      ) : (<>
        <div className="row"><strong className="grow" style={{ fontSize: 15 }}>Other items (optional)</strong><button className="btn ghost" style={{ height: 36 }} onClick={() => { setOthers(false); setQ(''); }}>Hide</button></div>
        <input className="fld" aria-label="Search other items" placeholder="Search other items" value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 8 }}>
          {list.map((d) => <button key={d.id} className="card" style={{ minHeight: 56 }} onClick={() => pick(d)}><strong>{d.name}</strong><span className="muted small">{d.tonight ? 'On the menu · ' : ''}{d.category}</span></button>)}
        </div>
      </>)}
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <StaffSelect value={from} onChange={setFrom} />
        <label className="f" style={{ width: 140 }}>Cooked at<input className="fld" type="time" value={cooked} onChange={(e) => setCooked(e.target.value)} /></label>
        <label className="f" style={{ width: 120 }}>Temp °C<input className="fld" inputMode="decimal" value={temp} onChange={(e) => setTemp(e.target.value.replace(/[^\d.]/g, ''))} /></label>
        <button className="btn primary big grow" disabled={!ready} onClick={send}>Send {picked.length || ''} dish{picked.length === 1 ? '' : 'es'} to the counter</button>
      </div>
    </div>
  );
}

/** What the kitchen sent tonight and what the counter did with it. */
export function SentList() {
  const list = useLiveQuery(async () => { const d = await today(); return (await db.dispatches.where('day').equals(d).toArray()).sort((a, b) => b.at - a.at); }, []) ?? [];
  if (!list.length) return <p className="muted" style={{ margin: 0 }}>Nothing sent tonight yet.</p>;
  return (
    <table>
      <thead><tr><th>Sent</th><th>Dish</th><th className="num">Portions</th><th>Brought by</th><th>At the counter</th></tr></thead>
      <tbody>{list.flatMap((d) => d.lines.map((l, i) => (
        <tr key={`${d.id}:${i}`}>
          <td>{i === 0 ? time(d.at) : ''}</td><td><strong>{l.name}</strong></td><td className="num">{l.portions}</td><td>{i === 0 ? d.from : ''}</td>
          <td>{l.state === 'pending' ? <span className="chip warn">Waiting</span> : l.state === 'accepted' ? <span className="chip ok">Accepted{l.comment ? ` · ${l.comment}` : ''}</span> : <span className="chip bad">Turned away: {l.reason}</span>}</td>
        </tr>
      )))}</tbody>
    </table>
  );
}

type Row = { counted: string; kg: string; state: LeftoverState; action: LeftoverAction; reason: string; photo?: string };
const blank = (): Row => ({ counted: '', kg: '', state: 'fresh', action: 'carry', reason: '' });

/** End of Day shift (12 PM): what's left of each dish, its condition, and what happens to it. */
export function LeftoverLog() {
  const toast = useToast();
  const items = useItems();
  const stock = useStock();
  // Blind, like the cash count: the cashier counts without seeing what should be there.
  const blind = useSettings().blindCount ?? true;
  const [day, setDay] = useState('');
  useEffect(() => { leftoverDay().then(setDay); }, []);
  const menu = useLiveQuery(() => (day ? getMenu(day) : undefined), [day]);
  const saved = useLiveQuery(async () => (day ? leftoversOf(day) : []), [day]) ?? [];
  const dishes = items.filter((i) => i.trackStock && i.active && ((menu?.itemIds ?? []).includes(i.id!) || (stock.get(i.id!) ?? 0) > 0));
  const [rows, setRows] = useState<Record<number, Row>>({});
  const set = (id: number, p: Partial<Row>) => setRows((r) => {
    const cur = { ...(r[id] ?? blank()), ...p };
    if (p.state && p.state !== 'fresh') cur.action = 'discard';
    return { ...r, [id]: cur };
  });
  const filled = Object.entries(rows).filter(([, r]) => r.counted !== '');
  const save = async () => {
    try {
      const res = await recordLeftovers(filled.map(([k, r]) => ({ itemId: Number(k), counted: Number(r.counted), grams: r.kg ? Number(r.kg) * 1000 : undefined, state: r.state, action: r.action, reason: r.reason, photo: r.photo })), day);
      const short = res.filter((x) => x.gap < 0);
      toast({ text: short.length ? `Saved. ${short.length} dish(es) had less than expected; it shows in the Loss check.` : 'Leftovers saved. Everything matched.', bad: short.length > 0 });
      setRows({});
    } catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  const done = new Set(saved.map((m) => m.itemId));
  return (
    <section className="glass grow" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }} aria-label="Leftover log">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div><h2 style={{ fontSize: 22 }}>Leftovers at end of day</h2><span className="muted small">For the night of {day}. Count each dish, weigh it, and say what happens to it.</span></div>
        {saved.length > 0 && <span className="chip ok">{saved.length} logged</span>}
      </div>
      <div className="scroll" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {!dishes.length && <p className="muted" style={{ margin: 0 }}>Nothing on the menu or in stock for that night.</p>}
        {dishes.map((i) => {
          const r = rows[i.id!] ?? blank();
          const sys = Math.max(0, stock.get(i.id!) ?? 0);
          const gap = r.counted === '' ? null : Number(r.counted) - sys;
          return (
            <div key={i.id} style={{ padding: 10, borderRadius: 14, background: 'var(--tile)', display: 'flex', flexDirection: 'column', gap: 8, opacity: done.has(i.id!) && r.counted === '' ? 0.6 : 1 }}>
              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <div className="grow" style={{ minWidth: 160 }}><strong>{i.name}</strong><div className="muted small">{blind ? 'Count what is really there' : `Should be ${sys} left`}{done.has(i.id!) ? ' · already logged' : ''}</div></div>
                <label className="f" style={{ width: 100 }}>Portions<input className="fld" inputMode="numeric" aria-label={`Portions of ${i.name} left`} value={r.counted} onChange={(e) => set(i.id!, { counted: e.target.value.replace(/\D/g, '') })} /></label>
                <label className="f" style={{ width: 100 }}>Weight kg<input className="fld" inputMode="decimal" aria-label={`Weight of ${i.name} left`} value={r.kg} onChange={(e) => set(i.id!, { kg: e.target.value.replace(/[^\d.]/g, '') })} /></label>
                {!blind && <span style={{ width: 70, textAlign: 'right', fontWeight: 700, color: gap === null || gap === 0 ? undefined : 'var(--warn)' }}>{gap === null ? '' : gap === 0 ? '✓' : gap > 0 ? `+${gap}` : gap}</span>}
              </div>
              {r.counted !== '' && Number(r.counted) > 0 && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span className="muted small" style={{ width: 70 }}>State</span>
                  {STATES.map(([k, l]) => <button key={k} className={'pill' + (r.state === k ? ' on' : '')} aria-pressed={r.state === k} onClick={() => set(i.id!, { state: k })}>{l}</button>)}
                  <span className="muted small" style={{ width: 70, marginLeft: 8 }}>Then</span>
                  {ACTIONS.filter(([k]) => r.state === 'fresh' || k === 'discard').map(([k, l]) => <button key={k} className={'pill' + (r.action === k ? ' on' : '')} aria-pressed={r.action === k} onClick={() => set(i.id!, { action: k })}>{l}</button>)}
                </div>
              )}
              {r.counted !== '' && Number(r.counted) > 0 && r.state !== 'fresh' && (
                <div className="row" style={{ gap: 8 }}>
                  <input className="fld grow" placeholder="What's wrong with it? e.g. sour smell" aria-label={`What is wrong with ${i.name}`} value={r.reason} onChange={(e) => set(i.id!, { reason: e.target.value })} />
                  <label className="btn" style={{ display: 'inline-flex', alignItems: 'center' }}>{r.photo ? 'Retake photo' : 'Photo'}
                    <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={async (e) => { const f = e.target.files?.[0]; if (f) set(i.id!, { photo: await squarePhoto(f, 240) }); }} />
                  </label>
                  {r.photo && <img src={r.photo} alt="" style={{ width: 44, height: 44, borderRadius: 8 }} />}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <button className="btn primary" disabled={!filled.length} onClick={save}>Save {filled.length || ''} leftover{filled.length === 1 ? '' : 's'}</button>
    </section>
  );
}
