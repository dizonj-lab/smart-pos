import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { clearRosterDay, copyFourWeeksBack, rosterRange, setRosterDay } from '../attendance';
import { db, today, type RosterDay, type User } from '../db';
import { DEFAULT_SHIFTS, describeShift, fmtTime, lengthMin, toMin } from '../shifts';
import { Avatar, useSettings, useToast } from '../ui';

const pad = (n: number) => String(n).padStart(2, '0');
const monthDays = (y: number, m: number) => Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => `${y}-${pad(m + 1)}-${pad(i + 1)}`);
const blockMin = (b: { start: string; end: string }) => ((toMin(b.end) - toMin(b.start) + 1440) % 1440) || 1440;
const hoursText = (r?: RosterDay) => (r?.kind === 'work' ? (r.blocks.reduce((a, b) => a + blockMin(b), 0) / 60).toFixed(1).replace(/\.0$/, '') + 'h' : '');

/**
 * Monthly roster: who works which shift each day. A day can be a shift from Settings, a custom time,
 * a split shift (two or more blocks), a rest day or leave. Staff follow it, and it is the baseline for pay.
 */
export default function Roster() {
  const s = useSettings();
  const toast = useToast();
  const shifts = s.shifts ?? DEFAULT_SHIFTS;
  const [base, setBase] = useState('');
  useEffect(() => { today().then(setBase); }, []);
  const [ym, setYm] = useState<[number, number] | null>(null);
  useEffect(() => { if (base && !ym) setYm([Number(base.slice(0, 4)), Number(base.slice(5, 7)) - 1]); }, [base]);
  const days = useMemo(() => (ym ? monthDays(ym[0], ym[1]) : []), [ym]);
  const users = useLiveQuery(() => db.users.filter((u) => u.active).sortBy('name'), []) ?? [];
  const plans = useLiveQuery(() => (days.length ? rosterRange(days[0], days[days.length - 1]) : Promise.resolve([] as RosterDay[])), [days.join()]) ?? [];
  const byKey = new Map(plans.map((p) => [`${p.day}|${p.userUid}`, p]));
  const [edit, setEdit] = useState<{ user: User; day: string } | null>(null);
  if (!ym) return null;

  const month = new Date(ym[0], ym[1], 1).toLocaleDateString('en-PH', { month: 'long', year: 'numeric' });
  const go = (n: number) => { const d = new Date(ym[0], ym[1] + n, 1); setYm([d.getFullYear(), d.getMonth()]); };
  const short = (r?: RosterDay) => {
    if (!r) return '';
    if (r.kind !== 'work') return r.kind === 'rest' ? 'R' : 'L';
    if (r.blocks.length > 1) return 'S'; // split
    const sh = shiftOf(r);
    return sh ? sh.name.slice(0, 1).toUpperCase() : 'C';
  };
  // A block counts as a shift when it was picked from one or has the same times.
  const shiftOf = (r: RosterDay) => { const b = r.blocks[0]; return b && shifts.find((x) => x.id === b.shift || (x.start === b.start && x.end === b.end)); };
  const SHIFT_COLORS = ['#3B5BDB', '#2F9E44', '#0C8599', '#C2255C'];
  const color = (r?: RosterDay) => { if (!r) return 'var(--tile)'; if (r.kind === 'rest') return 'rgba(255,255,255,.12)'; if (r.kind === 'leave') return '#E67700'; if (r.blocks.length > 1) return '#7048E8'; const sh = shiftOf(r); return sh ? SHIFT_COLORS[shifts.indexOf(sh) % 4] : '#5C5F66'; };
  const working = (day: string) => users.filter((u) => byKey.get(`${day}|${u.uid}`)?.kind === 'work').length;
  const streak = (u: User) => { let run = 0, max = 0; for (const d of days) { run = byKey.get(`${d}|${u.uid}`)?.kind === 'work' ? run + 1 : 0; max = Math.max(max, run); } return max; };
  const warnings = users.filter((u) => streak(u) >= 7).map((u) => `${u.name}: ${streak(u)} days in a row without a rest day`);
  const copy = async () => { await copyFourWeeksBack(days); toast({ text: 'Copied each day from the same weekday 4 weeks earlier. Check and adjust.' }); };

  return (
    <>
      <div className="head">
        <div className="grow"><div className="muted small">Staff follow it · it is the baseline for pay</div><h1 style={{ fontSize: 28 }}>Roster</h1></div>
        <div className="glass row" style={{ padding: 4, borderRadius: 14, gap: 4 }}>
          <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Previous month" onClick={() => go(-1)}>‹</button>
          <div style={{ minWidth: 150, textAlign: 'center', fontWeight: 600 }}>{month}</div>
          <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Next month" onClick={() => go(1)}>›</button>
        </div>
        <button className="btn" onClick={copy}>Copy from 4 weeks before</button>
      </div>
      <div className="row small" style={{ flexWrap: 'wrap', gap: 10 }}>
        {shifts.map((sh, i) => <span key={sh.id} className="row" style={{ gap: 6 }}><b style={{ padding: '2px 8px', borderRadius: 6, background: SHIFT_COLORS[i % 4], color: '#fff' }}>{sh.name.slice(0, 1).toUpperCase()}</b>{sh.name} {describeShift(sh)}</span>)}
        <span className="row" style={{ gap: 6 }}><b style={{ padding: '2px 8px', borderRadius: 6, background: '#5C5F66', color: '#fff' }}>C</b>Custom time</span>
        <span className="row" style={{ gap: 6 }}><b style={{ padding: '2px 8px', borderRadius: 6, background: '#7048E8', color: '#fff' }}>S</b>Split shift</span>
        <span className="row" style={{ gap: 6 }}><b style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(255,255,255,.12)' }}>R</b>Rest</span>
        <span className="row" style={{ gap: 6 }}><b style={{ padding: '2px 8px', borderRadius: 6, background: '#E67700', color: '#fff' }}>L</b>Leave</span>
      </div>
      <section className="glass scroll" style={{ padding: 12, flex: 1 }}>
        {!users.length && <p className="muted" style={{ textAlign: 'center' }}>No staff yet. Add staff in Settings › Staff and access.</p>}
        {users.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: `150px repeat(${days.length}, minmax(26px, 1fr))`, gap: 3, alignItems: 'center', fontSize: 12 }}>
            <span />
            {days.map((d) => { const wd = new Date(d + 'T12:00:00').getDay(); return <span key={d} style={{ textAlign: 'center', fontWeight: 700, color: wd === 0 || wd === 6 ? 'var(--a2)' : 'var(--mut)', outline: d === base ? '2px solid var(--a)' : undefined, outlineOffset: -2, borderRadius: 6 }}>{Number(d.slice(8))}<br />{'SMTWTFS'[wd]}</span>; })}
            {users.map((u) => (
              <RowFrag key={u.id} u={u} days={days} byKey={byKey} short={short} color={color} onEdit={(day) => setEdit({ user: u, day })} />
            ))}
            <span className="muted" style={{ paddingTop: 6 }}>Working</span>
            {days.map((d) => <span key={d} style={{ textAlign: 'center', fontWeight: 700 }}>{working(d) || ''}</span>)}
          </div>
        )}
      </section>
      {warnings.length > 0 && <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>{warnings.map((w) => <span key={w} className="chip warn" style={{ fontSize: 13, padding: '6px 12px' }}>{w}</span>)}</div>}
      {edit && <DayEditor user={edit.user} day={edit.day} current={byKey.get(`${edit.day}|${edit.user.uid}`)} onClose={() => setEdit(null)} />}
    </>
  );
}

