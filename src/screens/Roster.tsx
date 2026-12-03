import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { clearRosterDay, copyDayTo, copyFourWeeksBack, copyPersonTo, copyWeekTo, copyWeekToWeek, mondayOf, rosterRange, setRosterDay, type CopyMode } from '../attendance';
import { addDays, db, today, type RosterDay, type User } from '../db';
import { DEFAULT_SHIFTS, describeShift, fmtTime, lengthMin, toMin } from '../shifts';
import { Avatar, useSettings, useToast } from '../ui';
import { roleName as ROLE_LABEL } from '../auth';
import { kindOfDay, rulesOf } from '../attendance';
import { businessHours } from '../shifts';
import { holidayOn, PH_HOLIDAYS } from '../holidays';
import { blockSpan, planSplit, type HourSplit } from '../timecalc';
import { HoursTable, hm } from './HoursTable';
import { moveTo, saveOrder, SORT_LABEL, sortStaff, type StaffSort } from '../staffOrder';

/** "7:00 PM–6:00 AM +1": an end at or before the start is the next day. */
export const span = (b: { start: string; end: string }) => `${fmtTime(b.start)}–${fmtTime(b.end)}${toMin(b.end) <= toMin(b.start) ? ' +1' : ''}`;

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
  const all = useLiveQuery(() => db.users.filter((u) => u.active).toArray(), []) ?? [];
  const plans = useLiveQuery(() => (days.length ? rosterRange(days[0], days[days.length - 1]) : Promise.resolve([] as RosterDay[])), [days.join()]) ?? [];
  const byKey = new Map(plans.map((p) => [`${p.day}|${p.userUid}`, p]));
  const sort: StaffSort = s.rosterSort ?? 'custom';
  const hrs0 = businessHours(shifts, s.dayStartsWith);
  const users = sortStaff(all, sort, plans, hrs0.startHour);
  const setSort = (v: StaffSort) => db.settings.put({ ...s, rosterSort: v });
  // Dragging a row by its ⠿ handle: from and over are row numbers in the list as shown.
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const dropAt = async (from: number, to: number) => {
    if (from === to) return;
    await saveOrder(moveTo(users, from, to));
    if (sort !== 'custom') await setSort('custom');
  };
  const rowAt = (x: number, y: number) => { const el = document.elementFromPoint(x, y)?.closest('[data-row]'); return el ? Number(el.getAttribute('data-row')) : null; };
  const dragProps = (i: number) => ({
    onPointerDown: (e: React.PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag({ from: i, over: i }); },
    onPointerMove: (e: React.PointerEvent) => { if (!drag) return; const r = rowAt(e.clientX, e.clientY); if (r !== null && r !== drag.over) setDrag({ ...drag, over: r }); },
    onPointerUp: () => { if (drag) dropAt(drag.from, drag.over); setDrag(null); },
    onPointerCancel: () => setDrag(null),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); dropAt(i, i - 1); } if (e.key === 'ArrowDown' && i < users.length - 1) { e.preventDefault(); dropAt(i, i + 1); } },
  });
  const [edit, setEdit] = useState<{ user: User; day: string } | null>(null);
  const [copyFrom, setCopyFrom] = useState<string | null>(null);
  const [copyRow, setCopyRow] = useState<User | null>(null);
  // A copied cell: while set, tapping cells pastes it instead of opening the editor.
  const [clip, setClip] = useState<{ from: string; kind: RosterDay['kind']; blocks: RosterDay['blocks'] } | null>(null);
  const [pasted, setPasted] = useState(0);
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
  const hrs = businessHours(shifts, s.dayStartsWith);
  const holidays = s.holidays ?? PH_HOLIDAYS;
  const splitOf = (r?: RosterDay): HourSplit | null => (r?.kind === 'work' ? planSplit(r.blocks.map((b) => blockSpan(r.day, b, hrs.startHour, hrs.closeHour)), rulesOf(s), kindOfDay(s)) : null);
  const monthTotals = (u: User) => {
    const t = { regular: 0, ot: 0, night: 0, nightOt: 0, brk: 0, rh: 0, sh: 0 };
    for (const d of days) { const sp = splitOf(byKey.get(`${d}|${u.uid}`)); if (!sp) continue;
      t.regular += sp.total.regular; t.ot += sp.total.ot; t.night += sp.total.night; t.nightOt += sp.total.nightOt; t.brk += sp.breakMin;
      const sum = (b?: { regular: number; ot: number; night: number; nightOt: number }) => (b ? b.regular + b.ot + b.night + b.nightOt : 0);
      t.rh += sum(sp.byKind['regular-holiday']); t.sh += sum(sp.byKind['special-holiday']); }
    return t;
  };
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
        <button className="btn primary" onClick={() => setCopyFrom(base)} title="Tap a person's name to copy their row to other staff">Copy a day or week…</button>
        <button className="btn" onClick={copy}>Copy from 4 weeks before</button>
      </div>
      <div className="row small" style={{ flexWrap: 'wrap', gap: 10 }}>
        {shifts.map((sh, i) => <span key={sh.id} className="row" style={{ gap: 6 }}><b style={{ padding: '2px 8px', borderRadius: 6, background: SHIFT_COLORS[i % 4], color: '#fff' }}>{sh.name.slice(0, 1).toUpperCase()}</b>{sh.name} {describeShift(sh)}</span>)}
        <span className="row" style={{ gap: 6 }}><b style={{ padding: '2px 8px', borderRadius: 6, background: '#5C5F66', color: '#fff' }}>C</b>Custom time</span>
        <span className="row" style={{ gap: 6 }}><b style={{ padding: '2px 8px', borderRadius: 6, background: '#7048E8', color: '#fff' }}>S</b>Split shift</span>
        <span className="row" style={{ gap: 6 }}><b style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(255,255,255,.12)' }}>R</b>Rest</span>
        <span className="row" style={{ gap: 6 }}><b style={{ padding: '2px 8px', borderRadius: 6, background: '#E67700', color: '#fff' }}>L</b>Leave</span>
        <span className="row" style={{ gap: 6 }}><b style={{ padding: '0 5px', borderRadius: 4, background: '#E03131', color: '#fff', fontSize: 10 }}>RH</b>Regular holiday</span>
        <span className="row" style={{ gap: 6 }}><b style={{ padding: '0 5px', borderRadius: 4, background: '#E67700', color: '#fff', fontSize: 10 }}>SH</b>Special holiday</span>
        <span className="muted" style={{ marginLeft: 'auto' }}>Drag ⠿ to move a person · tap a cell › Copy this cell to paste it into other cells · tap a name to copy that row · tap a date to copy that day or week</span>
      </div>
      {clip && (
        <div className="glass row" role="status" style={{ padding: '10px 14px', gap: 12, borderRadius: 16, border: '1px solid var(--a)' }}>
          <span className="grow" style={{ fontSize: 16 }}><strong>Pasting {clip.kind === 'work' ? clip.blocks.map(span).join(' + ') : clip.kind === 'rest' ? 'Rest day' : 'Leave'}</strong> (copied from {clip.from}). Tap any cells to paste it there.{pasted ? ` Pasted ${pasted}.` : ''}</span>
          <button className="btn primary" onClick={() => { setClip(null); setPasted(0); }}>Done</button>
        </div>
      )}
      <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className="muted">Order rows by</span>
        {(Object.keys(SORT_LABEL) as StaffSort[]).map((k) => <button key={k} className={'pill' + (sort === k ? ' on' : '')} aria-pressed={sort === k} onClick={() => setSort(k)}>{SORT_LABEL[k]}</button>)}
        {sort !== 'custom' && <button className="btn ghost" style={{ height: 36 }} onClick={async () => { await saveOrder(users); await setSort('custom'); toast({ text: 'Saved this order as your own. Drag ⠿ to fine-tune it.' }); }}>Keep this order</button>}
      </div>
      <section className="glass scroll" style={{ padding: 12, flex: 1, userSelect: drag ? 'none' : undefined }}>
        {!users.length && <p className="muted" style={{ textAlign: 'center' }}>No staff yet. Add staff in Staff › People and pay.</p>}
        {users.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: `24px 58px 150px repeat(${days.length}, minmax(26px, 1fr))`, gap: 3, alignItems: 'center', fontSize: 12 }}>
            <span />
            <button className="muted" onClick={() => setSort('id')} style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', fontWeight: 700, fontSize: 12, color: sort === 'id' ? 'var(--a2)' : undefined }} title="Sort by employee ID">ID{sort === 'id' ? ' ▲' : ''}</button>
            <button className="muted" onClick={() => setSort('name')} style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', fontWeight: 700, fontSize: 12, color: sort === 'name' ? 'var(--a2)' : undefined }} title="Sort by name">Name{sort === 'name' ? ' ▲' : ''}</button>
            {days.map((d) => { const wd = new Date(d + 'T12:00:00').getDay(); const hol = holidayOn(d, holidays); return <button key={d} onClick={() => setCopyFrom(d)} title={(hol ? `${hol.name} (${hol.kind === 'regular-holiday' ? 'regular holiday' : 'special holiday'}) · ` : '') + 'Copy this day or its week'} aria-label={`Copy ${d}${hol ? ', ' + hol.name : ''}`} style={{ background: 'none', border: 0, padding: '2px 0', cursor: 'pointer', textAlign: 'center', fontWeight: 700, fontSize: 12, color: wd === 0 || wd === 6 ? 'var(--a2)' : 'var(--mut)', outline: d === base ? '2px solid var(--a)' : undefined, outlineOffset: -2, borderRadius: 6 }}>{Number(d.slice(8))}<br />{'SMTWTFS'[wd]}{hol && <><br /><span style={{ fontSize: 9, fontWeight: 800, padding: '0 3px', borderRadius: 4, background: hol.kind === 'regular-holiday' ? '#E03131' : '#E67700', color: '#fff' }}>{hol.kind === 'regular-holiday' ? 'RH' : 'SH'}</span></>}</button>; })}
            {users.map((u, i) => (
              <RowFrag key={u.id} u={u} row={i} handle={dragProps(i)} drop={drag && drag.over === i && drag.from !== i ? (drag.over < drag.from ? 'above' : 'below') : drag?.from === i ? 'moving' : undefined} days={days} byKey={byKey} short={short} color={color} onEdit={async (day) => {
                if (!clip) return setEdit({ user: u, day });
                await setRosterDay(day, u.uid!, clip.kind, clip.blocks.map((b) => ({ ...b }))); setPasted((n) => n + 1);
              }} pasting={!!clip} onCopy={() => setCopyRow(u)} />
            ))}
            <span /><span /><span className="muted" style={{ paddingTop: 6 }}>Working</span>
            {days.map((d) => <span key={d} style={{ textAlign: 'center', fontWeight: 700 }}>{working(d) || ''}</span>)}
          </div>
        )}
        {users.length > 0 && (<>
          <h2 style={{ fontSize: 18, margin: '18px 0 6px' }}>Planned hours, {month}</h2>
          <table className="small">
            <thead><tr><th>ID</th><th>Name</th><th className="num">Regular</th><th className="num">OT</th><th className="num">Night</th><th className="num">Night OT</th><th className="num">Unpaid break</th><th className="num">On regular holidays</th><th className="num">On special holidays</th></tr></thead>
            <tbody>{users.map((u) => { const t = monthTotals(u); return (
              <tr key={u.id}><td className="muted">{u.empId ?? ''}</td><td>{u.name}</td><td className="num">{hm(t.regular)}</td><td className="num">{hm(t.ot)}</td><td className="num">{hm(t.night)}</td><td className="num">{hm(t.nightOt)}</td><td className="num">{hm(t.brk)}</td><td className="num">{hm(t.rh)}</td><td className="num">{hm(t.sh)}</td></tr>
            ); })}</tbody>
          </table>
          <p className="muted small" style={{ margin: '6px 0 0' }}>Night is 10 PM to 6 AM. OT is paid time past 8 hours in a day. Holiday hours are counted on the calendar date they fall on. Pay for these hours is in Staff › Payroll.</p>
        </>)}
      </section>
      {warnings.length > 0 && <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>{warnings.map((w) => <span key={w} className="chip warn" style={{ fontSize: 13, padding: '6px 12px' }}>{w}</span>)}</div>}
      {copyRow && <CopyRowDialog user={copyRow} users={users} month={days} onClose={() => setCopyRow(null)} />}
      {copyFrom && <CopyDialog from={copyFrom} staff={users.length} onClose={() => setCopyFrom(null)} />}
      {edit && <DayEditor user={edit.user} day={edit.day} current={byKey.get(`${edit.day}|${edit.user.uid}`)} onClose={() => setEdit(null)}
        onCopyCell={(c) => { setClip({ from: `${edit.user.name.split(' ')[0]}, ${new Date(edit.day + 'T12:00:00').toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}`, ...c }); setPasted(0); setEdit(null); }} />}
    </>
  );
}

