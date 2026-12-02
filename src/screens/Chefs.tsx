import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { chefsNow } from '../attendance';
import { db, type DayMenu } from '../db';
import { Avatar } from '../ui';

/** Re-renders every minute, so "working now" follows the clock. */
function useMinute() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  return now;
}

/** Faces of the chefs on duty now, and the ones who should be but have not timed in. For the Kitchen and Register headers. */
export function ChefStrip() {
  const now = useMinute();
  const c = useLiveQuery(() => chefsNow(now), [now]);
  if (!c || (!c.on.length && !c.absent.length)) return null;
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }} aria-label="Chefs now">
      <span className="muted small">Chefs</span>
      {c.on.map((u) => (
        <span key={u.uid} className="row" title={`${u.name} · working`} style={{ gap: 5, padding: '2px 8px 2px 2px', borderRadius: 999, background: 'rgba(34,197,94,.18)', boxShadow: 'inset 0 0 0 1px rgba(34,197,94,.45)' }}>
          <Avatar name={u.name} photo={u.photo} size={26} /><span className="small" style={{ fontWeight: 600 }}>{u.name.split(' ')[0]}</span>
        </span>
      ))}
      {c.absent.map((u) => (
        <span key={u.uid} className="row" title={`${u.name} · absent`} style={{ gap: 5, padding: '2px 8px 2px 2px', borderRadius: 999, background: 'rgba(239,68,68,.16)', boxShadow: 'inset 0 0 0 1px rgba(239,68,68,.45)', opacity: 0.85 }}>
          <span style={{ filter: 'grayscale(1)' }}><Avatar name={u.name} photo={u.photo} size={26} /></span><span className="small">{u.name.split(' ')[0]} · absent</span>
        </span>
      ))}
    </div>
  );
}

/** A drop-down of the outlet's staff (kitchen first), for "Brought by". */
export function StaffSelect({ value, onChange, label = 'Brought by', width = 190 }: { value: string; onChange: (v: string) => void; label?: string; width?: number }) {
  const users = useLiveQuery(() => db.users.filter((u) => u.active).sortBy('name'), []) ?? [];
  const sorted = [...users.filter((u) => u.role === 'kitchen'), ...users.filter((u) => u.role !== 'kitchen')];
  return (
    <label className="f" style={{ width }}>{label}
      <select className="fld" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Pick a name…</option>
        {sorted.map((u) => <option key={u.uid} value={u.name}>{u.name}{u.role === 'kitchen' ? ' (kitchen)' : ''}</option>)}
      </select>
    </label>
  );
}

/** "Menu by": the chefs who planned a day's menu, with their photos. Tap to change. */
export function MenuChefs({ day, menu, canEdit }: { day: string; menu?: DayMenu; canEdit: boolean }) {
  const chefs = useLiveQuery(() => db.users.filter((u) => u.active && u.role === 'kitchen').sortBy('name'), []) ?? [];
  const all = useLiveQuery(() => db.users.toArray(), []) ?? [];
  const [edit, setEdit] = useState(false);
  const picked = menu?.chefUids ?? [];
  const toggle = async (uid: string) => {
    const next = picked.includes(uid) ? picked.filter((x) => x !== uid) : [...picked, uid];
    await db.menus.put({ ...(menu ?? { day, itemIds: [], carried: {} }), chefUids: next });
  };
  const shown = picked.map((u) => all.find((x) => x.uid === u)).filter((u): u is NonNullable<typeof u> => !!u);
  return (
    <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <span className="muted small">Menu by</span>
      {!edit && shown.map((u) => (
        <span key={u.uid} className="row" style={{ gap: 6, padding: '2px 10px 2px 2px', borderRadius: 999, background: 'var(--tile)' }}>
          <Avatar name={u.name} photo={u.photo} size={30} /><span className="small" style={{ fontWeight: 600 }}>{u.name}</span>
        </span>
      ))}
      {!edit && !shown.length && <span className="muted small">no chef set</span>}
      {edit && chefs.map((u) => (
        <button key={u.uid} className={'pill' + (picked.includes(u.uid!) ? ' on' : '')} aria-pressed={picked.includes(u.uid!)} onClick={() => toggle(u.uid!)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Avatar name={u.name} photo={u.photo} size={22} />{u.name}
        </button>
      ))}
      {edit && !chefs.length && <span className="muted small">Add chefs in Settings › Staff and access (group Kitchen) first.</span>}
      {canEdit && <button className="btn ghost" style={{ height: 34 }} onClick={() => setEdit(!edit)}>{edit ? 'Done' : 'Change'}</button>}
    </div>
  );
}