function RowFrag({ u, days, byKey, short, color, onEdit }: { u: User; days: string[]; byKey: Map<string, RosterDay>; short: (r?: RosterDay) => string; color: (r?: RosterDay) => string; onEdit: (day: string) => void }) {
  return (
    <>
      <span className="row" style={{ gap: 8, minWidth: 0 }}><Avatar name={u.name} photo={u.photo} size={28} /><strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name}</strong></span>
      {days.map((d) => {
        const r = byKey.get(`${d}|${u.uid}`);
        return (
          <button key={d} onClick={() => onEdit(d)} aria-label={`${u.name}, ${d}: ${r ? (r.kind === 'work' ? r.blocks.map((b) => `${fmtTime(b.start)} to ${fmtTime(b.end)}`).join(' and ') : r.kind) : 'not set'}`}
            title={r?.kind === 'work' ? r.blocks.map((b) => `${fmtTime(b.start)}–${fmtTime(b.end)}`).join(', ') + ' · ' + hoursText(r) : r?.kind}
            style={{ width: "100%", height: 34, borderRadius: 8, border: 0, padding: 0, fontWeight: 800, fontSize: 13, color: r && r.kind !== 'rest' ? '#fff' : 'var(--mut)', background: color(r) }}>{short(r)}</button>
        );
      })}
    </>
  );
}

