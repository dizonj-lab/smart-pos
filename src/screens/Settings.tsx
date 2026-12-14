import { JOBS, saveTerminal, terminal, tillOf, widePhoto } from '../terminal';
import { useTerminal } from './Lock';
import { Backdrop } from './Backdrop';
import { useState } from 'react';
import { applyUpdate, describeBuild, fetchRemote, isNewer, type Remote } from '../version';
import { db, DEVICE, resetAll, seedIfEmpty } from '../db';
import type { VatMode } from '../money';
import { Avatar, useSettings, useToast, useUser } from '../ui';
import { allRoles, createUser, DEFAULT_ROLE_NAMES, NEW_GROUP_TABS, permsFor, ROLE_NAMES, ROLES, setPin, tabsFor, validPin, type Perm } from '../auth';
import { squarePhoto } from '../photo';
import type { Tab } from '../App';
import MigrationPanel from './Migration';
import { backupSummary, lastBackupAt, readBackup, restoreBackup, saveBackupFile, type BackupFile } from '../backup';
import { PH_HOLIDAYS, type Holiday } from '../holidays';
import type { Role } from '../db';
import { useLiveQuery } from 'dexie-react-hooks';
import { shrinkImage } from '../cash';
import { activeLinks, endLink, join, linksOf, makeInvite, parseInvite, SHARE_TEXT, type PrincipalProfile, type Share } from '../principals';
import { createPortal } from 'react-dom';
import { ReceiptBody, receiptOf, SAMPLE_SALE, type ReceiptConfig } from '../receipt';
import { receiptBytes, sendToRawBT } from '../escpos';
import { businessHours, crossesMidnight, DEFAULT_SHIFTS, describeShift, validateShifts, type ShiftTemplate } from '../shifts';
import { orderLink } from '../weborders';
import { qrSvg } from '../qr';
import { DEFAULT_SYNC, getSyncConfig, getSyncStatus, setSyncConfig, syncNow } from '../sync';
import { loadSlm, removeSlm, SLM_SIZE } from '../slm';
import { useSlm } from './Help';
import { ACCENTS, applyTheme, FONTS, loadTheme, TEXT_SIZES, WEIGHTS, type Look } from '../theme';

type SettingsTab = 'outlet' | 'principals' | 'migrate' | 'device';
const SETTINGS_TABS: [SettingsTab, string][] = [['outlet', 'Outlet, shifts and checkout'], ['principals', 'Principals'], ['migrate', 'Data migration'], ['device', 'Sync, look and this app']];

export default function SettingsScreen() {
  const s = useSettings();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [theme, setTheme] = useState(loadTheme);
  const setLook = (patch: Partial<typeof theme>) => { const t = { ...theme, ...patch }; setTheme(t); applyTheme(t); };
  const save = (patch: Partial<typeof s>) => db.settings.put({ ...s, ...patch });
  const [tab, setTab] = useState<SettingsTab>(() => { try { const t = localStorage.getItem('smartpos.settingsTab') as SettingsTab; return SETTINGS_TABS.some(([k]) => k === t) ? t : 'outlet'; } catch { return 'outlet'; } });
  const pickTab = (t: SettingsTab) => { setTab(t); try { localStorage.setItem('smartpos.settingsTab', t); } catch { /* private mode */ } };

  return (
    <>
      <div className="head"><div className="grow"><div className="muted small">Applies to this outlet</div><h1 style={{ fontSize: 28 }}>Settings</h1></div></div>
      <div role="tablist" aria-label="Settings sections" className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {SETTINGS_TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={'pill' + (tab === k ? ' on' : '')} onClick={() => pickTab(k)}>{l}</button>)}
      </div>
      {tab === 'outlet' && (
      <div className="scroll" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, alignItems: 'start', flex: 1, minHeight: 0 }}>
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
        <ShiftsPanel />
        <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: 20 }}>Closing the drawer</h2>
          <label className="row" style={{ gap: 10 }}><input type="checkbox" style={{ width: 24, height: 24 }} checked={s.blindCount ?? true} onChange={(e) => save({ blindCount: e.target.checked })} />
            <span><strong>Blind count</strong><div className="muted small">Hide what the drawer should hold until the cash is counted.</div></span></label>
          <label className="row" style={{ gap: 10 }}><input type="checkbox" style={{ width: 24, height: 24 }} checked={s.secondCount ?? true} onChange={(e) => save({ secondCount: e.target.checked })} />
            <span><strong>Second person counts too</strong><div className="muted small">Someone else counts with their own PIN, without seeing the first count. If the counts differ, they count again together. Both counts are kept.</div></span></label>
        </section>
        <QrPanel />
        <ReceiptPanel />
        <WebOrdersPanel />
      </div>
      )}
      {tab === 'principals' && (
      <div className="scroll" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, alignItems: 'start', flex: 1, minHeight: 0 }}>
        <PrincipalsPanel />
      </div>
      )}
      {tab === 'migrate' && (
      <div className="scroll" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, alignItems: 'start', flex: 1, minHeight: 0 }}>
        <MigrationPanel />
      </div>
      )}
      {tab === 'device' && (
      <div className="scroll" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, alignItems: 'start', flex: 1, minHeight: 0 }}>
        <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: 20 }}>Meal stubs, printer and this app</h2>
          <label className="f">Stub colors (comma separated, set by iQOR)<input className="fld" defaultValue={s.stubColors.join(', ')} onBlur={(e) => save({ stubColors: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
          <p className="muted small" style={{ margin: 0 }}>How each tablet prints, and the cash drawer, are set below under This tablet.</p>
          <h2 style={{ fontSize: 20, marginTop: 8 }}>About this app</h2>
          <AboutVersion />
          <h2 style={{ fontSize: 20, marginTop: 8 }}>Prototype data</h2>
          <p className="muted small" style={{ margin: 0 }}>Resetting deletes this tablet's sales, stock and menus, and reloads the item catalog from the utak export. With sync on, everything the outlet has synced comes back on the next sync.</p>
          {!confirm ? <button className="btn" onClick={() => setConfirm(true)}>Reset prototype data…</button>
            : <div className="row"><button className="btn grow" onClick={() => setConfirm(false)}>Cancel</button><button className="btn grow" style={{ background: 'rgba(220,60,60,.35)' }} onClick={async () => { await resetAll(); await seedIfEmpty(); setConfirm(false); toast({ text: 'Prototype data reset' }); }}>Delete and reload the utak catalog</button></div>}
          <DemoPanel />
        </section>
        <SyncPanel />
        <BackupFilePanel />
        <ThisTabletPanel />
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
                  style={{ width: 40, height: 40, borderRadius: 9999, background: hex, boxShadow: theme.accent === name ? 'inset 0 0 0 3px #fff, inset 0 0 0 5px rgba(0,0,0,.35)' : 'none' }} />
              ))}
            </div>
          </>}
          <span className="muted small">Text size</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {TEXT_SIZES.map(([k, l]) => <button key={k} className={'pill' + (theme.text === k ? ' on' : '')} aria-pressed={theme.text === k} onClick={() => setLook({ text: k })}>{l}</button>)}
          </div>
          <span className="muted small">Text weight</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {WEIGHTS.map(([k, l]) => <button key={k} className={'pill' + (theme.weight === k ? ' on' : '')} aria-pressed={theme.weight === k} onClick={() => setLook({ weight: k })} style={{ fontWeight: k === 'light' ? 400 : k === 'bold' ? 800 : 600 }}>{l}</button>)}
          </div>
          <span className="muted small">Font</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {FONTS.map(([k, l]) => <button key={k} className={'pill' + (theme.font === k ? ' on' : '')} aria-pressed={theme.font === k} onClick={() => setLook({ font: k })}>{l}</button>)}
            <button className={'pill' + (theme.serif ? ' on' : '')} aria-pressed={theme.serif} onClick={() => setLook({ serif: !theme.serif })}>Fancy page titles</button>
          </div>
          <span className="muted small">Animation</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className={'pill' + (theme.motion ? ' on' : '')} aria-pressed={theme.motion} onClick={() => setLook({ motion: true })}>Animate taps</button>
            <button className={'pill' + (!theme.motion ? ' on' : '')} aria-pressed={!theme.motion} onClick={() => setLook({ motion: false })}>No animation</button>
          </div>
          <p className="muted small" style={{ margin: 0 }}>Aura Glass is based on the open-source Aura Glass desktop theme. The look and text settings are saved on this tablet only, so each person's tablet can differ.</p>
        </section>
        <TabletHelperPanel />
      </div>
      )}
    </>
  );
}

