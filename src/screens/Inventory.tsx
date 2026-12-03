import { useState } from 'react';
import { servingText, squarePhoto } from '../photo';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, recordWaste, setCount, stockIn, type Item, type StockMove } from '../db';
import { peso } from '../money';
import { toCentavos, useItems, useStock, useToast, useUser } from '../ui';
import { can } from '../auth';
import { OPTION_NAMES, splitOption, withOption, type DishOption } from '../options';
import { applyUtakInventory } from '../inventoryImport';
import { applyUtakSales, type SalesImportResult } from '../salesImport';

type OptFilter = 'all' | DishOption | 'none';
/** A dish sold two ways shows its option (Ala Carte or Combo) as a chip; the filter shows one kind at a time. */
function OptionFilter({ value, onChange }: { value: OptFilter; onChange: (v: OptFilter) => void }) {
  return (
    <div className="row" role="group" aria-label="Ala Carte or Combo" style={{ gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
      {([['all', 'All'], ['Ala Carte', 'Ala Carte'], ['Combo', 'Combo'], ['none', 'Others']] as [OptFilter, string][]).map(([k, l]) => (
        <button key={k} className={'pill' + (value === k ? ' on' : '')} aria-pressed={value === k} onClick={() => onChange(k)} style={{ height: 36 }}>{l}</button>
      ))}
    </div>
  );
}
const optOk = (f: OptFilter, name: string) => { const o = splitOption(name).option; return f === 'all' || (f === 'none' ? !o : o === f); };
function OptionChip({ name }: { name: string }) {
  const o = splitOption(name).option;
  return o ? <span className={'chip' + (o === 'Combo' ? ' ok' : '')} style={{ marginLeft: 6 }}>{o}</span> : null;
}
/** Name without the option, so the chip says it instead. */
const baseName = (name: string) => splitOption(name).base;

/** Load a utak Items export (CSV) into stock: prices update, new items are added, negative counts become 0. */
function UtakImport() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <label className="btn" style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer', opacity: busy ? 0.6 : 1 }} title="Choose the Items CSV exported from utak.io">
      {busy ? 'Loading…' : 'Load utak inventory (CSV)'}
      <input type="file" accept=".csv,text/csv" style={{ display: 'none' }} disabled={busy} onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
        setBusy(true);
        try {
          const r = await applyUtakInventory(await f.text());
          toast({ text: `utak inventory loaded: ${r.counted} counted, ${r.zeroed} set to 0 (negative or blank in utak), ${r.added} new item${r.added === 1 ? '' : 's'}, ${r.updated} price update${r.updated === 1 ? '' : 's'}` });
        } catch (err) { toast({ text: (err as Error).message, bad: true }); }
        setBusy(false);
      }} />
    </label>
  );
}

/**
 * Load utak sales history (the Transactions Details exports, plus a Transactions export for days without details).
 * Choose all the files at once. Each utak sale is added once; loading the same files again adds nothing.
 */