/** Set one person's day: a shift, custom or split times, rest or leave. */
function DayEditor({ user, day, current, onClose }: { user: User; day: string; current?: RosterDay; onClose: () => void }) {
  const s = useSettings();
  const toast = useToast();
  const shifts = s.shifts ?? DEFAULT_SHIFTS;
  const [blocks, setBlocks] = useState<RosterDay['blocks']>(current?.kind === 'work' ? current.blocks : [{ start: shifts[0]?.start ?? '19:00', end: shifts[0]?.end ?? '06:00', shift: shifts[0]?.id }]);
  const save = async (kind: RosterDay['kind'], b = blocks) => {
    if (kind === 'work' && b.some((x) => !x.start || !x.end || x.start === x.end)) return toast({ text: 'Each block needs a start and an end', bad: true });
    await setRosterDay(day, user.uid!, kind, b);
    toast({ text: `${user.name} · ${new Date(day + 'T12:00:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' })} saved` });
    onClose();
  };
  const total = blocks.reduce((a, b) => a + blockMin(b), 0);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={`Roster for ${user.name}`}>
      <div className="glass" style={{ width: 520, maxHeight: 'calc(100vh - 32px)', overflow: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="row" style={{ gap: 12 }}><Avatar name={user.name} photo={user.photo} size={48} /><div className="grow"><h2 style={{ fontSize: 22 }}>{user.name}</h2><div className="muted">{new Date(day + 'T12:00:00').toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric' })}</div></div></div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {shifts.map((sh) => <button key={sh.id} className="btn" onClick={() => save('work', [{ start: sh.start, end: sh.end, shift: sh.id }])}>{sh.name}<span className="muted small" style={{ marginLeft: 6 }}>{(lengthMin(sh) / 60).toFixed(1).replace(/\.0$/, '')} h</span></button>)}
          <button className="btn" onClick={() => save('rest')}>Rest day</button>
          <button className="btn" onClick={() => save('leave')}>Leave</button>
          {current && <button className="btn ghost" onClick={async () => { await clearRosterDay(day, user.uid!); onClose(); }}>Clear</button>}
        </div>
        <strong>Or set the exact times (add a block for a split shift)</strong>
        {blocks.map((b, i) => (
          <div key={i} className="row" style={{ alignItems: 'flex-end' }}>
            <label className="f grow">Block {i + 1} starts<input className="fld" type="time" value={b.start} onChange={(e) => setBlocks(blocks.map((x, j) => (j === i ? { ...x, start: e.target.value, shift: undefined } : x)))} /></label>
            <label className="f grow">Ends<input className="fld" type="time" value={b.end} onChange={(e) => setBlocks(blocks.map((x, j) => (j === i ? { ...x, end: e.target.value, shift: undefined } : x)))} /></label>
            {blocks.length > 1 && <button className="btn ghost" onClick={() => setBlocks(blocks.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
        <div className="row">
          <button className="btn" onClick={() => setBlocks([...blocks, { start: '11:00', end: '17:30' }])}>+ Add a block</button>
          <span className="muted small grow">Total {(total / 60).toFixed(1).replace(/\.0$/, '')} h scheduled{total > 480 + 60 ? ' · over 8 paid hours is rostered overtime (already approved)' : ''}</span>
        </div>
        <div className="row">
          <button className="btn grow" onClick={onClose}>Cancel</button>
          <button className="btn primary grow" onClick={() => save('work')}>Save times</button>
        </div>
      </div>
    </div>
  );
}