/** Backup and sync with the sync service on Buddy's. */
/** What this tablet is for, its name on the sign-in screen, and the sign-in background photo. Kept on this tablet. */
function ThisTabletPanel() {
  const toast = useToast();
  const t = useTerminal();
  const s = useSettings();
  const allowedHere = !s.punchDevices?.on || s.punchDevices.allowed.some((d) => d.id === DEVICE);
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 style={{ fontSize: 20 }}>This tablet</h2>
      <div className="f"><span>What this tablet is for</span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} role="group" aria-label="What this tablet is for">
          {JOBS.map(([k, l, d]) => (
            <button key={k} aria-pressed={t.job === k} onClick={() => saveTerminal({ ...t, job: k })} className="card"
              style={{ minHeight: 0, padding: '10px 12px', textAlign: 'left', gap: 2, ...(t.job === k ? { background: 'var(--chipbg)', borderColor: 'var(--a)' } : {}) }}>
              <strong>{l}</strong><span className="muted small">{d}</span>
            </button>
          ))}
        </div>
      </div>
      {t.job === 'commissary' && !allowedHere && <p className="small" style={{ margin: 0, color: 'var(--warn)' }}>Time in is locked to other tablets. Allow this one in Staff › Rules and holidays, Attendance rules.</p>}
      <label className="f">Name on the sign-in screen<input className="fld" placeholder={t.job === 'register' ? 'e.g. Counter 1' : t.job === 'commissary' ? 'e.g. Commissary' : 'e.g. Office'} defaultValue={t.name} onBlur={(e) => saveTerminal({ ...terminal(), name: e.target.value.trim() })} /></label>
      {t.job !== 'commissary' && <label className="f">Receipt letter (only if the outlet has two or more counter tablets)
        <input className="fld" style={{ maxWidth: 120 }} maxLength={2} placeholder="e.g. A" defaultValue={t.till ?? ''}
          onBlur={(e) => { const v = tillOf({ ...terminal(), till: e.target.value }); saveTerminal({ ...terminal(), till: v }); if (v) toast({ text: `Sales on this tablet are numbered ${v}-1, ${v}-2…` }); }} />
        <span className="muted small">Give each counter its own letter (A, B). Then two counters never print the same sale number.</span></label>}
      {t.job !== 'commissary' && <PrinterOnThisTablet />}
      <div className="f"><span>Sign-in background</span>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          {t.photo && <div style={{ width: 128, height: 80, borderRadius: 12, overflow: 'hidden', position: 'relative', flex: 'none', border: '1px solid var(--line)' }}><Backdrop photo={t.photo} /></div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label className="btn" style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>{t.photo ? 'Change photo' : 'Use our own photo'}
              <input type="file" accept="image/*" style={{ display: 'none' }} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { saveTerminal({ ...terminal(), photo: await widePhoto(f) }); toast({ text: 'Sign-in photo saved on this tablet' }); } catch (err) { toast({ text: (err as Error).message, bad: true }); } }} />
            </label>
            {t.photo && <button className="btn ghost" style={{ height: 36 }} onClick={() => saveTerminal({ ...terminal(), photo: undefined })}>Remove photo</button>}
          </div>
        </div>
        <span className="muted small">Optional. Without a photo the sign-in uses the app's usual background.</span>
      </div>
    </section>
  );
}

/** A backup file to keep off Buddy's (Drive, email, USB), and restoring one onto this tablet. */
function BackupFilePanel() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState(lastBackupAt());
  const [pending, setPending] = useState<BackupFile | null>(null);
  const old = !last || Date.now() - last > 26 * 3600_000;
  const when = (t: number) => new Date(t).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
  const save = async () => {
    setBusy(true);
    try { const how = await saveBackupFile(); setLast(lastBackupAt()); toast({ text: how === 'shared' ? 'Backup sent' : 'Backup saved to Downloads' }); }
    catch (e) { toast({ text: (e as Error).message, bad: true }); }
    setBusy(false);
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    try { setPending(readBackup(await f.text())); } catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  const restore = async () => {
    if (!pending) return;
    setBusy(true);
    try { await restoreBackup(pending); toast({ text: 'Backup restored on this tablet' }); setPending(null); }
    catch (e) { toast({ text: (e as Error).message, bad: true }); }
    setBusy(false);
  };
  const sum = pending && backupSummary(pending);
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 style={{ fontSize: 20 }}>Backup file</h2>
      <p className="muted small" style={{ margin: 0 }}>Once a day, after the PM shift closes, save a backup and keep it in Google Drive or email it to yourself. Buddy's keeps its own copies, but this one is safe even if Buddy's breaks.</p>
      <span className="small" style={{ color: old ? 'var(--warn)' : 'var(--ok)' }}>{last ? `Last backup from this tablet: ${when(last)}` : 'No backup saved from this tablet yet'}</span>
      <button className="btn primary" style={{ height: 52 }} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save backup now'}</button>
      {!pending ? (
        <label className="btn ghost" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>Restore from a backup file…
          <input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pick(f); }} />
        </label>
      ) : (
        <div className="card" style={{ minHeight: 0, padding: 12, gap: 8, borderColor: 'var(--warn)' }}>
          <strong>Replace everything on this tablet?</strong>
          <span className="small">Backup of {sum!.outlet || 'this outlet'} from {when(sum!.at)}: {sum!.sales.toLocaleString()} sales, {sum!.items} items, {sum!.staff} staff.</span>
          <span className="muted small">Use this only on a new or broken tablet. What is on this tablet now is deleted.</span>
          <div className="row"><button className="btn grow" disabled={busy} onClick={() => setPending(null)}>Cancel</button>
            <button className="btn grow" disabled={busy} style={{ background: 'rgba(220,60,60,.35)' }} onClick={restore}>{busy ? 'Restoring…' : 'Replace and restore'}</button></div>
        </div>
      )}
    </section>
  );
}

