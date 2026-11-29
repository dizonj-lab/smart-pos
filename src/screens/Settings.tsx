import { useState } from 'react';
import { db, resetAll, seedIfEmpty } from '../db';
import type { VatMode } from '../money';
import { useSettings, useToast } from '../ui';
import { useLiveQuery } from 'dexie-react-hooks';
import { DEFAULT_SYNC, getSyncConfig, getSyncStatus, setSyncConfig, syncNow } from '../sync';
import { ACCENTS, applyTheme, loadTheme, type Look } from '../theme';
import Staff from './Staff';
import { can } from '../auth';
import { getActor } from '../session';

export default function SettingsScreen() {
  const s = useSettings();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [theme, setTheme] = useState(loadTheme);
  const setLook = (patch: Partial<typeof theme>) => { const t = { ...theme, ...patch }; setTheme(t); applyTheme(t); };
  const save = (patch: Partial<typeof s>) => db.settings.put({ ...s, ...patch });

  return (
    <>
      <div className="head"><div className="grow"><div className="muted small">Applies to this outlet</div><h1 style={{ fontSize: 28 }}>Settings</h1></div></div>
      <div className="scroll" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, alignItems: 'start', flex: 1 }}>
        {can(getActor()?.role, 'staff') && <Staff />}
        <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: 20 }}>Outlet and tax</h2>
          <label className="f">Outlet name<input className="fld" value={s.outlet} onChange={(e) => save({ outlet: e.target.value })} /></label>
          {([['vat12', 'VAT 12%', 'Standard rate, included in prices'], ['zero', 'Zero-rated (Ecozone)', 'Outlets in a special economic zone'], ['custom', 'Custom rate', 'Set your own percentage']] as [VatMode, string, string][]).map(([k, l, d]) => (
            <button key={k} aria-pressed={s.vatMode === k} onClick={() => save({ vatMode: k })} style={{ textAlign: 'left', padding: '10px 12px', borderRadius: 14, background: s.vatMode === k ? 'var(--chipbg)' : 'var(--tile)', border: '1px solid ' + (s.vatMode === k ? 'var(--a)' : 'var(--line)') }}>
              <div style={{ fontWeight: 600 }}>{l}</div><div className="muted small">{d}</div>
            </button>
          ))}
          {s.vatMode === 'custom' && <label className="f">Custom rate (%)<input className="fld" inputMode="decimal" value={s.customPct} onChange={(e) => save({ customPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} /></label>}
        </section>
        <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: 20 }}>iQOR, meal stubs and devices</h2>
          <label className="f">iQOR email for the daily report<input className="fld" type="email" inputMode="email" placeholder="name@iqor.com" defaultValue={s.iqorEmail ?? ''} onBlur={(e) => save({ iqorEmail: e.target.value.trim() })} /></label>
          <label className="f">Stub colors (comma separated, set by iQOR)<input className="fld" defaultValue={s.stubColors.join(', ')} onBlur={(e) => save({ stubColors: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
          <p className="muted small" style={{ margin: 0 }}>Receipts print on 80 mm paper through the browser's print dialog. The cash drawer is cabled to the printer, so it opens when the printer is set to kick the drawer on each print. Direct Bluetooth printing comes in a later build.</p>
          <h2 style={{ fontSize: 20, marginTop: 8 }}>Prototype data</h2>
          <p className="muted small" style={{ margin: 0 }}>Resetting deletes this tablet's sales, stock and menus, and reloads the item catalog from the utak export. With sync on, everything the outlet has synced comes back on the next sync.</p>
          {!confirm ? <button className="btn" onClick={() => setConfirm(true)}>Reset prototype data…</button>
            : <div className="row"><button className="btn grow" onClick={() => setConfirm(false)}>Cancel</button><button className="btn grow" style={{ background: 'rgba(220,60,60,.35)' }} onClick={async () => { await resetAll(); await seedIfEmpty(); setConfirm(false); toast({ text: 'Prototype data reset' }); }}>Delete and reload the utak catalog</button></div>}
        </section>
        <SyncPanel />
        <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: 20 }}>Look</h2>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {([['aura', 'Aura Glass'], ['smoked', 'Smoked glass']] as [Look, string][]).map(([k, l]) => (
              <button key={k} className={'pill' + (theme.look === k ? ' on' : '')} aria-pressed={theme.look === k} onClick={() => setLook({ look: k })}>{l}</button>
            ))}
          </div>
          {theme.look === 'aura' && <>
            <span className="muted small">Accent color</span>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {Object.entries(ACCENTS).map(([name, hex]) => (
                <button key={name} aria-label={name} aria-pressed={theme.accent === name} title={name} onClick={() => setLook({ accent: name })}
                  style={{ width: 40, height: 40, borderRadius: 9999, background: hex, boxShadow: theme.accent === name ? '0 0 0 3px var(--bg), 0 0 0 5px #fff' : 'none' }} />
              ))}
            </div>
          </>}
          <p className="muted small" style={{ margin: 0 }}>Aura Glass is based on the open-source Aura Glass desktop theme. The look is saved on this tablet only.</p>
        </section>
      </div>
    </>
  );
}

/** Backup and sync with the sync service on Buddy's. */
function SyncPanel() {
  const toast = useToast();
  const cfg = useLiveQuery(() => getSyncConfig(), []) ?? DEFAULT_SYNC;
  const status = useLiveQuery(() => getSyncStatus(), []);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const r = await syncNow();
    setBusy(false);
    toast(r.ok ? { text: `Synced. Sent ${r.pushed}, received ${r.pulled}.` } : { text: 'Sync failed: ' + r.error, bad: true });
  };
  const when = status ? new Date(status.at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ fontSize: 20 }}>Backup and sync</h2>
        <button className={'pill' + (cfg.enabled ? ' on' : '')} aria-pressed={cfg.enabled} onClick={() => setSyncConfig({ enabled: !cfg.enabled })}>{cfg.enabled ? 'On' : 'Off'}</button>
      </div>
      <p className="muted small" style={{ margin: 0 }}>Sends this tablet's sales, stock, shifts, menus and items to the sync service every 20 seconds, and brings in the other tablets of the same outlet. The tablet keeps working offline and catches up when the Wi-Fi is back.</p>
      <label className="f">Outlet code (the same on every tablet of this outlet)<input className="fld" value={cfg.outlet} onChange={(e) => setSyncConfig({ outlet: e.target.value.trim() })} /></label>
      <div className="row">
        <label className="f grow">Server<input className="fld" value={cfg.url} onChange={(e) => setSyncConfig({ url: e.target.value.trim() })} /></label>
        <label className="f grow">Sync key<input className="fld" type="password" value={cfg.key} onChange={(e) => setSyncConfig({ key: e.target.value })} placeholder="If the server has one" /></label>
      </div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="small" style={{ color: !status ? 'var(--mut)' : status.ok ? 'var(--ok)' : 'var(--bad)' }}>
          {!status ? 'Not synced yet' : status.ok ? `Last synced ${when} · sent ${status.pushed}, received ${status.pulled}` : `Failed at ${when}: ${status.error}`}
        </span>
        <button className="btn" disabled={busy} onClick={run}>{busy ? 'Syncing…' : 'Sync now'}</button>
      </div>
    </section>
  );
}