function RowFrag({ u, row, handle, drop, days, byKey, short, color, onEdit, onCopy, pasting }: { u: User; row: number; handle: React.HTMLAttributes<HTMLElement>; drop?: 'above' | 'below' | 'moving'; days: string[]; byKey: Map<string, RosterDay>; short: (r?: RosterDay) => string; color: (r?: RosterDay) => string; onEdit: (day: string) => void; onCopy: () => void; pasting?: boolean }) {
  const line = drop === 'above' ? { boxShadow: '0 -3px 0 var(--a)' } : drop === 'below' ? { boxShadow: '0 3px 0 var(--a)' } : drop === 'moving' ? { opacity: 0.5 } : {};
  return (
    <>
      <span data-row={row} role="button" tabIndex={0} aria-label={`Move ${u.name} (drag, or use the up and down arrow keys)`} title="Drag to move" {...handle}
        style={{ touchAction: 'none', cursor: 'grab', textAlign: 'center', fontSize: 18, lineHeight: '34px', color: 'var(--mut)', ...line }}>⠿</span>
      <span data-row={row} className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', ...line }}>{u.empId ?? ''}</span>
      <button data-row={row} className="row" onClick={onCopy} title={`Copy ${u.name}'s schedule to other staff`} aria-label={`Copy ${u.name}'s schedule to other staff`} style={{ ...line, gap: 8, minWidth: 0, background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer', textAlign: 'left' }}><Avatar name={u.name} photo={u.photo} size={28} /><strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name}</strong><span aria-hidden="true" className="muted" style={{ marginLeft: 'auto', fontSize: 14 }}>⧉</span></button>
      {days.map((d) => {
        const r = byKey.get(`${d}|${u.uid}`);
        return (
          <button key={d} data-row={row} onClick={() => onEdit(d)} aria-label={`${u.name}, ${d}: ${r ? (r.kind === 'work' ? r.blocks.map(span).join(' and ') : r.kind) : 'not set'}`}
            title={r?.kind === 'work' ? r.blocks.map(span).join(', ') + ' · ' + hoursText(r) : r?.kind}
            style={{ ...line, width: "100%", height: 34, borderRadius: 8, border: 0, padding: 0, cursor: pasting ? 'copy' : 'pointer', outline: pasting ? '1px dashed var(--a)' : undefined, outlineOffset: -1, fontWeight: 800, fontSize: 13, color: r && r.kind !== 'rest' ? '#fff' : 'var(--mut)', background: color(r) }}>{short(r)}</button>
        );
      })}
    </>
  );
}

/** Set one person's day: a shift, custom or split times, rest or leave. */
function DayEditor({ user, day, current, onClose, onCopyCell }: { user: User; day: string; current?: RosterDay; onClose: () => void; onCopyCell?: (c: { kind: RosterDay['kind']; blocks: RosterDay['blocks'] }) => void }) {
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
  const hrs = businessHours(shifts, s.dayStartsWith);
  const valid = blocks.every((x) => x.start && x.end && x.start !== x.end);
  const split = valid ? planSplit(blocks.map((b) => blockSpan(day, b, hrs.startHour, hrs.closeHour)), rulesOf(s), kindOfDay(s)) : null;
  const hol = holidayOn(day, s.holidays ?? PH_HOLIDAYS);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={`Roster for ${user.name}`}>
      <div className="glass" style={{ width: 520, maxHeight: 'calc(100vh - 32px)', overflow: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="row" style={{ gap: 12 }}><Avatar name={user.name} photo={user.photo} size={48} /><div className="grow"><h2 style={{ fontSize: 22 }}>{user.name}</h2><div className="muted">{new Date(day + 'T12:00:00').toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric' })}{' · '}<span className={'chip' + (hol ? ' warn' : '')}>{hol ? `${hol.kind === 'regular-holiday' ? 'Regular holiday' : 'Special holiday'}: ${hol.name}` : 'Regular day'}</span></div></div></div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {shifts.map((sh) => <button key={sh.id} className="btn" onClick={() => save('work', [{ start: sh.start, end: sh.end, shift: sh.id }])}>{sh.name}<span className="muted small" style={{ marginLeft: 6 }}>{(lengthMin(sh) / 60).toFixed(1).replace(/\.0$/, '')} h</span></button>)}
          <button className="btn" onClick={() => save('rest')}>Rest day</button>
          <button className="btn" onClick={() => save('leave')}>Leave</button>
          {current && <button className="btn ghost" onClick={async () => { await clearRosterDay(day, user.uid!); onClose(); }}>Clear</button>}
          {current && onCopyCell && <button className="btn" onClick={() => onCopyCell({ kind: current.kind, blocks: current.kind === 'work' ? current.blocks : [] })} title="Copy this cell, then tap other cells to paste it">⧉ Copy this cell</button>}
        </div>
        <strong>Or set the exact times (add a block for a split shift)</strong>
        {blocks.map((b, i) => (
          <div key={i} className="row" style={{ alignItems: 'flex-end' }}>
            <label className="f grow">Block {i + 1} starts<input className="fld" type="time" value={b.start} onChange={(e) => setBlocks(blocks.map((x, j) => (j === i ? { ...x, start: e.target.value, shift: undefined } : x)))} /></label>
            <label className="f grow">Ends{b.start && b.end && toMin(b.end) <= toMin(b.start) ? <span className="chip" style={{ marginLeft: 6 }}>+1 next day</span> : null}<input className="fld" type="time" value={b.end} onChange={(e) => setBlocks(blocks.map((x, j) => (j === i ? { ...x, end: e.target.value, shift: undefined } : x)))} /></label>
            {blocks.length > 1 && <button className="btn ghost" onClick={() => setBlocks(blocks.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
        <div className="row">
          <button className="btn" onClick={() => setBlocks([...blocks, { start: '11:00', end: '17:30' }])}>+ Add a block</button>
          <span className="muted small grow">Total {(total / 60).toFixed(1).replace(/\.0$/, '')} h scheduled{total > 480 + 60 ? ' · over 8 paid hours is rostered overtime (already approved)' : ''}</span>
        </div>
        {split && <HoursTable split={split} compact />}
        <div className="row">
          <button className="btn grow" onClick={onClose}>Cancel</button>
          <button className="btn primary grow" onClick={() => save('work')}>Save times</button>
        </div>
      </div>
    </div>
  );
}

const nice = (d: string, long = false) => new Date(d + 'T12:00:00').toLocaleDateString('en-PH', long ? { weekday: 'long', month: 'long', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' });

/**
 * Copy one day to the days after it, or its whole week (Monday to Sunday) to the next weeks.
 * Only staff who are active now are copied.
 */
function CopyDialog({ from: start, staff, onClose }: { from: string; staff: number; onClose: () => void }) {
  const toast = useToast();
  const [from, setFrom] = useState(start);
  const [what, setWhat] = useState<'day' | 'week'>('day');
  const monday = mondayOf(from), sunday = addDays(monday, 6);
  const [until, setUntil] = useState(addDays(from, 1));
  const [one, setOne] = useState<string | null>(null); // a single chosen date instead of a run of days
  const [weeks, setWeeks] = useState(1);
  const [weekOf, setWeekOf] = useState<string | null>(null); // a chosen week instead of the next N weeks
  const toMonday = weekOf ? mondayOf(weekOf) : null;
  const [mode, setMode] = useState<CopyMode>('fill');
  const dayTargets = one ? (one !== from ? [one] : []) : (() => { const out: string[] = []; for (let d = addDays(from, 1); d <= until && out.length < 62; d = addDays(d, 1)) out.push(d); return out; })();
  const weekOk = !toMonday || toMonday !== monday;
  const summary = what === 'day'
    ? (one && one === from ? 'Pick a different date' : dayTargets.length === 1 ? `Copy ${nice(from)} to ${nice(dayTargets[0])}` : dayTargets.length ? `Copy ${nice(from)} to ${dayTargets.length} days, ${nice(dayTargets[0])} to ${nice(dayTargets[dayTargets.length - 1])}` : 'Pick a later day')
    : toMonday ? (weekOk ? `Copy the week of ${nice(monday)} to the week of ${nice(toMonday)} (${nice(toMonday)} to ${nice(addDays(toMonday, 6))})` : 'Pick a different week')
    : `Copy the week of ${nice(monday)} to the next ${weeks === 1 ? 'week' : weeks + ' weeks'} (${nice(addDays(monday, 7))} to ${nice(addDays(sunday, 7 * weeks))})`;
  const run = async () => {
    const r = what === 'day' ? await copyDayTo(from, dayTargets, mode) : toMonday ? await copyWeekToWeek(monday, toMonday, mode) : await copyWeekTo(monday, weeks, mode);
    toast({ text: `Copied ${r.copied} day${r.copied === 1 ? '' : 's'}${r.kept ? `, kept ${r.kept} already set` : ''}${r.cleared ? `, cleared ${r.cleared}` : ''}. Check and adjust.` });
    onClose();
  };
  const pick = (on: boolean) => ({ textAlign: 'left' as const, padding: '10px 12px', borderRadius: 14, background: on ? 'var(--chipbg)' : 'var(--tile)', border: '1px solid ' + (on ? 'var(--a)' : 'var(--line)') });
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Copy roster">
      <div className="glass" style={{ width: 560, maxHeight: 'calc(100vh - 32px)', overflow: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 style={{ fontSize: 22 }}>Copy the roster</h2>
        <label className="f">Copy from<input className="fld" type="date" value={from} onChange={(e) => { if (!e.target.value) return; setFrom(e.target.value); if (until <= e.target.value) setUntil(addDays(e.target.value, 1)); }} /></label>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button aria-pressed={what === 'day'} style={pick(what === 'day')} onClick={() => setWhat('day')}><strong>This day</strong><div className="muted small">{nice(from, true)}</div></button>
          <button aria-pressed={what === 'week'} style={pick(what === 'week')} onClick={() => setWhat('week')}><strong>This whole week</strong><div className="muted small">{nice(monday)} to {nice(sunday)}</div></button>
        </div>
        {what === 'day' ? (<>
          <strong>To</strong>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button className={'pill' + (!one && until === addDays(from, 1) ? ' on' : '')} onClick={() => { setOne(null); setUntil(addDays(from, 1)); }}>The next day</button>
            {sunday > from && <button className={'pill' + (!one && until === sunday && sunday !== addDays(from, 1) ? ' on' : '')} onClick={() => { setOne(null); setUntil(sunday); }}>Every day to Sunday</button>}
            <button className={'pill' + (!one && until === addDays(from, 7) ? ' on' : '')} onClick={() => { setOne(null); setUntil(addDays(from, 7)); }}>The next 7 days</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label className="f">Only on this date<input className="fld" type="date" value={one ?? ''} onChange={(e) => setOne(e.target.value || null)} style={one ? { borderColor: 'var(--a)' } : undefined} /></label>
            <label className="f">Or every day until<input className="fld" type="date" min={addDays(from, 1)} value={one ? '' : until} onChange={(e) => { if (!e.target.value) return; setOne(null); setUntil(e.target.value); }} /></label>
          </div>
        </>) : (<>
          <strong>To the next</strong>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {[1, 2, 3, 4].map((n) => <button key={n} className={'pill' + (!weekOf && weeks === n ? ' on' : '')} onClick={() => { setWeekOf(null); setWeeks(n); }}>{n === 1 ? '1 week' : `${n} weeks`}</button>)}
          </div>
          <label className="f">Or to the week of this date<input className="fld" type="date" value={weekOf ?? ''} onChange={(e) => setWeekOf(e.target.value || null)} style={weekOf ? { borderColor: 'var(--a)' } : undefined} /></label>
          {toMonday && <span className="muted small">That week runs {nice(toMonday)} to {nice(addDays(toMonday, 6))}.</span>}
        </>)}
        <strong>Days that already have a plan</strong>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button aria-pressed={mode === 'fill'} style={pick(mode === 'fill')} onClick={() => setMode('fill')}><strong>Keep them</strong><div className="muted small">Only fill empty days</div></button>
          <button aria-pressed={mode === 'replace'} style={pick(mode === 'replace')} onClick={() => setMode('replace')}><strong>Replace them</strong><div className="muted small">Make them the same as the copy</div></button>
        </div>
        <p style={{ margin: 0, fontWeight: 600 }}>{summary}.</p>
        <p className="muted small" style={{ margin: 0 }}>Copies for the {staff} current staff. People who have left are not copied.</p>
        <div className="row">
          <button className="btn grow" onClick={onClose}>Cancel</button>
          <button className="btn primary grow" disabled={what === 'day' ? !dayTargets.length : !weekOk} onClick={run}>Copy</button>
        </div>
      </div>
    </div>
  );
}

/** Copy one person's row (their days in a date range) onto other staff, e.g. the next rows down. */
function CopyRowDialog({ user, users, month, onClose }: { user: User; users: User[]; month: string[]; onClose: () => void }) {
  const toast = useToast();
  const others = users.filter((u) => u.uid !== user.uid);
  const idx = users.findIndex((u) => u.uid === user.uid);
  const [to, setTo] = useState<Set<string>>(() => new Set(users[idx + 1] ? [users[idx + 1].uid!] : []));
  const [from, setFrom] = useState(month[0]);
  const [until, setUntil] = useState(month[month.length - 1]);
  const [mode, setMode] = useState<CopyMode>('fill');
  const days = (() => { const out: string[] = []; for (let d = from; d <= until && out.length < 93; d = addDays(d, 1)) out.push(d); return out; })();
  const flip = (uid: string) => setTo((cur) => { const n = new Set(cur); if (n.has(uid)) n.delete(uid); else n.add(uid); return n; });
  const sameRole = others.filter((u) => u.role === user.role).map((u) => u.uid!);
  const below = (n: number) => users.slice(idx + 1, idx + 1 + n).map((u) => u.uid!);
  const run = async () => {
    const r = await copyPersonTo(user.uid!, [...to], days, mode);
    toast({ text: `Copied ${r.copied} day${r.copied === 1 ? '' : 's'} to ${to.size} ${to.size === 1 ? 'person' : 'people'}${r.kept ? `, kept ${r.kept} already set` : ''}${r.cleared ? `, cleared ${r.cleared}` : ''}. Check and adjust.` });
    onClose();
  };
  const pick = (on: boolean) => ({ textAlign: 'left' as const, padding: '10px 12px', borderRadius: 14, background: on ? 'var(--chipbg)' : 'var(--tile)', border: '1px solid ' + (on ? 'var(--a)' : 'var(--line)') });
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={`Copy ${user.name}'s schedule`}>
      <div className="glass" style={{ width: 600, maxHeight: 'calc(100vh - 32px)', overflow: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="row" style={{ gap: 12 }}><Avatar name={user.name} photo={user.photo} size={48} /><div className="grow"><h2 style={{ fontSize: 22 }}>Copy {user.name.split(' ')[0]}'s schedule</h2><div className="muted small">Their shifts, rest days and leave go to the people you pick</div></div></div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label className="f">From<input className="fld" type="date" value={from} onChange={(e) => { if (!e.target.value) return; setFrom(e.target.value); if (until < e.target.value) setUntil(e.target.value); }} /></label>
          <label className="f">To<input className="fld" type="date" min={from} value={until} onChange={(e) => e.target.value && setUntil(e.target.value)} /></label>
        </div>
        <strong>Copy to</strong>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {idx + 1 < users.length && <button className="pill" onClick={() => setTo(new Set(below(1)))}>The next row</button>}
          {idx + 2 < users.length && <button className="pill" onClick={() => setTo(new Set(below(3)))}>The next 3 rows</button>}
          {sameRole.length > 0 && <button className="pill" onClick={() => setTo(new Set(sameRole))}>Everyone in {ROLE_LABEL(user.role)}</button>}
          <button className="pill" onClick={() => setTo(new Set())}>Clear</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 6, maxHeight: 220, overflow: 'auto' }}>
          {others.map((u) => (
            <button key={u.uid} aria-pressed={to.has(u.uid!)} onClick={() => flip(u.uid!)} className="row" style={{ ...pick(to.has(u.uid!)), gap: 8, padding: '6px 10px' }}>
              <Avatar name={u.name} photo={u.photo} size={26} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name}</span>
            </button>
          ))}
        </div>
        <strong>Days they already have a plan</strong>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button aria-pressed={mode === 'fill'} style={pick(mode === 'fill')} onClick={() => setMode('fill')}><strong>Keep them</strong><div className="muted small">Only fill empty days</div></button>
          <button aria-pressed={mode === 'replace'} style={pick(mode === 'replace')} onClick={() => setMode('replace')}><strong>Replace them</strong><div className="muted small">Make them the same as {user.name.split(' ')[0]}</div></button>
        </div>
        <p style={{ margin: 0, fontWeight: 600 }}>{to.size ? `Copy ${user.name.split(' ')[0]}'s ${days.length} day${days.length === 1 ? '' : 's'} (${nice(from)} to ${nice(until)}) to ${to.size} ${to.size === 1 ? 'person' : 'people'}.` : 'Pick who to copy to.'}</p>
        <div className="row">
          <button className="btn grow" onClick={onClose}>Cancel</button>
          <button className="btn primary grow" disabled={!to.size || !days.length} onClick={run}>Copy</button>
        </div>
      </div>
    </div>
  );
}