/** How this tablet prints, and whether it opens the cash drawer. Kept on the tablet. */
function PrinterOnThisTablet() {
  const t = useTerminal();
  const s = useSettings();
  const via = t.printer ?? 'browser';
  const test = (kick: boolean) => {
    const sale = { ...SAMPLE_SALE, at: Date.now() };
    sendToRawBT(kick ? receiptBytes(sale, s, { kick: true, shiftName: 'PM shift' }) : receiptBytes(sale, s, { shiftName: 'PM shift' }));
  };
  return (
    <div className="f"><span>Receipt printer on this tablet</span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} role="group" aria-label="Receipt printer">
        {([['rawbt', 'Bluetooth printer (Android, with the RawBT app)', 'For the generic 80 mm thermal printer. Install RawBT from the Play Store once and pair the printer in it.'],
           ['browser', 'Print dialog', 'For iPads or a printer set up in the tablet’s own print settings.']] as const).map(([k, l, d]) => (
          <button key={k} aria-pressed={via === k} onClick={() => saveTerminal({ ...terminal(), printer: k })} className="card"
            style={{ minHeight: 0, padding: '10px 12px', textAlign: 'left', gap: 2, ...(via === k ? { background: 'var(--chipbg)', borderColor: 'var(--a)' } : {}) }}>
            <strong>{l}</strong><span className="muted small">{d}</span>
          </button>
        ))}
      </div>
      {via === 'rawbt' && <>
        <label className="row" style={{ gap: 10, marginTop: 4 }}><input type="checkbox" style={{ width: 24, height: 24 }} checked={t.drawer !== false} onChange={(e) => saveTerminal({ ...terminal(), drawer: e.target.checked })} />
          <span><strong>Open the cash drawer on cash sales</strong><div className="muted small">The drawer is cabled to the printer.</div></span></label>
        <div className="row"><button className="btn grow" onClick={() => test(false)}>Print a test receipt</button><button className="btn grow" onClick={() => test(true)}>Test with drawer</button></div>
      </>}
    </div>
  );
}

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

/** Staff and their PINs. Synced, so every tablet of the outlet knows the same people. */
export function UsersPanel() {
  const toast = useToast();
  const me = useUser();
  const s = useSettings();
  const users = useLiveQuery(() => db.users.toArray(), []) ?? [];
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('cashier');
  const [pin, setPinV] = useState('');
  const [photo, setPhoto] = useState<string | undefined>(undefined);
  const [resetFor, setResetFor] = useState<number | null>(null);
  const takePhoto = async (f: File | undefined, apply: (p: string) => unknown) => {
    if (!f) return;
    try { await apply(await squarePhoto(f, 256)); } catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  const [newPin, setNewPin] = useState('');
  const supervisors = users.filter((u) => u.active && u.role === 'supervisor').length;
  const add = async () => {
    try { const u = await createUser(name, role, pin); if (photo) await db.users.update(u.id!, { photo }); toast({ text: `${name.trim()} added as ${ROLE_NAMES[role]}` }); setName(''); setPinV(''); setPhoto(undefined); }
    catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, gridColumn: '1 / -1' }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ fontSize: 20 }}>Staff and PINs</h2>
        <label className="row small muted">Lock after
          <select className="fld" style={{ width: 120, height: 40 }} value={s.lockMinutes ?? 15} onChange={(e) => db.settings.put({ ...s, lockMinutes: Number(e.target.value) })}>
            {[5, 10, 15, 30, 60, 0].map((m) => <option key={m} value={m}>{m ? `${m} min idle` : 'Never'}</option>)}
          </select>
        </label>
      </div>
      <table>
        <thead><tr><th>Photo</th><th>Name</th><th>Group</th><th></th></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} style={{ opacity: u.active ? 1 : 0.5 }}>
              <td style={{ width: 120 }}>
                <label className="row" style={{ gap: 8, cursor: u.active ? 'pointer' : 'default' }} title={u.photo ? 'Change photo' : 'Take a photo'}>
                  <Avatar name={u.name} photo={u.photo} size={48} />
                  {u.active && <span className="small" style={{ color: 'var(--a2)', fontWeight: 600 }}>{u.photo ? 'Change' : 'Add photo'}</span>}
                  {u.active && <input type="file" accept="image/*" capture="user" style={{ display: 'none' }} aria-label={`Photo of ${u.name}`} onChange={(e) => takePhoto(e.target.files?.[0], (p) => db.users.update(u.id!, { photo: p }))} />}
                </label>
              </td>
              <td><strong>{u.name}</strong>{u.id === me?.id ? <span className="muted small"> · you</span> : null}{!u.active && <span className="muted small"> · removed</span>}</td>
              <td>
                <select className="fld" style={{ width: 170, height: 40 }} value={u.role} disabled={!u.active || (u.role === 'supervisor' && supervisors <= 1)} aria-label={`Role of ${u.name}`}
                  onChange={(e) => db.users.update(u.id!, { role: e.target.value as Role })}>
                  {allRoles().map((r) => <option key={r} value={r}>{ROLE_NAMES[r]}</option>)}
                </select>
              </td>
              <td className="num">
                {resetFor === u.id ? (
                  <span className="row" style={{ justifyContent: 'flex-end' }}>
                    <input className="fld" style={{ width: 120, height: 40 }} type="password" inputMode="numeric" placeholder="New PIN" aria-label={`New PIN for ${u.name}`} value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
                    <button className="btn" style={{ height: 40 }} disabled={!validPin(newPin)} onClick={async () => { await setPin(u, newPin); setResetFor(null); setNewPin(''); toast({ text: `PIN changed for ${u.name}` }); }}>Save</button>
                    <button className="btn ghost" style={{ height: 40 }} onClick={() => setResetFor(null)}>Cancel</button>
                  </span>
                ) : u.active ? (
                  <span className="row" style={{ justifyContent: 'flex-end' }}>
                    <button className="btn" style={{ height: 40 }} onClick={() => { setResetFor(u.id!); setNewPin(''); }}>Change PIN</button>
                    <button className="btn" style={{ height: 40 }} disabled={u.id === me?.id || (u.role === 'supervisor' && supervisors <= 1)} onClick={() => db.users.update(u.id!, { active: false })}>Remove</button>
                  </span>
                ) : <button className="btn" style={{ height: 40 }} onClick={() => db.users.update(u.id!, { active: true })}>Restore</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label className="f" style={{ cursor: 'pointer' }} title="Take or choose a photo">Photo
          <span className="row" style={{ gap: 8, height: 48 }}><Avatar name={name || '?'} photo={photo} size={48} /><span className="small" style={{ color: 'var(--a2)', fontWeight: 600 }}>{photo ? 'Change' : 'Take photo'}</span></span>
          <input type="file" accept="image/*" capture="user" style={{ display: 'none' }} aria-label="Photo of the new person" onChange={(e) => takePhoto(e.target.files?.[0], setPhoto)} />
        </label>
        <label className="f grow">Name<input className="fld" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="f">Group
          <select className="fld" style={{ width: 170 }} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {allRoles().map((r) => <option key={r} value={r}>{ROLE_NAMES[r]}</option>)}
          </select>
        </label>
        <label className="f">PIN (6 digits)<input className="fld" style={{ width: 150 }} type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPinV(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
        <button className="btn primary" disabled={!name.trim() || !validPin(pin)} onClick={add}>Add person</button>
      </div>
      <p className="muted small" style={{ margin: 0 }}>Each person has their own 6-digit PIN and a photo, shown on the sign-in and attendance screens so staff tap their own face. Choose what each group can open in "Groups and access" below. Sales, voids, shifts and stock changes record who did them.</p>
    </section>
  );
}

