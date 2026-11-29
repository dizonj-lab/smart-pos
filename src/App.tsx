import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import Register from './screens/Register';
import Inventory from './screens/Inventory';
import Sales from './screens/Sales';
import SettingsScreen from './screens/Settings';
import Shift from './screens/Shift';
import Menu from './screens/Menu';
import Report from './screens/Report';
import SignIn from './screens/SignIn';
import { can, IDLE_LOCK_MS, refreshActor, restoreSession, roleLabel, signOut, touchSession } from './auth';
import { db } from './db';
import { getActor, onActor, type Actor } from './session';
import { Toast, ToastContext, type ToastMsg } from './ui';

export type Tab = 'register' | 'menu' | 'inventory' | 'sales' | 'report' | 'shift' | 'settings';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'register', label: 'Register', icon: 'M3 4h2l2.5 11h11L21 7H6' },
  { id: 'menu', label: 'Menu', icon: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01' },
  { id: 'inventory', label: 'Inventory', icon: 'M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8' },
  { id: 'sales', label: 'Sales', icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2' },
  { id: 'report', label: 'Report', icon: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5' },
  { id: 'shift', label: 'Shift', icon: 'M2 6h20v12H2zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z' },
  { id: 'settings', label: 'Settings', icon: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6' },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('register');
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const [actor, setActorState] = useState<Actor | null>(getActor);
  const [ready, setReady] = useState(false);
  const show = (t: ToastMsg) => { setToast(t); setTimeout(() => setToast((cur) => (cur === t ? null : cur)), 3500); };

  useEffect(() => onActor(setActorState), []);
  useEffect(() => { restoreSession().finally(() => setReady(true)); }, []);
  // A role change or deactivation synced from another tablet applies here right away.
  const usersVersion = useLiveQuery(() => db.users.toArray().then((u) => u.map((x) => `${x.uid}${x.role}${x.active}`).join()), []);
  useEffect(() => { refreshActor(); }, [usersVersion]);
  // Lock after a while with no taps, so the next person signs in as themselves.
  useEffect(() => {
    if (!actor) return;
    let last = Date.now();
    const bump = () => { last = Date.now(); touchSession(); };
    const iv = setInterval(() => { if (Date.now() - last > IDLE_LOCK_MS) signOut(); }, 15_000);
    window.addEventListener('pointerdown', bump);
    window.addEventListener('keydown', bump);
    return () => { clearInterval(iv); window.removeEventListener('pointerdown', bump); window.removeEventListener('keydown', bump); };
  }, [actor]);

  const tabs = TABS.filter((t) => can(actor?.role, t.id));
  // Land on a screen this person can use.
  useEffect(() => { if (actor && !can(actor.role, tab) && tabs.length) setTab(tabs[0].id); }, [actor, tab]);

  return (
    <ToastContext.Provider value={show}>
      {ready && !actor && <SignIn />}
      {actor && (
      <div className="shell">
        <nav className="glass rail" aria-label="Main">
          <div className="logo" aria-hidden="true">K</div>
          {tabs.map((t) => (
            <button key={t.id} className={'nav' + (tab === t.id ? ' on' : '')} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={t.icon} /></svg>
              {t.label}
            </button>
          ))}
          <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, paddingTop: 8 }}>
            <span title={`${actor.name} · ${roleLabel(actor.role)}`} style={{ width: 36, height: 36, borderRadius: '50%', background: 'var(--tile2)', display: 'grid', placeItems: 'center', fontWeight: 700 }} aria-hidden="true">{actor.name.slice(0, 1).toUpperCase()}</span>
            <span className="small" style={{ fontWeight: 600, textAlign: 'center', maxWidth: 80, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{actor.name}</span>
            <span className="muted" style={{ fontSize: 10 }}>{roleLabel(actor.role)}</span>
            <button className="nav" style={{ minHeight: 44, width: '100%' }} onClick={() => { signOut(); show({ text: 'Locked. Next person, sign in.' }); }} aria-label={`Lock and switch user (signed in as ${actor.name})`}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4" /></svg>
              Lock
            </button>
          </div>
        </nav>
        <div className="main">
          {tab === 'register' && <Register go={setTab} />}
          {tab === 'menu' && <Menu />}
          {tab === 'shift' && <Shift />}
          {tab === 'inventory' && <Inventory />}
          {tab === 'sales' && <Sales />}
          {tab === 'report' && <Report />}
          {tab === 'settings' && <SettingsScreen />}
        </div>
      </div>
      )}
      {toast && <Toast msg={toast} />}
    </ToastContext.Provider>
  );
}
