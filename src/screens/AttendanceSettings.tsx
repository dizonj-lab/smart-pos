import { useState } from 'react';
import { currentPosition, rulesOf } from '../attendance';
import { db, DEVICE, type AttendanceRules } from '../db';
import { useSettings, useToast } from '../ui';

/** Settings › Staff and access: grace and late rules, and where and on which tablets staff may time in. */
export function AttendanceRulesPanel() {
  const s = useSettings();
  const toast = useToast();
  const r = rulesOf(s);
  const save = (patch: Partial<typeof s>) => db.settings.put({ ...s, ...patch });
  const setRule = (k: keyof AttendanceRules, v: string) => { const n = Math.max(0, Math.round(Number(v))); if (Number.isFinite(n)) save({ attRules: { ...r, [k]: n } }); };
  const place = s.punchPlace ?? { on: false, lat: 0, lon: 0, radiusM: 100, label: '' };
  const devs = s.punchDevices ?? { on: false, allowed: [] };
  const [locating, setLocating] = useState(false);
  const hereOk = devs.allowed.some((d) => d.id === DEVICE);
  const useHere = async () => {
    setLocating(true);
    try { const p = await currentPosition(); await save({ punchPlace: { ...place, lat: p.lat, lon: p.lon } }); toast({ text: 'Saved this tablet’s location as the outlet' }); }
    catch { toast({ text: window.isSecureContext ? 'Location was not allowed. Allow location for this app and try again.' : 'Location needs the HTTPS address (port 8093). Open the app there and try again.', bad: true }); }
    finally { setLocating(false); }
  };
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, gridColumn: '1 / -1' }}>
      <h2 style={{ fontSize: 20 }}>Attendance rules</h2>
      <div className="muted small">The roster is the baseline. Overtime on the roster is already approved. Breaks are unpaid.</div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <label className="f">Grace (minutes)<input className="fld" type="number" min={0} value={r.graceMin} onChange={(e) => setRule('graceMin', e.target.value)} /></label>
        <label className="f">Late is charged in steps of (minutes)<input className="fld" type="number" min={1} value={r.lateStepMin} onChange={(e) => setRule('lateStepMin', e.target.value)} /></label>
        <label className="f">Unpaid break per 4 hours (minutes)<input className="fld" type="number" min={0} value={r.breakMinPer4h} onChange={(e) => setRule('breakMinPer4h', e.target.value)} /></label>
      </div>
      <div className="muted small">Example: {r.graceMin + 1} minutes late is charged {Math.ceil((r.graceMin + 1) / Math.max(1, r.lateStepMin)) * Math.max(1, r.lateStepMin)} minutes. An 8-hour block has a {2 * r.breakMinPer4h}-minute break; a 5-hour block has {r.breakMinPer4h}.</div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label className="row"><input type="checkbox" checked={place.on} onChange={(e) => save({ punchPlace: { ...place, on: e.target.checked } })} />
            <span><strong>Time in only at the outlet</strong><div className="muted small">Checks the tablet’s location. Needs the HTTPS address.</div></span></label>
          <label className="f">Place name<input className="fld" value={place.label ?? ''} placeholder="e.g. Kusinaku iQOR Eastwood" onChange={(e) => save({ punchPlace: { ...place, label: e.target.value } })} /></label>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label className="f grow">Allowed distance (metres)<input className="fld" type="number" min={20} value={place.radiusM} onChange={(e) => save({ punchPlace: { ...place, radiusM: Math.max(20, Number(e.target.value) || 100) } })} /></label>
            <button className="btn" disabled={locating} onClick={useHere}>{locating ? 'Finding…' : 'Use this tablet’s location'}</button>
          </div>
          <div className="muted small">{place.lat || place.lon ? `Saved: ${place.lat.toFixed(5)}, ${place.lon.toFixed(5)}` : 'No location saved yet.'}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label className="row"><input type="checkbox" checked={devs.on} onChange={(e) => save({ punchDevices: { ...devs, on: e.target.checked } })} />
            <span><strong>Time in only on allowed tablets</strong><div className="muted small">Staff cannot time in from their own phones.</div></span></label>
          {devs.allowed.map((d) => (
            <div key={d.id} className="row" style={{ background: 'var(--tile)', borderRadius: 10, padding: '6px 10px' }}>
              <span className="grow">{d.name}{d.id === DEVICE ? ' (this tablet)' : ''}</span>
              <button className="btn ghost" style={{ height: 36 }} onClick={() => save({ punchDevices: { ...devs, allowed: devs.allowed.filter((x) => x.id !== d.id) } })}>Remove</button>
            </div>
          ))}
          {!hereOk && <button className="btn" onClick={() => { const name = prompt('Name this tablet', `Tablet ${devs.allowed.length + 1}`); if (name) save({ punchDevices: { ...devs, allowed: [...devs.allowed, { id: DEVICE, name }] } }); }}>Allow this tablet</button>}
          {devs.on && !devs.allowed.length && <div className="small" style={{ color: 'var(--warn)' }}>No tablet is allowed yet, so nobody can time in.</div>}
        </div>
      </div>
    </section>
  );
}