const PAGE_ROWS: [Tab, string][] = [
  ['register', 'Register'], ['kitchen', 'Kitchen'], ['menu', 'Menu'], ['inventory', 'Inventory'], ['sales', 'Sales'], ['monitor', 'Sales monitor'], ['ask', 'Ask (AI helper)'],
  ['report', 'iQOR report'], ['shift', 'Shift and cash count'], ['attendance', 'Attendance'], ['roster', 'Roster (plan the month)'],
];
const PERM_ROWS: [Perm, string][] = [
  ['sell', 'Ring up sales'], ['void', 'Void a sale without asking'], ['menu', 'Set the day\'s menu'],
  ['stock', 'Stock in, waste and counts'], ['editItems', 'Add items and change prices'], ['team', 'See and fix everyone\'s attendance'],
];

/**
 * Groups and access (RBAC): the four built-in groups plus any the supervisor adds, and which pages and
 * actions each one has. Saved in the synced settings, so every tablet follows. The supervisor group always
 * keeps everything, so nobody can lock the outlet out of Settings.
 */
export function AccessPanel() {
  const s = useSettings();
  const toast = useToast();
  const users = useLiveQuery(() => db.users.toArray(), []) ?? [];
  const [newName, setNewName] = useState('');
  const roles = allRoles();
  const editable = roles.filter((r) => r !== 'supervisor');
  const put = (r: Role, tabs: Tab[], perms: Perm[]) => db.settings.put({ ...s, access: { ...s.access, [r]: { tabs, perms } } });
  const togglePage = (r: Role, t: Tab) => {
    const tabs = tabsFor(r);
    const next = tabs.includes(t) ? tabs.filter((x) => x !== t) : [...tabs, t];
    if (!next.length) return toast({ text: 'Each group needs at least one page.', bad: true });
    put(r, PAGE_ROWS.map(([k]) => k).filter((k) => next.includes(k)), permsFor(r));
  };
  const togglePerm = (r: Role, p: Perm) => {
    const perms = permsFor(r);
    put(r, tabsFor(r), perms.includes(p) ? perms.filter((x) => x !== p) : [...perms, p]);
  };
  const isCustom = (r: Role) => !(ROLES as string[]).includes(r);
  const rename = (r: Role, v: string) => isCustom(r)
    ? db.settings.put({ ...s, groups: (s.groups ?? []).map((g) => (g.id === r ? { ...g, name: v } : g)) })
    : db.settings.put({ ...s, roleNames: { ...s.roleNames, [r]: v } });
  const members = (r: Role) => users.filter((u) => u.active && u.role === r).length;
  const addGroup = () => {
    const n = newName.trim();
    if (!n) return;
    if (roles.some((r) => ROLE_NAMES[r].toLowerCase() === n.toLowerCase())) return toast({ text: `There is already a group called ${n}`, bad: true });
    const id = 'g-' + n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) + '-' + Date.now().toString(36).slice(-4);
    db.settings.put({ ...s, groups: [...(s.groups ?? []), { id, name: n }], access: { ...s.access, [id]: { tabs: NEW_GROUP_TABS, perms: [] } } });
    setNewName('');
    toast({ text: `${n} added. Tick the pages and actions it may use.` });
  };
  const removeGroup = (r: Role) => {
    if (members(r)) return toast({ text: `Move the ${members(r)} people in ${ROLE_NAMES[r]} to another group first.`, bad: true });
    const { [r]: _gone, ...rest } = s.access ?? {};
    db.settings.put({ ...s, groups: (s.groups ?? []).filter((g) => g.id !== r), access: rest });
    toast({ text: `${ROLE_NAMES[r]} removed` });
  };
  const reset = () => { db.settings.put({ ...s, access: Object.fromEntries((s.groups ?? []).map((g) => [g.id, s.access?.[g.id] ?? { tabs: NEW_GROUP_TABS, perms: [] }])), roleNames: undefined }); toast({ text: 'Built-in groups are back to the standard setup' }); };
  const box = (on: boolean, disabled: boolean, label: string, onClick?: () => void) => (
    <button role="checkbox" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick}
      style={{ width: 44, height: 44, borderRadius: 12, fontSize: 22, display: 'grid', placeItems: 'center', margin: '0 auto',
        background: on ? 'var(--a)' : 'var(--tile)', color: on ? '#fff' : 'var(--mut)', border: '1px solid ' + (on ? 'var(--a)' : 'var(--line)'), opacity: disabled ? 0.55 : 1 }}>
      {on ? '✓' : ''}
    </button>
  );
  const changed = ROLES.some((r) => s.access?.[r]) || !!(s.roleNames && Object.values(s.roleNames).some((v) => v?.trim()));
  const row = (label: string, has: (r: Role) => boolean, flip: (r: Role) => void) => (
    <tr key={label}>
      <td>{label}</td>
      {roles.map((r) => <td key={r} style={{ textAlign: 'center' }}>{box(has(r), r === 'supervisor', `${label} for ${ROLE_NAMES[r]}`, () => flip(r))}</td>)}
    </tr>
  );
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, gridColumn: '1 / -1' }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ fontSize: 20 }}>Groups and access</h2>
        <button className="btn ghost" disabled={!changed} onClick={reset}>Built-in groups back to standard</button>
      </div>
      <p className="muted small" style={{ margin: 0 }}>Add a group for any job (for example Rider, Barista or Trainee), name it, and tick what it may open and do. Rename any group by typing in its header. The supervisor always has everything. Changes reach every tablet at the next sync.</p>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="f grow">New group<input className="fld" placeholder="For example Rider" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addGroup(); }} /></label>
        <button className="btn primary" disabled={!newName.trim()} onClick={addGroup}>+ Add group</button>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th></th>
              {roles.map((r) => (
                <th key={r} style={{ textAlign: 'center', minWidth: 140, verticalAlign: 'top' }}>
                  {r === 'supervisor' ? ROLE_NAMES[r] : (
                    <input className="fld" style={{ height: 40, textAlign: 'center' }} aria-label={`Name of the ${ROLE_NAMES[r]} group`}
                      placeholder={isCustom(r) ? 'Group name' : DEFAULT_ROLE_NAMES[r as keyof typeof DEFAULT_ROLE_NAMES]} value={isCustom(r) ? ROLE_NAMES[r] : s.roleNames?.[r] ?? ''} onChange={(e) => rename(r, e.target.value)} />
                  )}
                  <div className="muted small" style={{ marginTop: 4, fontWeight: 500 }}>{members(r)} {members(r) === 1 ? 'person' : 'people'}</div>
                  {isCustom(r) && <button className="btn ghost" style={{ height: 32, fontSize: 12, marginTop: 4 }} onClick={() => removeGroup(r)}>Remove group</button>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr><td colSpan={roles.length + 1} className="muted small" style={{ paddingTop: 10 }}>Pages</td></tr>
            {PAGE_ROWS.map(([t, label]) => row(label, (r) => tabsFor(r).includes(t), (r) => togglePage(r, t)))}
            <tr><td colSpan={roles.length + 1} className="muted small" style={{ paddingTop: 10 }}>Actions</td></tr>
            {PERM_ROWS.map(([p, label]) => row(label, (r) => permsFor(r).includes(p), (r) => togglePerm(r, p)))}
          </tbody>
        </table>
      </div>
      {editable.some((r) => permsFor(r).includes('sell') && !tabsFor(r).includes('register')) && <p className="small" style={{ margin: 0 }}>Note: a group with "Ring up sales" also needs the Register page.</p>}
    </section>
  );
}

/** Shows the running build and checks the server for a newer one. */
function AboutVersion() {
  const [state, setState] = useState<'idle' | 'checking' | 'latest' | 'newer' | 'offline'>('idle');
  const [remote, setRemote] = useState<Remote | null>(null);
  const check = async () => {
    setState('checking');
    const r = await fetchRemote();
    setRemote(r);
    setState(!r ? 'offline' : isNewer(r) ? 'newer' : 'latest');
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}><span className="muted">Running on this tablet</span><strong>{describeBuild()}</strong></div>
      {state === 'newer' && remote && <div className="row" style={{ justifyContent: 'space-between' }}><span>Available on the server</span><strong>{describeBuild(remote)}</strong></div>}
      <div className="row">
        <button className="btn grow" onClick={check} disabled={state === 'checking'}>{state === 'checking' ? 'Checking…' : 'Check for update'}</button>
        {state === 'newer' && <button className="btn primary grow" onClick={() => applyUpdate(remote)}>Update now</button>}
      </div>
      <button className="btn ghost" onClick={() => applyUpdate()} title="Clears the offline copy of the app on this tablet and loads it again from the server. Orders, staff and settings stay.">Reload the app fresh (if it looks out of date)</button>
      <a className="btn" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }} href="./#preview" target="_blank" rel="noreferrer">Preview on tablets and phones</a>
      {state === 'latest' && <span className="chip ok" style={{ alignSelf: 'flex-start' }}>This tablet has the latest version</span>}
      {state === 'offline' && <span className="chip warn" style={{ alignSelf: 'flex-start' }}>Could not reach the server. Try again on the Wi-Fi.</span>}
    </div>
  );
}

