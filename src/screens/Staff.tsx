import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addUser, ROLES, roleLabel, updateUser } from '../auth';
import { db, type User } from '../db';
import type { Role } from '../session';
import { useToast } from '../ui';

/** Owner only: add people, set their role, reset a PIN, turn someone off. */
export default function Staff() {
  const toast = useToast();
  const users = useLiveQuery(() => db.users.toArray().then((u) => u.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))), []) ?? [];
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('cashier');
  const [pin, setPin] = useState('');
  const [resetting, setResetting] = useState<User | null>(null);
  const [newPin, setNewPin] = useState('');
  const run = async (f: () => Promise<unknown>, ok: string) => { try { await f(); toast({ text: ok }); return true; } catch (e) { toast({ text: (e as Error).message, bad: true }); return false; } };

  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, gridColumn: '1 / -1' }} aria-label="Staff and roles">
      <h2 style={{ fontSize: 20 }}>Staff and roles</h2>
      <p className="muted small" style={{ margin: 0 }}>Each person signs in with their own PIN, and sales, voids and shifts record who did them. With sync on, staff appear on every tablet of this outlet.</p>
      <div className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label className="f grow" style={{ minWidth: 160 }}>Name<input className="fld" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></label>
        <label className="f" style={{ width: 180 }}>Role<select className="fld" value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
        <label className="f" style={{ width: 150 }}>PIN (4–6 digits)<input className="fld" type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
        <button className="btn primary" disabled={!name.trim() || pin.length < 4} onClick={async () => { if (await run(() => addUser(name, role, pin), `${name.trim()} added as ${roleLabel(role).toLowerCase()}`)) { setName(''); setPin(''); } }}>Add person</button>
      </div>
      <p className="muted small" style={{ margin: 0 }}>{ROLES.find((r) => r.id === role)?.does}</p>
      <table>
        <thead><tr><th>Person</th><th>Role</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} style={{ opacity: u.active ? 1 : 0.55 }}>
              <td><strong>{u.name}</strong><div className="muted small">Added {new Date(u.createdAt).toLocaleDateString('en-PH', { dateStyle: 'medium' })}</div></td>
              <td>
                <select className="fld" style={{ height: 40, width: 170 }} aria-label={`Role for ${u.name}`} value={u.role} onChange={(e) => run(() => updateUser(u.id!, { role: e.target.value as Role }), `${u.name} is now ${roleLabel(e.target.value as Role).toLowerCase()}`)}>
                  {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </td>
              <td>{u.active ? <span className="chip ok">Active</span> : <span className="chip">Turned off</span>}</td>
              <td className="num">
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  {u.active && <button className="btn" style={{ height: 40 }} onClick={() => { setResetting(u); setNewPin(''); }}>New PIN</button>}
                  <button className="btn" style={{ height: 40 }} onClick={() => run(() => updateUser(u.id!, { active: !u.active }), u.active ? `${u.name} can no longer sign in` : `${u.name} can sign in again`)}>{u.active ? 'Turn off' : 'Turn on'}</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {resetting && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={`New PIN for ${resetting.name}`}>
          <div className="glass" style={{ width: 380, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h2 style={{ fontSize: 22 }}>New PIN for {resetting.name}</h2>
            <label className="f">PIN (4–6 digits)<input className="fld" type="password" inputMode="numeric" autoComplete="new-password" autoFocus value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
            <div className="row">
              <button className="btn grow" onClick={() => setResetting(null)}>Cancel</button>
              <button className="btn primary grow" disabled={newPin.length < 4} onClick={async () => { if (await run(() => updateUser(resetting.id!, { pin: newPin }), `New PIN set for ${resetting.name}`)) setResetting(null); }}>Save PIN</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
