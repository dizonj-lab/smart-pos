import { useState } from 'react';
import { detectCsv, KIND_LABEL, runMigration, STAFF_TEMPLATE, type CsvKind, type MigrationResult } from '../migration';
import { peso } from '../money';
import { useToast } from '../ui';

const ORDER: CsvKind[] = ['items', 'staff', 'sales-details', 'sales', 'unknown'];

/** Settings > Data migration: choose CSV files (several at once), check what each one is, then load them. */
export default function MigrationPanel() {
  const toast = useToast();
  const [files, setFiles] = useState<{ name: string; text: string; kind: CsvKind; size: number }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<MigrationResult | null>(null);
  const ok = files.filter((f) => f.kind !== 'unknown');

  const add = async (list: FileList | null) => {
    const picked = [...(list ?? [])];
    if (!picked.length) return;
    const read = await Promise.all(picked.map(async (f) => { const text = await f.text(); return { name: f.name, text, kind: detectCsv(text), size: f.size }; }));
    setFiles((cur) => [...cur.filter((c) => !read.some((r) => r.name === c.name)), ...read].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)));
    setRes(null);
  };
  const load = async () => {
    setBusy('Starting…');
    try { setRes(await runMigration(ok, setBusy)); setFiles([]); }
    catch (e) { toast({ text: (e as Error).message, bad: true }); }
    setBusy(null);
  };
  const template = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([STAFF_TEMPLATE], { type: 'text/csv' })); a.download = 'staff-template.csv'; a.click();
  };

  return (
    <>
      <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ fontSize: 20 }}>Bring in data from utak</h2>
        <p className="muted small" style={{ margin: 0 }}>
          Choose CSV files, as many as you like at once. Each file is recognised by its columns: utak Items, utak Transactions and
          Transactions Details, and a staff list. Items load first, then staff, then sales, so sales link to the right dish and cashier.
          Loading the same file again adds nothing twice.
        </p>
        <label className="btn primary" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', opacity: busy ? 0.6 : 1 }}>
          Choose CSV files
          <input type="file" accept=".csv,text/csv" multiple style={{ display: 'none' }} disabled={!!busy} onChange={async (e) => { const l = e.target.files; await add(l); e.target.value = ''; }} />
        </label>
        {files.length > 0 && (
          <table><tbody>
            {files.map((f) => (
              <tr key={f.name}>
                <td style={{ wordBreak: 'break-all' }}>{f.name}<div className="muted small">{f.size >= 1_048_576 ? (f.size / 1_048_576).toFixed(1) + " MB" : Math.max(1, Math.round(f.size / 1024)) + " KB"}</div></td>
                <td><span className={'chip' + (f.kind === 'unknown' ? '' : ' ok')}>{KIND_LABEL[f.kind]}</span></td>
                <td><button className="btn" style={{ height: 36 }} disabled={!!busy} onClick={() => setFiles((c) => c.filter((x) => x.name !== f.name))}>Remove</button></td>
              </tr>
            ))}
          </tbody></table>
        )}
        {files.some((f) => f.kind === 'unknown') && <p className="muted small" style={{ margin: 0 }}>Files that are not recognised are left out.</p>}
        {files.length > 0 && <button className="btn primary" disabled={!!busy || !ok.length} onClick={load}>{busy ?? `Load ${ok.length} file${ok.length === 1 ? '' : 's'}`}</button>}
      </section>

      <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ fontSize: 20 }}>Staff list format</h2>
        <p className="muted small" style={{ margin: 0 }}>
          A spreadsheet saved as CSV with a <b>Name</b> column (or First name and Last name). Optional: <b>Role</b> or Position
          (Supervisor, Cashier, Chef or Kitchen, Auditor, or one of your groups), <b>PIN</b> (6 digits) and <b>Active</b> or Status.
          People without a PIN get 123456; ask them to change it. People already in Staff › People and pay are left as they are.
        </p>
        <button className="btn" onClick={template}>Download a staff template</button>
      </section>

      {res && <MigrationSummary res={res} onClose={() => setRes(null)} />}
    </>
  );
}

function MigrationSummary({ res, onClose }: { res: MigrationResult; onClose: () => void }) {
  const { items, staff, sales } = res;
  const errors = res.files.filter((f) => f.error);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Data loaded">
      <div className="glass scroll" style={{ width: 560, maxHeight: '85vh', padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ fontSize: 22 }}>Data loaded</h2>
        {errors.map((f) => <p key={f.name} className="small" style={{ margin: 0, color: 'var(--bad, #f88)' }}>{f.name}: {f.error}</p>)}

        {items && (<>
          <h3 style={{ fontSize: 16, margin: '6px 0 0' }}>Items and inventory</h3>
          <p className="small" style={{ margin: 0 }}>{items.added} new item{items.added === 1 ? '' : 's'}, {items.updated} price update{items.updated === 1 ? '' : 's'}, {items.counted} counted, {items.zeroed} set to 0 (negative or blank in utak).</p>
        </>)}

        {staff && (<>
          <h3 style={{ fontSize: 16, margin: '6px 0 0' }}>Staff</h3>
          <p className="small" style={{ margin: 0 }}>
            {staff.added.length} added{staff.existing.length ? `, ${staff.existing.length} already here` : ''}{staff.inactive.length ? `, ${staff.inactive.length} inactive left out` : ''}.
          </p>
          {staff.added.length > 0 && <div className="small">{staff.added.map((a) => `${a.name} (${a.role}${a.pinSet ? '' : ', PIN ' + staff.defaultPin})`).join(' · ')}</div>}
        </>)}

        {sales && (<>
          <h3 style={{ fontSize: 16, margin: '6px 0 0' }}>Sales</h3>
          <p className="small" style={{ margin: 0 }}>
            <b>{sales.added.toLocaleString()}</b> sales added{sales.from ? <> for business days {sales.from} to {sales.to}</> : null}, {peso(sales.gross)} in all.
            {sales.already ? <> {sales.already.toLocaleString()} were already here and were skipped.</> : null}
            {sales.relinked ? <> {sales.relinked.toLocaleString()} earlier sales are now linked to staff.</> : null}
          </p>
          <p className="muted small" style={{ margin: 0 }}>
            {sales.refunded ? `${sales.refunded} sales fully refunded in utak are kept as void. ` : ''}
            {sales.withoutItems ? `${sales.withoutItems} sales came from a Transactions export without item details: they have the total and payment only. ` : ''}
            Stock counts are not changed by old sales.
          </p>
          <table><tbody>
            {sales.cashiers.map((c) => (
              <tr key={c.name}><td>{c.name}</td><td className="num">{c.sales.toLocaleString()} sale{c.sales === 1 ? '' : 's'}</td>
                <td>{c.staff ? <span className="chip ok">Linked to {c.staff}</span> : <span className="chip">Not in staff list</span>}</td></tr>
            ))}
          </tbody></table>
          {sales.cashiers.some((c) => !c.staff) && <p className="muted small" style={{ margin: 0 }}>Sales by a cashier not in Staff keep their utak name. Add them in Staff › People and pay (or load a staff list), then load the sales files again to link their sales.</p>}
          {sales.newItems.length > 0 && (<>
            <p className="small" style={{ margin: 0 }}><b>{sales.newItems.length} items not in inventory</b> were added as hidden items so their sales still count. Rename or merge them in Items and prices.</p>
            <div className="small muted">{sales.newItems.map((n) => `${n.name} (${n.lines})`).join(' · ')}</div>
          </>)}
        </>)}
        <button className="btn primary" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}