/** GCash QR image and texts shown at checkout, and the optional cash bill buttons. Synced to every tablet. */
function QrPanel() {
  const s = useSettings();
  const toast = useToast();
  const save = (patch: Partial<typeof s>) => db.settings.put({ ...s, ...patch });
  const upload = async (f?: File) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) return toast({ text: 'Pick a PNG or JPG image of the QR', bad: true });
    try { await save({ qrImage: await shrinkImage(f) }); toast({ text: 'QR saved. It shows at checkout on every tablet.' }); }
    catch { toast({ text: 'Could not read that image', bad: true }); }
  };
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 style={{ fontSize: 20 }}>GCash QR and cash buttons</h2>
      <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
        {s.qrImage
          ? <img src={s.qrImage} alt="Store GCash QR" style={{ width: 120, height: 120, borderRadius: 12, background: '#fff', padding: 6, objectFit: 'contain', imageRendering: 'pixelated' }} />
          : <div style={{ width: 120, height: 120, borderRadius: 12, border: '1.5px dashed var(--line)', display: 'grid', placeItems: 'center', textAlign: 'center', fontSize: 12, padding: 8 }} className="muted">No QR yet</div>}
        <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="muted small">The same QR as on your counter stand, from GCash for Business. Customers scan it at checkout, on the cashier tablet or a phone.</span>
          <div className="row">
            <label className="btn primary" style={{ display: 'inline-flex', alignItems: 'center' }}>Upload QR<input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => upload(e.target.files?.[0])} /></label>
            {s.qrImage && <button className="btn" onClick={() => save({ qrImage: undefined })}>Remove</button>}
          </div>
        </div>
      </div>
      <label className="f">Heading above the QR<input className="fld" defaultValue={s.qrHeading ?? 'Pay with GCash'} onBlur={(e) => save({ qrHeading: e.target.value.trim() })} /></label>
      <label className="f">Instruction under the QR<input className="fld" defaultValue={s.qrNote ?? 'Scan with GCash, then show the cashier your receipt.'} onBlur={(e) => save({ qrNote: e.target.value.trim() })} /></label>
      <label className="row" style={{ gap: 10 }}><input type="checkbox" style={{ width: 24, height: 24 }} checked={s.billButtons !== false} onChange={(e) => save({ billButtons: e.target.checked })} />
        <span><strong>Cash bill buttons</strong><div className="muted small">Tap +₱20 … +₱1,000 to add up the bills handed over (₱500 + ₱100 + ₱20 = ₱620). Off: the cashier types the amount, with quick Exact / ₱100 / ₱500 / ₱1,000 buttons.</div></span></label>
    </section>
  );
}

