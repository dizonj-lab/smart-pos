import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addDays, addToMenu, getMenu, removeFromMenu, sentPortions, setMenuPortions, today } from '../db';
import { peso } from '../money';
import { useItems, useStock, useToast, useUser } from '../ui';
import { can } from '../auth';
import { MenuChefs } from './Chefs';

const label = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-PH', { weekday: 'short', day: 'numeric', month: 'short' });
};

/** Each business day has its own menu. Add item brings over last night's dishes or picks from the catalog. */
export default function Menu() {
  const toast = useToast();
  const user = useUser();
  const items = useItems().filter((i) => i.active);
  const stock = useStock();
  const [base, setBase] = useState('');
  const [day, setDay] = useState('');
  const [adding, setAdding] = useState(false);
  const [picks, setPicks] = useState<Record<number, boolean>>({});
  const [extra, setExtra] = useState<Record<number, boolean>>({});
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  useEffect(() => { today().then((t) => { setBase(t); setDay(t); }); }, []);
  const menu = useLiveQuery(() => (day ? getMenu(day) : undefined), [day]);
  const prev = useLiveQuery(() => (day ? getMenu(addDays(day, -1)) : undefined), [day]);
  const sent = useLiveQuery(() => (day ? sentPortions(day) : undefined), [day]) ?? new Map<string, number>();
  if (!day) return null;

  const ids = menu?.itemIds ?? [];
  const onMenu = items.filter((i) => ids.includes(i.id!));
  const carryable = items.filter((i) => prev?.itemIds.includes(i.id!) && !ids.includes(i.id!));
  const catalog = items.filter((i) => !ids.includes(i.id!) && !prev?.itemIds.includes(i.id!));
  const cats = ['All', ...new Set(catalog.map((i) => i.category))];
  const found = catalog.filter((i) => (cat === 'All' || i.category === cat) && i.name.toLowerCase().includes(q.trim().toLowerCase()));
  const left = (id: number) => stock.get(id) ?? 0;
  const nPick = Object.values(picks).filter(Boolean).length + Object.values(extra).filter(Boolean).length;
  const rel = day === base ? 'Tonight' : day === addDays(base, -1) ? 'Last night' : day === addDays(base, 1) ? 'Tomorrow' : '';
  const go = (n: number) => { setDay(addDays(day, n)); setPicks({}); setExtra({}); setAdding(false); };

  const selectWarm = () => {
    const p: Record<number, boolean> = {};
    carryable.forEach((i) => { if (i.warm && (!i.trackStock || left(i.id!) > 0)) p[i.id!] = true; });
    setPicks(p);
  };
  // Packaged goods (drinks, snacks: not warm dishes) that still have stock, so they need not be picked one by one each day.
  const goods = items.filter((i) => !i.warm && i.trackStock && !ids.includes(i.id!) && left(i.id!) > 0);
  const carryGoods = async () => {
    const fromPrev = goods.filter((i) => prev?.itemIds.includes(i.id!)).map((i) => i.id!);
    const fresh = goods.filter((i) => !prev?.itemIds.includes(i.id!)).map((i) => i.id!);
    await addToMenu(day, fresh, fromPrev);
    toast({ text: `Added ${goods.length} in-stock item${goods.length === 1 ? '' : 's'} (not dishes) to the ${label(day)} menu` });
  };
  const confirm = async () => {
    const from = Object.keys(picks).filter((k) => picks[+k]).map(Number);
    const fresh = Object.keys(extra).filter((k) => extra[+k]).map(Number);
    await addToMenu(day, fresh, from);
    toast({ text: `Added ${from.length + fresh.length} item(s) to the ${label(day)} menu` });
    setPicks({}); setExtra({}); setAdding(false);
  };

  return (
    <>
      <div className="head">
        <div className="grow">
          <div className="muted small">Daily menu · the register only sells what is on tonight's menu</div>
          <h2 style={{ fontSize: 24 }}>Menu</h2>
          <MenuChefs day={day} menu={menu} canEdit={can(user, 'menu')} />
        </div>
        <div className="glass row" role="group" aria-label="Menu date" style={{ padding: 4, borderRadius: 14, gap: 4 }}>
          <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Previous day" onClick={() => go(-1)}>‹</button>
          <div style={{ minWidth: 130, textAlign: 'center', lineHeight: 1.2 }}><div style={{ fontWeight: 600 }}>{label(day)}</div><div className="muted small">{rel}</div></div>
          <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Next day" onClick={() => go(1)}>›</button>
          <button className={'pill' + (day === base ? ' on' : '')} onClick={() => { setDay(base); setAdding(false); }}>Tonight</button>
        </div>
        {goods.length > 0 && <button className="btn" onClick={carryGoods} title={goods.map((i) => i.name).join(', ')}>Carry over in-stock goods ({goods.length})</button>}
        <button className="btn primary" onClick={() => { setAdding(true); setPicks({}); setExtra({}); setQ(''); setCat('All'); }}>+ Add item</button>
      </div>

      <div className="row" style={{ alignItems: 'stretch', gap: 14, flex: 1, minHeight: 0 }}>
        <section className="glass grow scroll" style={{ padding: 12 }}>
          {!onMenu.length && <p className="muted" style={{ textAlign: 'center', marginTop: 40 }}>Nothing on this day's menu yet. Use Add item.</p>}
          {onMenu.length > 0 && (
            <table>
              <thead><tr><th>Item</th><th className="num">Price</th><th className="num">Portions to cook</th><th className="num">Sent</th><th className="num">On hand</th><th>On this day's menu</th><th></th></tr></thead>
              <tbody>
                {onMenu.map((i) => {
                  const carried = menu?.carried[i.id!];
                  const plan = menu?.portions?.[i.id!];
                  const out = sent.get(i.uid!) ?? 0;
                  return (
                    <tr key={i.id}>
                      <td><strong>{i.name}</strong><div className="muted small">{i.category}{i.warm ? ' · warm meal' : ''}</div></td>
                      <td className="num">{peso(i.price)}</td>
                      <td className="num">{i.trackStock ? <input className="fld num" style={{ width: 90, height: 40 }} inputMode="numeric" placeholder="—" aria-label={`Portions of ${i.name} to cook`} key={plan ?? 0} defaultValue={plan ?? ''}
                        disabled={!can(user, 'menu')} onBlur={(e) => { const n = Number(e.target.value.replace(/\D/g, '')) || 0; if (n !== (plan ?? 0)) setMenuPortions(day, i.id!, n); }} /> : '—'}</td>
                      <td className="num">{i.trackStock ? <span style={{ color: plan && out >= plan ? 'var(--ok, #4ade80)' : undefined }}>{out}{plan ? ` of ${plan}` : ''}</span> : '—'}</td>
                      <td className="num">{i.trackStock ? left(i.id!) : '—'}</td>
                      <td>{carried !== undefined ? <span className="chip">From {label(addDays(day, -1)).split(',')[0]} · {carried} carried</span> : <span className="muted small">{i.warm && i.trackStock ? 'Cooked fresh' : i.trackStock ? 'Packaged' : 'Every day'}</span>}</td>
                      <td className="num"><button className="btn" style={{ height: 40 }} onClick={() => removeFromMenu(day, i.id!)}>Remove</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        {adding && (
          <aside className="glass" aria-label="Add items to the menu" style={{ width: 400, padding: 16, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ fontSize: 20 }}>Add to {rel === 'Tonight' ? "tonight's menu" : label(day)}</h2>
              <button className="btn ghost" style={{ width: 40, padding: 0 }} aria-label="Close" onClick={() => setAdding(false)}>✕</button>
            </div>
            {/* The action stays at the top, so it is always in reach however long the list is. */}
            <div className="row">
              <button className="btn primary big grow" disabled={!nPick} onClick={confirm}>{nPick ? `Add ${nPick} item${nPick === 1 ? '' : 's'}` : 'Select items to add'}</button>
              {nPick > 0 && <button className="btn" style={{ height: 56 }} onClick={() => { setPicks({}); setExtra({}); }}>Clear</button>}
            </div>
            {Object.keys(picks).some((k) => picks[+k] && items.find((i) => i.id === +k)?.warm) && (
              <div className="small" style={{ padding: '8px 10px', borderRadius: 12, background: 'var(--chipbg)', color: 'var(--chip)' }}>
                Reheat carried-over warm meals above 64 °C before the first sale, and log it in the refresh log.
              </div>
            )}
            {catalog.length > 0 && (
              <div className="row" style={{ flex: 'none' }}>
                <input className="fld grow" style={{ height: 44 }} placeholder="Search dishes" aria-label="Search the catalog" value={q} onChange={(e) => setQ(e.target.value)} />
                <select className="fld" style={{ height: 44, width: 150 }} aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c} value={c}>{c}</option>)}</select>
              </div>
            )}
            <div className="scroll" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong style={{ fontSize: 14 }}>Bring over from {label(addDays(day, -1))}</strong>
                {carryable.some((i) => i.warm) && <button className="btn ghost" style={{ height: 32, fontSize: 12, color: 'var(--a2)', border: 0 }} onClick={selectWarm}>Select warm meals with leftovers</button>}
              </div>
              {!carryable.length && <span className="muted small">Nothing left to bring over from that day.</span>}
              {carryable.map((i) => {
                const on = !!picks[i.id!];
                const n = left(i.id!);
                return (
                  <button key={i.id} aria-pressed={on} onClick={() => setPicks({ ...picks, [i.id!]: !on })} className="row"
                    style={{ minHeight: 52, padding: '6px 10px', borderRadius: 12, textAlign: 'left', flex: 'none', background: on ? 'var(--chipbg)' : 'var(--tile)', border: '1px solid ' + (on ? 'var(--a)' : 'transparent') }}>
                    <span style={{ width: 24, height: 24, flex: 'none', borderRadius: 7, display: 'grid', placeItems: 'center', background: on ? 'var(--a)' : 'transparent', border: on ? 0 : '2px solid rgba(255,255,255,.35)', color: '#fff', fontWeight: 700 }}>{on ? '✓' : ''}</span>
                    <span className="grow"><strong>{i.name}</strong><div className="muted small">{!i.trackStock ? 'Every-day item' : n > 0 ? `${n} ${i.unit} left` : 'Sold out · cook fresh'}</div></span>
                    {i.warm && <span className="chip warn">Warm</span>}
                  </button>
                );
              })}
              {catalog.length > 0 && <>
                <strong style={{ fontSize: 14, marginTop: 8 }}>From the catalog · {found.length} of {catalog.length}</strong>
                {found.slice(0, 200).map((i) => {
                  const on = !!extra[i.id!];
                  return (
                    <button key={i.id} aria-pressed={on} onClick={() => setExtra({ ...extra, [i.id!]: !on })} className="row"
                      style={{ minHeight: 48, padding: '6px 10px', borderRadius: 12, textAlign: 'left', flex: 'none', background: on ? 'var(--chipbg)' : 'var(--tile)', border: '1px solid ' + (on ? 'var(--a)' : 'transparent') }}>
                      <span style={{ width: 24, height: 24, flex: 'none', borderRadius: 7, display: 'grid', placeItems: 'center', background: on ? 'var(--a)' : 'transparent', border: on ? 0 : '2px solid rgba(255,255,255,.35)', color: '#fff', fontWeight: 700 }}>{on ? '✓' : ''}</span>
                      <span className="grow"><strong>{i.name}</strong><div className="muted small">{i.category} · {peso(i.price)}</div></span>
                      {i.warm && <span className="chip warn">Warm</span>}
                    </button>
                  );
                })}
                {found.length > 200 && <span className="muted small">Showing 200. Type a name or pick a category to narrow the list.</span>}
                {!found.length && <span className="muted small">No dish matches.</span>}
              </>}
            </div>
          </aside>
        )}
      </div>
    </>
  );
}
