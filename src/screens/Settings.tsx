import { useState } from 'react';
import { db, resetAll, seedIfEmpty } from '../db';
import type { VatMode } from '../money';
import { useSettings, useToast } from '../ui';
import { ACCENTS, applyTheme, loadTheme, type Look } from '../theme';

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
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, alignItems: 'start' }}>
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
          <h2 style={{ fontSize: 20 }}>Meal stubs and devices</h2>
          <label className="f">Stub colors (comma separated, set by iQOR)<input className="fld" defaultValue={s.stubColors.join(', ')} onBlur={(e) => save({ stubColors: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
          <p className="muted small" style={{ margin: 0 }}>Receipts print on 80 mm paper through the browser's print dialog. The cash drawer is cabled to the printer, so it opens when the printer is set to kick the drawer on each print. Direct Bluetooth printing comes in a later build.</p>
          <h2 style={{ fontSize: 20, marginTop: 8 }}>Prototype data</h2>
          <p className="muted small" style={{ margin: 0 }}>Everything is stored on this tablet only and works offline. Resetting deletes all sales, stock and menus, and reloads the item catalog from the utak export (stock starts at zero).</p>
          {!confirm ? <button className="btn" onClick={() => setConfirm(true)}>Reset prototype data…</button>
            : <div className="row"><button className="btn grow" onClick={() => setConfirm(false)}>Cancel</button><button className="btn grow" style={{ background: 'rgba(220,60,60,.35)' }} onClick={async () => { await resetAll(); await seedIfEmpty(); setConfirm(false); toast({ text: 'Prototype data reset' }); }}>Delete and reload the utak catalog</button></div>}
        </section>
        <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, gridColumn: '1 / -1' }}>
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