/** The small AI model on this tablet, for the Help page. Downloaded per tablet, kept in the browser. */
function TabletHelperPanel() {
  const slm = useSlm();
  const toast = useToast();
  const download = () => loadSlm().then(() => toast({ text: 'The helper is on this tablet now' })).catch((e) => toast({ text: 'Download failed: ' + (e as Error).message, bad: true }));
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 style={{ fontSize: 20 }}>Helper on this tablet</h2>
      <span className="muted small">A small AI model that runs on this tablet and answers staff's "how do I…" questions on the Help page, in English or Tagalog, with no internet once downloaded. Without it, Help still finds the right how-to steps.</span>
      {slm.k === 'unsupported' && <p className="small" style={{ margin: 0 }}>Not available here: {slm.why}</p>}
      {slm.k === 'idle' && (slm.cached
        ? <div className="row"><span className="grow">Downloaded. It starts when Help is opened.</span><button className="btn" onClick={download}>Start now</button></div>
        : <div className="row"><span className="grow">Not downloaded ({SLM_SIZE}, once, on the store Wi-Fi).</span><button className="btn primary" onClick={download}>Download</button></div>)}
      {slm.k === 'loading' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <progress max={1} value={slm.progress} style={{ width: '100%' }} aria-label="Helper download" />
          <span className="muted small">{Math.round(slm.progress * 100)}% · {slm.text.slice(0, 120)}</span>
        </div>)}
      {slm.k === 'ready' && <div className="row"><span className="grow">On and ready.</span><button className="btn" onClick={() => removeSlm().then(() => toast({ text: 'Removed from this tablet' }))}>Remove from this tablet</button></div>}
      {slm.k === 'error' && <div className="row"><span className="grow" style={{ color: 'var(--warn)' }}>Could not start: {slm.error.slice(0, 160)}</span><button className="btn" onClick={download}>Try again</button></div>}
    </section>
  );
}

/** Web ordering: on or off, the customers' link and a QR code for it. */
function WebOrdersPanel() {
  const s = useSettings();
  const toast = useToast();
  const cfg = useLiveQuery(() => getSyncConfig(), []) ?? DEFAULT_SYNC;
  const save = (patch: Partial<typeof s>) => db.settings.put({ ...s, ...patch });
  const link = orderLink(cfg.outlet, (s.webOrderBase || location.origin).replace(/\/$/, ''));
  const svg = qrSvg(link);
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })); a.download = `order-qr-${cfg.outlet}.svg`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 style={{ fontSize: 20 }}>Web ordering</h2>
      <label className="row" style={{ gap: 10 }}><input type="checkbox" style={{ width: 24, height: 24 }} checked={!!s.webOrders} onChange={(e) => save({ webOrders: e.target.checked })} />
        <span><strong>Take orders from customers' phones</strong><div className="muted small">Customers see tonight's menu with what's left, order, and pay by GCash or at pickup. Orders chime on the Register. Open only while a drawer is open.</div></span></label>
      <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
        <div aria-label="QR code for the ordering link" role="img" style={{ width: 132, height: 132, flex: 'none', background: '#fff', borderRadius: 12, padding: 6 }} dangerouslySetInnerHTML={{ __html: svg }} />
        <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
          <span className="muted small">Print this QR for the counter and tables, or share the link.</span>
          <code style={{ wordBreak: 'break-all', fontSize: 13 }}>{link}</code>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => navigator.clipboard?.writeText(link).then(() => toast({ text: 'Link copied' }), () => toast({ text: 'Could not copy', bad: true }))}>Copy link</button>
            <button className="btn" onClick={download}>Download QR</button>
            <a className="btn" href={link} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', color: 'inherit', textDecoration: 'none' }}>Open as a customer</a>
          </div>
        </div>
      </div>
      <label className="f">Address customers' phones open<input className="fld" placeholder={location.origin} defaultValue={s.webOrderBase ?? ''} onBlur={(e) => save({ webOrderBase: e.target.value.trim() || undefined })} /></label>
      <p className="muted small" style={{ margin: 0 }}>Phones must be able to reach this address. Buddy's box at 192.168.1.93 works only on the store Wi-Fi; ordering from anywhere needs the app on a public address.</p>
    </section>
  );
}