function UtakSalesImport() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<SalesImportResult | null>(null);
  return (
    <>
      <label className="btn" style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer', opacity: busy ? 0.6 : 1 }} title="Choose the Transactions and Transactions Details CSVs exported from utak.io (all at once)">
        {busy ?? 'Load utak sales (CSV)'}
        <input type="file" accept=".csv,text/csv" multiple style={{ display: 'none' }} disabled={!!busy} onChange={async (e) => {
          const files = [...(e.target.files ?? [])]; e.target.value = ''; if (!files.length) return;
          setBusy('Reading files…');
          try {
            const texts = await Promise.all(files.map((f) => f.text()));
            const r = await applyUtakSales(texts, (done, total) => setBusy(`Saving ${done.toLocaleString()} of ${total.toLocaleString()}…`));
            setRes(r);
          } catch (err) { toast({ text: (err as Error).message, bad: true }); }
          setBusy(null);
        }} />
      </label>
      {res && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="utak sales loaded">
          <div className="glass scroll" style={{ width: 520, maxHeight: '85vh', padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2 style={{ fontSize: 22 }}>utak sales loaded</h2>
            <p style={{ margin: 0 }}>
              <b>{res.added.toLocaleString()}</b> sales added{res.from ? <> for business days {res.from} to {res.to}</> : null}, {peso(res.gross)} in all.
              {res.already ? <> {res.already.toLocaleString()} were already here and were skipped.</> : null}
            </p>
            <p className="muted small" style={{ margin: 0 }}>
              {res.refunded ? `${res.refunded} sales fully refunded in utak are kept as void. ` : ''}
              {res.withoutItems ? `${res.withoutItems} sales came from a Transactions export without item details: they have the total and payment only. ` : ''}
              Stock counts are not changed by old sales.
            </p>
            <h3 style={{ fontSize: 16, margin: '6px 0 0' }}>Cashiers</h3>
            <table><tbody>
              {res.cashiers.map((c) => (
                <tr key={c.name}><td>{c.name}</td><td className="num">{c.sales.toLocaleString()} sale{c.sales === 1 ? '' : 's'}</td>
                  <td>{c.staff ? <span className="chip ok">Linked to {c.staff}</span> : <span className="chip">Not in staff list</span>}</td></tr>
              ))}
            </tbody></table>
            {res.cashiers.some((c) => !c.staff) && <p className="muted small" style={{ margin: 0 }}>Sales by a cashier not in Settings keep their utak name. Add the person in Settings and load the files again to link new sales.</p>}
            {res.newItems.length > 0 && (<>
              <h3 style={{ fontSize: 16, margin: '6px 0 0' }}>{res.newItems.length} items not in inventory</h3>
              <p className="muted small" style={{ margin: 0 }}>Added as hidden items so their sales still count. Rename or merge them in Items and prices.</p>
              <div className="small">{res.newItems.map((n) => `${n.name} (${n.lines})`).join(' · ')}</div>
            </>)}
            <button className="btn primary" onClick={() => setRes(null)}>Done</button>
          </div>
        </div>
      )}
    </>
  );
}

type View = 'stock' | 'items';

export default function Inventory() {
  const [view, setView] = useState<View>('stock');
  const user = useUser();
  const views = ([['stock', 'Stock on hand'], ['items', 'Items and prices']] as const).filter(([k]) => k === 'stock' || can(user, 'editItems'));
  return (
    <>
      <div className="head">
        <div className="grow">
          <div className="muted small">Inventory setup · counts are kept per business day (7 PM to 1 PM)</div>
          <h1 style={{ fontSize: 28 }}>Inventory</h1>
        </div>
        <div className="row" role="tablist" style={{ background: 'var(--tile)', borderRadius: 14, padding: 4 }}>
          {views.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)} style={{ height: 40, padding: '0 14px', borderRadius: 10, fontWeight: 600, background: view === k ? 'var(--tile2)' : 'transparent' }}>{l}</button>
          ))}
        </div>
      </div>
      {view === 'items' && can(user, 'editItems') ? <Items /> : <Stock readOnly={!can(user, 'stock')} />}
    </>
  );
}