/** Shift names and hours (PM shift 7 PM to 6 AM, Day shift 4 AM to 12 PM, or anything else), and which one starts the business day. */
function ShiftsPanel() {
  const s = useSettings();
  const toast = useToast();
  const saved = s.shifts ?? DEFAULT_SHIFTS;
  const [list, setList] = useState<ShiftTemplate[] | null>(null);
  const rows = list ?? saved;
  const first = s.dayStartsWith && rows.some((r) => r.id === s.dayStartsWith) ? s.dayStartsWith : rows[0]?.id;
  const [firstId, setFirstId] = useState<string | undefined>(undefined);
  const startsWith = firstId ?? first;
  const set = (i: number, patch: Partial<ShiftTemplate>) => setList(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const hours = businessHours(rows, startsWith);
  const h12 = (h: number) => `${((h + 11) % 12) + 1}:00 ${h < 12 ? 'AM' : 'PM'}`;
  const dayText = hours.closeHour === 0 ? `a normal calendar day, from ${h12(hours.startHour)}` : `${h12(hours.startHour)} to ${h12(hours.closeHour)} the next day`;
  const dirty = list !== null || firstId !== undefined;
  const save = async () => {
    const err = validateShifts(rows);
    if (err) return toast({ text: err, bad: true });
    const clean = rows.map((r) => ({ ...r, name: r.name.trim() }));
    await db.settings.put({ ...s, shifts: clean, dayStartsWith: startsWith, dayStartHour: hours.startHour, dayCloseHour: hours.closeHour });
    setList(null); setFirstId(undefined);
    toast({ text: 'Shifts saved. New drawers use these names and hours.' });
  };
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 style={{ fontSize: 20 }}>Shifts and business day</h2>
      <span className="muted small">Name each shift and set its hours. A shift can run past midnight, and shifts can overlap.</span>
      {rows.map((r, i) => (
        <div key={r.id} className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end', padding: '8px 10px', borderRadius: 14, background: 'var(--tile)' }}>
          <label className="f grow" style={{ minWidth: 140 }}>Name<input className="fld" value={r.name} onChange={(e) => set(i, { name: e.target.value })} /></label>
          <label className="f">Starts<input className="fld" type="time" style={{ width: 160 }} value={r.start} onChange={(e) => set(i, { start: e.target.value })} /></label>
          <label className="f">Ends<input className="fld" type="time" style={{ width: 160 }} value={r.end} onChange={(e) => set(i, { end: e.target.value })} /></label>
          {crossesMidnight(r) && <span className="chip" style={{ marginBottom: 12 }}>+1 day</span>}
          <button className="btn ghost" aria-label={`Remove ${r.name}`} disabled={rows.length === 1} onClick={() => setList(rows.filter((_, j) => j !== i))}>Remove</button>
          <span className="muted small" style={{ width: '100%' }}>{describeShift(r)}</span>
        </div>
      ))}
      <button className="btn" onClick={() => setList([...rows, { id: 's' + Date.now().toString(36), name: 'New shift', start: '12:00', end: '20:00' }])}>+ Add a shift</button>
      <label className="f">The business day starts with
        <select className="fld" value={startsWith} onChange={(e) => setFirstId(e.target.value)}>{rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
      </label>
      <span className="muted small">Business day: {dayText}. Sales after midnight count for the day the first shift started, and reports use these hours for "yesterday".</span>
      <div className="row">
        <button className="btn primary grow" disabled={!dirty} onClick={save}>Save shifts</button>
        {dirty && <button className="btn grow" onClick={() => { setList(null); setFirstId(undefined); }}>Cancel</button>}
      </div>
    </section>
  );
}

/** Receipt header, footer and what prints on it, with a live preview and a test print. */
function ReceiptPanel() {
  const s = useSettings();
  const toast = useToast();
  const r = receiptOf(s);
  const [printing, setPrinting] = useState(false);
  const save = (patch: Partial<ReceiptConfig>) => db.settings.put({ ...s, receipt: { ...r, ...patch } });
  const text = (k: keyof ReceiptConfig, label: string, ph = '') => (
    <label className="f">{label}<input className="fld" placeholder={ph} defaultValue={String(r[k] ?? '')} onBlur={(e) => save({ [k]: e.target.value.trim() } as Partial<ReceiptConfig>)} /></label>
  );
  const toggle = (k: keyof ReceiptConfig, label: string, sub: string) => (
    <label className="row" style={{ gap: 10 }}><input type="checkbox" style={{ width: 24, height: 24 }} checked={!!r[k]} onChange={(e) => save({ [k]: e.target.checked } as Partial<ReceiptConfig>)} />
      <span><strong>{label}</strong><div className="muted small">{sub}</div></span></label>
  );
  const testPrint = () => { if (terminal().printer === 'rawbt') return sendToRawBT(receiptBytes({ ...SAMPLE_SALE, at: Date.now() }, s, { shiftName: 'PM shift' })); setPrinting(true); setTimeout(() => { window.print(); setPrinting(false); }, 100); };
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, gridColumn: '1 / -1' }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ fontSize: 20 }}>Receipt</h2>
        <button className="btn" onClick={testPrint}>Print a test receipt</button>
      </div>
      <div className="row" style={{ alignItems: 'flex-start', gap: 18, flexWrap: 'wrap' }}>
        <div className="grow" style={{ minWidth: 280, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {text('storeName', 'Store name', 'KUSINAKU')}
            {text('branch', 'Branch or site', s.outlet)}
            {text('address', 'Address', 'Street, City')}
            {text('tinPhone', 'TIN and phone', 'TIN 000-000-000 · 0917 000 0000')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {toggle('showCashier', 'Cashier name', 'Who rang up the order')}
            {toggle('showOrderType', 'Dine-in or take-out', 'Order type')}
            {toggle('showShift', 'Shift name', 'For example PM shift')}
            {toggle('showVat', 'VAT lines', 'VATable, VAT and VAT-exempt')}
            {toggle('autoPrint', 'Print after every sale', 'Off: the cashier taps Print receipt')}
          </div>
          {text('thanks', 'Thank-you line', 'Salamat po! Come again.')}
          {text('note', 'Extra note (optional)', 'This is not an official receipt.')}
          <div className="row" role="group" aria-label="Paper size">
            <span className="muted small">Paper</span>
            {(['80', '58'] as const).map((p) => <button key={p} className={'pill' + (r.paper === p ? ' on' : '')} aria-pressed={r.paper === p} onClick={() => save({ paper: p })}>{p} mm</button>)}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' }}>
          <span className="muted small">Preview · {r.paper} mm</span>
          <ReceiptBody sale={{ ...SAMPLE_SALE, at: Date.now() }} settings={s} shiftName="PM shift" />
        </div>
      </div>
      {printing && createPortal(<ReceiptBody sale={{ ...SAMPLE_SALE, at: Date.now() }} settings={s} shiftName="PM shift" printable />, document.body)}
    </section>
  );
}

/** The principals this store serves (iQOR today, others later): join with an invite code, consent, end a link. */
function PrincipalsPanel() {
  const s = useSettings();
  const me = useUser();
  const toast = useToast();
  const links = linksOf(s);
  const [code, setCode] = useState('');
  const [offer, setOffer] = useState<PrincipalProfile | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const [maker, setMaker] = useState(false);
  const saveLinks = (principals: typeof links) => db.settings.put({ ...s, principals });
  const check = () => { try { setOffer(parseInvite(code)); } catch (e) { toast({ text: (e as Error).message, bad: true }); } };
  const agree = async () => {
    if (!offer) return;
    await saveLinks(join(links, offer, me?.name));
    toast({ text: `${s.outlet} is now managed by ${offer.name}` });
    setOffer(null); setCode('');
  };
  const setEmail = (key: string, email: string) => saveLinks(links.map((l) => (l.key === key ? { ...l, reportEmail: email || undefined } : l)));
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, gridColumn: '1 / -1' }}>
      <h2 style={{ fontSize: 20 }}>Principals</h2>
      <span className="muted small">The companies this store serves. Each one sees only what it was given consent for. Today iQOR; more principals join with their own invite code, no app update needed.</span>
      {links.map((l) => (
        <div key={l.key} style={{ padding: '10px 12px', borderRadius: 14, background: 'var(--tile)', display: 'flex', flexDirection: 'column', gap: 6, opacity: l.status === 'ended' ? 0.6 : 1 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong style={{ fontSize: 17 }}>{l.name}</strong>
            <span className={'chip ' + (l.status === 'managed' ? 'ok' : '')}>{l.status === 'managed' ? 'Managed' : 'Link ended'}</span>
          </div>
          <span className="muted small">Shares: {l.shares.map((x) => SHARE_TEXT[x]).join(' · ')}</span>
          <span className="muted small">{l.joinedAt ? `Consent by ${l.joinedBy ?? 'owner'} on ${new Date(l.joinedAt).toLocaleDateString('en-PH', { dateStyle: 'medium' })} · terms v${l.termsVersion}` : 'Set up before consent was recorded · join again with the code to record it'}{l.endedAt ? ` · ended ${new Date(l.endedAt).toLocaleDateString('en-PH', { dateStyle: 'medium' })}` : ''}</span>
          {l.status === 'managed' && <div className="row" style={{ alignItems: 'flex-end' }}>
            <label className="f grow">Daily report email<input className="fld" type="email" inputMode="email" placeholder="name@company.com" defaultValue={l.reportEmail ?? ''} onBlur={(e) => setEmail(l.key, e.target.value.trim())} /></label>
            {ending === l.key
              ? <><button className="btn" onClick={() => setEnding(null)}>Keep</button><button className="btn" style={{ background: 'rgba(220,60,60,.35)' }} onClick={async () => { await saveLinks(endLink(links, l.key, me?.name)); setEnding(null); toast({ text: `Link with ${l.name} ended. Nothing more is shared.` }); }}>End link</button></>
              : <button className="btn ghost" onClick={() => setEnding(l.key)}>End link…</button>}
          </div>}
        </div>
      ))}
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="f grow">Join a principal with an invite code<input className="fld" placeholder="For example IQOR-PH" value={code} onChange={(e) => { setCode(e.target.value); setOffer(null); }} /></label>
        <button className="btn primary" disabled={!code.trim()} onClick={check}>Check code</button>
      </div>
      {offer && (
        <div style={{ padding: 14, borderRadius: 14, border: '1px solid var(--a)', background: 'var(--chipbg)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <strong style={{ fontSize: 17 }}>{offer.name} wants to manage {s.outlet}</strong>
          <span>They will see:</span>
          <ul style={{ margin: 0, paddingLeft: 20 }}>{offer.shares.map((x) => <li key={x}>{SHARE_TEXT[x]}</li>)}</ul>
          <span className="muted small">Nothing else is shared. You can end the link at any time in Settings. Terms version {offer.termsVersion}.</span>
          <div className="row">
            <button className="btn grow" onClick={() => setOffer(null)}>Not now</button>
            <button className="btn primary grow" onClick={agree}>I agree for {s.outlet}</button>
          </div>
        </div>
      )}
      <button className="btn ghost" style={{ alignSelf: 'flex-start' }} aria-expanded={maker} onClick={() => setMaker(!maker)}>{maker ? 'Hide' : 'For principals:'} make an invite code</button>
      {maker && <InviteMaker />}
      {activeLinks(links).length === 0 && <span className="chip warn" style={{ alignSelf: 'flex-start' }}>No principal manages this store right now.</span>}
    </section>
  );
}

/** For a principal's admin: build the invite code their concessionaires type in. */
function InviteMaker() {
  const toast = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [shares, setShares] = useState<Share[]>(['sales', 'menu']);
  const key = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const code = name.trim() && shares.length ? makeInvite({ key, name: name.trim(), reportEmail: email.trim() || undefined, shares, termsVersion: 1 }) : '';
  return (
    <div style={{ padding: 12, borderRadius: 14, background: 'var(--tile)', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row">
        <label className="f grow">Principal name<input className="fld" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="f grow">Report email<input className="fld" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        {(Object.keys(SHARE_TEXT) as Share[]).map((x) => (
          <label key={x} className="row" style={{ gap: 8 }}><input type="checkbox" style={{ width: 20, height: 20 }} checked={shares.includes(x)} onChange={(e) => setShares(e.target.checked ? [...shares, x] : shares.filter((y) => y !== x))} />{SHARE_TEXT[x]}</label>
        ))}
      </div>
      {code && <div className="row"><code className="grow" style={{ wordBreak: 'break-all', fontSize: 12, padding: 8, borderRadius: 8, background: 'rgba(0,0,0,.25)' }}>{code}</code>
        <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(code); toast({ text: 'Invite code copied' }); } catch { toast({ text: 'Copy the code by hand', bad: true }); } }}>Copy</button></div>}
    </div>
  );
}

/** Fills this tablet with a month of made-up outlet data for demos, on its own outlet code. */
function DemoPanel() {
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const { loadDemo, DEMO_PINS } = await import('../demo');
      const r = await loadDemo();
      toast({ text: `Demo loaded: ${r.staff} staff, ${r.sales} sales over ${r.days} days. Supervisor PIN ${DEMO_PINS.supervisor}, staff ${DEMO_PINS.staff}.` });
      setTimeout(() => location.reload(), 2500);
    } catch (e) { toast({ text: 'Could not load the demo: ' + (e as Error).message, bad: true }); setBusy(false); }
  };
  return <>
    <h2 style={{ fontSize: 20, marginTop: 8 }}>Demo data</h2>
    <p className="muted small" style={{ margin: 0 }}>For showing the app: 26 staff with a month of roster and time in/out, three deliveries a night, sales on two drawers and the 12 PM leftovers. It replaces this tablet's data and switches sync to the demo outlet code (kusinaku-demo), so a real outlet is never touched. Sign in as Maria Santos or Ben Reyes (supervisor PIN 999999); everyone else uses 123456.</p>
    {!ask ? <button className="btn" onClick={() => setAsk(true)}>Load demo data…</button>
      : <div className="row"><button className="btn grow" disabled={busy} onClick={() => setAsk(false)}>Cancel</button><button className="btn primary grow" disabled={busy} onClick={go}>{busy ? 'Loading…' : "Replace this tablet's data with the demo"}</button></div>}
  </>;
}