function Stock({ readOnly }: { readOnly: boolean }) {
  const user = useUser();
  const [q, setQ] = useState('');
  const [opt, setOpt] = useState<OptFilter>('all');
  const items = useItems().filter((i) => i.trackStock && i.active && optOk(opt, i.name) && (i.name + ' ' + i.category).toLowerCase().includes(q.toLowerCase()));
  const stock = useStock();
  const toast = useToast();
  const [sel, setSel] = useState<number | null>(null);
  const [action, setAction] = useState<'count' | 'in' | 'waste'>('count');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const item = items.find((i) => i.id === sel) ?? items[0];
  const history = useLiveQuery(() => (item?.id ? db.moves.where('itemId').equals(item.id).reverse().sortBy('at') : Promise.resolve([] as StockMove[])), [item?.id]) ?? [];

  const save = async () => {
    if (!item?.id) return;
    const n = Number(qty);
    try {
      if (action === 'count') await setCount(item.id, n, note || 'Count');
      else if (action === 'in') await stockIn(item.id, n, note || 'Stock in');
      else await recordWaste(item.id, n, note || 'Waste');
      toast({ text: `${item.name}: saved` });
      setQty(''); setNote('');
    } catch (e) {
      toast({ text: (e as Error).message, bad: true });
    }
  };
  const label = { count: 'Counted on hand', in: 'Quantity received', waste: 'Quantity wasted' }[action];
  const typeName = { count: 'Count', in: 'Stock in', sale: 'Sale', waste: 'Waste', void: 'Void' };

  return (
    <div className="row" style={{ alignItems: 'stretch', gap: 14, flex: 1, minHeight: 0 }}>
      <section className="glass grow scroll" style={{ padding: 12 }}>
        <div className="row" style={{ gap: 8 }}>
          <input className="fld grow" placeholder="Search items or category" aria-label="Search stock" value={q} onChange={(e) => setQ(e.target.value)} />
          {!readOnly && <UtakImport />}
          {can(user, 'settings') && <UtakSalesImport />}
        </div>
        <OptionFilter value={opt} onChange={setOpt} />
        <table>
          <thead><tr><th>Item</th><th>Unit</th><th className="num">On hand</th><th>Status</th></tr></thead>
          <tbody>
            {items.map((i) => {
              const n = stock.get(i.id!) ?? 0;
              const on = item?.id === i.id;
              return (
                <tr key={i.id} className={on ? 'sel' : undefined} aria-selected={on} onClick={() => setSel(i.id!)} style={{ cursor: 'pointer' }}>
                  <td><button style={{ background: 'none', fontWeight: 600, padding: 0 }} onClick={() => setSel(i.id!)} aria-label={i.name}>{baseName(i.name)}</button><OptionChip name={i.name} /><div className="muted small">{i.category}{i.warm ? ' · warm meal' : ''}</div></td>
                  <td className="muted">{i.unit}</td>
                  <td className="num" style={{ fontWeight: 600, fontSize: 16 }}>{n}</td>
                  <td>{n <= 0 ? <span className="chip bad">Out · sales blocked</span> : n <= 3 ? <span className="chip warn">Low</span> : <span className="chip ok">OK</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted small" style={{ margin: '6px 10px' }}>Items with stock tracking off (like rice and iced tea) are not listed and always sell.</p>
      </section>

      {item && (
        <aside className="glass" style={{ width: 340, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="muted small">Selected</div>
          <h2 style={{ fontSize: 22 }}>{item.name}</h2>
          <div style={{ fontSize: 15 }}>On hand now: <strong>{stock.get(item.id!) ?? 0} {item.unit}</strong></div>
          {!readOnly && <>
          <div className="row" role="group" aria-label="Stock action" style={{ background: 'var(--tile)', borderRadius: 14, padding: 4 }}>
            {([['count', 'Count'], ['in', 'Stock in'], ['waste', 'Waste']] as const).map(([k, l]) => (
              <button key={k} className="grow" aria-pressed={action === k} onClick={() => setAction(k)} style={{ height: 40, borderRadius: 10, fontWeight: 600, background: action === k ? 'var(--tile2)' : 'transparent' }}>{l}</button>
            ))}
          </div>
          <label className="f">{label}<input className="fld" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} /></label>
          <label className="f">Note (optional)<input className="fld" value={note} placeholder={action === 'count' ? 'Starting count' : action === 'in' ? 'e.g. cooked batch, delivery' : 'e.g. spoiled, refresh rule'} onChange={(e) => setNote(e.target.value)} /></label>
          <button className="btn primary" disabled={qty === ''} onClick={save}>Save</button>
          </>}
          <div className="muted small" style={{ marginTop: 6 }}>History</div>
          <div className="scroll" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {history.slice(0, 30).map((m) => (
              <div key={m.id} className="row small" style={{ justifyContent: 'space-between', background: 'var(--tile)', borderRadius: 10, padding: '6px 10px' }}>
                <span>{typeName[m.type]}{m.note ? ` · ${m.note}` : ''}<br /><span className="muted">{new Date(m.at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}{m.by ? ` · ${m.by}` : ''}</span></span>
                <strong style={{ color: m.qty < 0 ? 'var(--bad)' : 'var(--ok)' }}>{m.qty > 0 ? '+' : ''}{m.qty}</strong>
              </div>
            ))}
          </div>
        </aside>
      )}
    </div>
  );
}

const BLANK: Item = { name: '', category: 'Rice meals', price: 0, cost: 0, unit: 'plate', warm: true, trackStock: true, active: true };

function Items() {
  const [opt, setOpt] = useState<OptFilter>('all');
  const items = useItems().filter((i) => optOk(opt, i.name));
  const toast = useToast();
  const [edit, setEdit] = useState<Item>(BLANK);
  const [price, setPrice] = useState('');
  const [cost, setCost] = useState('');
  const [half, setHalf] = useState('');
  const cats = [...new Set(items.map((i) => i.category))];

  const pick = (i: Item) => { setEdit(i); setPrice((i.price / 100).toFixed(2)); setCost((i.cost / 100).toFixed(2)); setHalf(i.halfPrice ? (i.halfPrice / 100).toFixed(2) : ''); };
  const fresh = () => { setEdit(BLANK); setPrice(''); setCost(''); setHalf(''); };
  const save = async () => {
    const p = toCentavos(price), c = toCentavos(cost || '0');
    if (!baseName(edit.name).trim()) return toast({ text: 'Give the item a name', bad: true });
    if (isNaN(p) || p <= 0) return toast({ text: 'Enter a price like 85 or 85.50', bad: true });
    if (isNaN(c)) return toast({ text: 'Enter a cost like 39 or 39.50', bad: true });
    const h = half.trim() ? toCentavos(half) : undefined;
    if (h !== undefined && (isNaN(h) || h <= 0 || h >= p)) return toast({ text: 'The half price must be more than zero and less than the full price', bad: true });
    const rec: Item = { ...edit, name: withOption(baseName(edit.name).trim().replace(/\s+/g, ' '), splitOption(edit.name).option), category: edit.category.trim() || 'Other', price: p, cost: c, halfPrice: h };
    const id = await db.items.put(rec);
    toast({ text: `${rec.name} saved${edit.id ? '' : '. Set its starting count in Stock on hand.'}` });
    pick({ ...rec, id });
  };
  const toggle = (k: 'warm' | 'trackStock' | 'active', label: string) => (
    <button onClick={() => setEdit({ ...edit, [k]: !edit[k] })} aria-pressed={edit[k]} className="row" style={{ justifyContent: 'space-between', minHeight: 48, padding: '6px 12px', borderRadius: 12, background: 'var(--tile)', fontWeight: 600 }}>
      <span>{label}</span>
      <span style={{ width: 48, height: 28, borderRadius: 999, padding: 3, display: 'flex', justifyContent: edit[k] ? 'flex-end' : 'flex-start', background: edit[k] ? 'var(--a)' : 'rgba(255,255,255,.25)' }}><span style={{ width: 22, height: 22, borderRadius: '50%', background: '#fff' }} /></span>
    </button>
  );

  return (
    <div className="row" style={{ alignItems: 'stretch', gap: 14, flex: 1, minHeight: 0 }}>
      <section className="glass grow scroll" style={{ padding: 12 }}>
        <OptionFilter value={opt} onChange={setOpt} />
        <table>
          <thead><tr><th>Item</th><th className="num">Price</th><th className="num">Cost</th><th className="num">Margin</th><th>Stock</th></tr></thead>
          <tbody>
            {items.map((i) => {
              const m = i.price ? Math.round((1 - i.cost / i.price) * 100) : 0;
              return (
                <tr key={i.id} onClick={() => pick(i)} style={{ cursor: 'pointer', opacity: i.active ? 1 : .5 }}>
                  <td><button style={{ background: 'none', fontWeight: 600, padding: 0 }} onClick={() => pick(i)} aria-label={i.name}>{baseName(i.name)}</button><OptionChip name={i.name} /><div className="muted small">{i.category} · {i.unit}{servingText(i) ? ` · ${servingText(i)}` : ''}{i.active ? '' : ' · hidden'}</div></td>
                  <td className="num">{peso(i.price)}{i.halfPrice ? <div className="muted small">half {peso(i.halfPrice)}</div> : null}</td>
                  <td className="num muted">{i.cost ? peso(i.cost) : <span className="chip warn">No cost</span>}</td>
                  <td className="num" style={{ color: m < 30 ? 'var(--bad)' : undefined, fontWeight: 600 }}>{m}%</td>
                  <td className="muted">{i.trackStock ? 'Tracked' : 'Not tracked'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <aside className="glass" style={{ width: 340, padding: 16, display: 'flex', flexDirection: 'column', gap: 10, overflow: 'auto' }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ fontSize: 22 }}>{edit.id ? 'Edit item' : 'New item'}</h2>
          {edit.id && <button className="btn ghost" style={{ height: 40 }} onClick={fresh}>+ New</button>}
        </div>
        <label className="f">Name<input className="fld" value={baseName(edit.name)} onChange={(e) => setEdit({ ...edit, name: withOption(e.target.value, splitOption(edit.name).option) })} /></label>
        <div className="f"><span>Sold as</span>
          <div className="row" role="group" aria-label="Sold as" style={{ gap: 6 }}>
            {([null, ...OPTION_NAMES] as (DishOption | null)[]).map((o) => (
              <button key={o ?? 'one'} className={'pill grow' + (splitOption(edit.name).option === o ? ' on' : '')} aria-pressed={splitOption(edit.name).option === o} onClick={() => setEdit({ ...edit, name: withOption(edit.name, o), unit: o === 'Combo' ? 'combo' : o === 'Ala Carte' ? 'ala carte' : edit.unit })}>{o ?? 'One way'}</button>
            ))}
          </div>
          <span className="muted small">A dish sold both ways is two items with the same name, one Ala Carte and one Combo. The register shows them on one card.</span>
        </div>
        <label className="f">Category<input className="fld" list="cats" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} /></label>
        <datalist id="cats">{cats.map((c) => <option key={c} value={c} />)}</datalist>
        <div className="row">
          <label className="f grow">Price (₱)<input className="fld" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
          <label className="f grow">Cost (₱)<input className="fld" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></label>
        </div>
        <label className="f">Unit<input className="fld" value={edit.unit} onChange={(e) => setEdit({ ...edit, unit: e.target.value })} /></label>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="f grow">Serving size<input className="fld" inputMode="numeric" placeholder="e.g. 350" value={edit.servingSize ?? ''} onChange={(e) => setEdit({ ...edit, servingSize: Number(e.target.value.replace(/\D/g, '')) || undefined })} /></label>
          <select className="fld" style={{ width: 70 }} aria-label="Serving unit" value={edit.servingUnit ?? 'g'} onChange={(e) => setEdit({ ...edit, servingUnit: e.target.value as 'g' | 'ml' })}><option value="g">g</option><option value="ml">ml</option></select>
          <label className="f" style={{ width: 80 }}>Pieces<input className="fld" inputMode="numeric" placeholder="—" value={edit.pieces ?? ''} onChange={(e) => setEdit({ ...edit, pieces: Number(e.target.value.replace(/\D/g, '')) || undefined })} /></label>
        </div>
        <label className="f">Half serving price (₱, leave empty if no half)<input className="fld" inputMode="decimal" placeholder="e.g. 100" value={half} onChange={(e) => setHalf(e.target.value)} /></label>
        <div className="row" style={{ gap: 10 }}>
          <PhotoPick label="Dish photo" value={edit.photo} onChange={(v) => setEdit({ ...edit, photo: v })} />
          <PhotoPick label="Serving photo" value={edit.servingPhoto} onChange={(v) => setEdit({ ...edit, servingPhoto: v })} />
        </div>
        {toggle('warm', 'Warm meal (refresh rules)')}
        {toggle('trackStock', 'Track stock')}
        {toggle('active', 'Show on register')}
        <button className="btn primary big" style={{ marginTop: 'auto' }} onClick={save}>Save item</button>
      </aside>
    </div>
  );
}

/** Take or choose a photo; it is cropped square and kept small so it syncs quickly. */
function PhotoPick({ label, value, onChange }: { label: string; value?: string; onChange: (v: string | undefined) => void }) {
  const toast = useToast();
  return (
    <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span className="small muted">{label}</span>
      <label style={{ cursor: 'pointer', display: 'block' }}>
        {value
          ? <img src={value} alt={label} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 12, display: 'block' }} />
          : <span style={{ width: '100%', aspectRatio: '1', borderRadius: 12, border: '2px dashed var(--line)', display: 'grid', placeItems: 'center', textAlign: 'center', fontSize: 13 }} className="muted">Tap to take<br />or pick a photo</span>}
        <input type="file" accept="image/*" capture="environment" aria-label={label} style={{ display: 'none' }}
          onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { onChange(await squarePhoto(f)); } catch (err) { toast({ text: (err as Error).message, bad: true }); } }} />
      </label>
      {value && <button className="btn ghost" style={{ height: 32, fontSize: 13 }} onClick={() => onChange(undefined)}>Remove</button>}
    </div>
  );
}