/** Regular and special holidays: preloaded with the usual Philippine list, editable each year. */
export function HolidaysPanel() {
  const s = useSettings();
  const list = s.holidays ?? PH_HOLIDAYS;
  const years = [...new Set([...list.map((h) => h.date.slice(0, 4)), String(new Date().getFullYear())])].sort();
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Holiday['kind']>('regular-holiday');
  const save = (next: Holiday[]) => db.settings.put({ ...s, holidays: [...next].sort((a, b) => a.date.localeCompare(b.date)) });
  const shown = list.filter((h) => h.date.startsWith(year));
  const fmt = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 style={{ fontSize: 20 }}>Holidays</h2>
      <p className="muted small" style={{ margin: 0 }}>Hours worked on these dates are shown as regular or special holiday hours in the roster and attendance. The list starts with the usual Philippine holidays; check it against each year's proclamation. Eid dates are announced shortly before.</p>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{years.map((y) => <button key={y} className={'pill' + (y === year ? ' on' : '')} onClick={() => setYear(y)}>{y}</button>)}</div>
      <div className="scroll" style={{ maxHeight: 260 }}>
        <table className="small"><tbody>
          {shown.map((h) => (
            <tr key={h.date + h.name}><td style={{ whiteSpace: 'nowrap' }}>{fmt(h.date)}</td><td>{h.name}</td>
              <td><span className={'chip' + (h.kind === 'regular-holiday' ? ' warn' : '')}>{h.kind === 'regular-holiday' ? 'Regular' : 'Special'}</span></td>
              <td><button className="btn ghost" style={{ height: 32 }} onClick={() => save(list.filter((x) => x !== h))}>Remove</button></td></tr>
          ))}
          {!shown.length && <tr><td className="muted">No holidays for {year} yet.</td></tr>}
        </tbody></table>
      </div>
      <div className="row" style={{ gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label className="f" style={{ flex: '1 1 140px' }}>Date<input className="fld" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="f" style={{ flex: '2 1 160px' }}>Name<input className="fld" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. City fiesta" /></label>
        <label className="f" style={{ flex: '1 1 120px' }}>Kind<select className="fld" value={kind} onChange={(e) => setKind(e.target.value as Holiday['kind'])}><option value="regular-holiday">Regular</option><option value="special-holiday">Special</option></select></label>
        <button className="btn" disabled={!date || !name.trim()} onClick={() => { save([...list.filter((x) => x.date !== date), { date, name: name.trim(), kind }]); setYear(date.slice(0, 4)); setDate(''); setName(''); }}>Add</button>
      </div>
      {s.holidays && <button className="btn ghost" onClick={() => db.settings.put({ ...s, holidays: undefined })}>Go back to the usual list</button>}
    </section>
  );
}
