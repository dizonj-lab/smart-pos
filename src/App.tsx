import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ROLE_NAMES, setAccess, signIn, tabsFor } from './auth';
import { db, type User } from './db';
import Lock, { useTerminal } from './screens/Lock';
import type { Intent } from './terminal';
import Staff from './screens/Staff';
import { AttendanceKiosk } from './screens/Attendance';
import Register from './screens/Register';
import Inventory from './screens/Inventory';
import Sales from './screens/Sales';
import SettingsScreen from './screens/Settings';
import Shift from './screens/Shift';
import Kitchen from './screens/Kitchen';
import Dashboard from './screens/Dashboard';
import Ask from './screens/Ask';
import Report from './screens/Report';
import Help from './screens/Help';
import UpdateBanner from './UpdateBanner';
import { getSyncStatus, unsentSales } from './sync';
import { describeBuild } from './version';
import { Toast, ToastContext, UserContext, useSettings, type ToastMsg } from './ui';

export type Tab = 'register' | 'kitchen' | 'menu' | 'inventory' | 'sales' | 'monitor' | 'ask' | 'report' | 'shift' | 'attendance' | 'roster' | 'settings' | 'help';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'monitor', label: 'Dashboard', icon: 'M3 3h8v10H3zM13 3h8v6h-8zM13 11h8v10h-8zM3 15h8v6H3z' },
  { id: 'register', label: 'Register', icon: 'M3 4h2l2.5 11h11L21 7H6' },
  { id: 'kitchen', label: 'Kitchen', icon: 'M6 13.87A4 4 0 0 1 7.41 6a5.11 5.11 0 0 1 9.18 0A4 4 0 0 1 18 13.87V21H6zM6 17h12' },
  { id: 'inventory', label: 'Inventory', icon: 'M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8' },
  { id: 'sales', label: 'Sales', icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2' },
  { id: 'ask', label: 'Ask', icon: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.4M12 15h.01' },
  { id: 'report', label: 'Report', icon: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5' },
  { id: 'shift', label: 'Shift', icon: 'M2 6h20v12H2zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z' },
  { id: 'attendance', label: 'Staff', icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75' },
  { id: 'help', label: 'Help', icon: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01' },
  { id: 'settings', label: 'Settings', icon: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6' },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('register');
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const show = (t: ToastMsg) => { setToast(t); setTimeout(() => setToast((cur) => (cur === t ? null : cur)), 3500); };
  const [userId, setUserId] = useState<number | null>(null);
  // #attendance opens the attendance page on its own, e.g. on a tablet by the door.
  const [kiosk, setKiosk] = useState(() => location.hash === '#attendance');
  useEffect(() => { const f = () => setKiosk(location.hash === '#attendance'); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  // Live, so a role change or a deactivation on another tablet takes effect here too.
  const user = useLiveQuery(async () => (userId === null ? null : (await db.users.get(userId)) ?? null), [userId]);
  const settings = useSettings();
  setAccess(settings); // page access a supervisor set in Settings, synced from any tablet
  const lockMinutes = settings.lockMinutes ?? 15;
  const term = useTerminal();
  const [kitchenStart, setKitchenStart] = useState<'deliveries' | 'leftovers' | 'menu' | undefined>();
  const lock = () => { signIn(null); setUserId(null); };
  // Where to land after sign-in: a commissary shortcut opens its page; otherwise the tablet's main page.
  const enter = (u: User, intent?: Intent) => {
    signIn(u); setUserId(u.id!);
    const allowed = tabsFor(u.role);
    const PAGE: Partial<Record<NonNullable<Intent>, Tab>> = { menu: 'kitchen', cashier: 'register', dispatch: 'kitchen', leftovers: 'kitchen', mytime: 'attendance' };
    const want: Tab | undefined = intent && PAGE[intent] ? PAGE[intent]
      : intent === 'other' ? (allowed.includes('monitor') ? 'monitor' : undefined)
      : term.job === 'register' ? 'register' : term.job === 'commissary' && allowed.includes('kitchen') ? 'kitchen' : undefined;
    setKitchenStart(intent === 'dispatch' ? 'deliveries' : intent === 'leftovers' ? 'leftovers' : intent === 'menu' ? 'menu' : undefined);
    // Kitchen holds the Menu, so people who may only set the menu (cashiers) open it too.
    if (want && (allowed.includes(want) || (want === 'kitchen' && allowed.includes('menu')))) setTab(want);
    else if (!allowed.includes(tab)) setTab(allowed[0]);
  };

  useEffect(() => { if (user) signIn(user); if (user && !user.active) lock(); }, [user]);
  // Lock after a few idle minutes, so the next person signs in as themselves.
  useEffect(() => {
    if (userId === null || !lockMinutes) return;
    let t = setTimeout(lock, lockMinutes * 60_000);
    const poke = () => { clearTimeout(t); t = setTimeout(lock, lockMinutes * 60_000); };
    window.addEventListener('pointerdown', poke); window.addEventListener('keydown', poke);
    return () => { clearTimeout(t); window.removeEventListener('pointerdown', poke); window.removeEventListener('keydown', poke); };
  }, [userId, lockMinutes]);

  // Help is there for everyone, whatever pages their role has.
  // Ask is not a page in the left panel any more: it floats at the lower right on every page (see AskFloat).
  // An outlet register tablet is for cashiering: only the counter pages show there (Settings stays for supervisors).
  const REGISTER_PAGES: Tab[] = ['register', 'sales', 'shift', 'kitchen', 'help', 'settings'];
  const tabs = user ? TABS.filter((t) => t.id !== 'ask' && (t.id === 'help' || tabsFor(user.role).includes(t.id) || (t.id === 'attendance' && tabsFor(user.role).includes('roster')) || (t.id === 'kitchen' && tabsFor(user.role).includes('menu'))) && (term.job !== 'register' || REGISTER_PAGES.includes(t.id))) : [];
  // If a supervisor takes a page away from this role while it is open, move to one they still have.
  useEffect(() => { if (user && tabs.length && !tabs.some((t) => t.id === tab)) setTab(tabs[0].id); }, [user, tabs.map((t) => t.id).join(), tab]);
  if (kiosk) {
    return (
      <ToastContext.Provider value={show}>
        <AttendanceKiosk onExit={() => { location.hash = ''; setKiosk(false); }} />
        <UpdateBanner idle={false} />
        {toast && <Toast msg={toast} />}
      </ToastContext.Provider>
    );
  }
  if (!user) {
    return (
      <ToastContext.Provider value={show}>
        {user === null && <Lock onSignIn={enter} />}
        <UpdateBanner idle />
        <div className="muted" style={{ position: 'fixed', bottom: 8, right: 12, fontSize: 11 }}>{describeBuild()}</div>
        {toast && <Toast msg={toast} />}
      </ToastContext.Provider>
    );
  }
  return (
    <ToastContext.Provider value={show}>
    <UserContext.Provider value={user}>
      <div className="shell">
        <nav className="glass rail" aria-label="Main">
          <div className="logo" aria-hidden="true">K</div>
          <RailTabs>{tabs.map((t) => (
            <button key={t.id} className={'nav' + (tab === t.id ? ' on' : '')} aria-current={tab === t.id ? 'page' : undefined} onClick={() => { setTab(t.id); setKitchenStart(undefined); }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={t.icon} /></svg>
              {t.label}
            </button>
          ))}</RailTabs>
          {/* Who is signed in, and Lock: never scrolls away, however many pages the role has. */}
          <div className="rail-me">
            <SyncDot />
            <div className="small" title={user.name} style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.name.split(' ')[0]}</div>
            <div className="muted" style={{ fontSize: 10, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ROLE_NAMES[user.role]}</div>
            <button className="nav" onClick={lock} aria-label={`${term.job === 'register' ? 'Switch cashier' : 'Lock'}. Signed in as ${user.name}`}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={term.job === 'register' ? 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3' : 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4'} /></svg>
              {term.job === 'register' ? 'Switch' : 'Lock'}
            </button>
          </div>
        </nav>
        <div className="main">
          {tab === 'register' && <Register go={setTab} />}
          {tab === 'kitchen' && <Kitchen key={kitchenStart ?? 'plan'} start={kitchenStart} menuOnly={!tabsFor(user.role).includes('kitchen') || term.job === 'register'} />}
          {tab === 'monitor' && <Dashboard />}
                    {tab === 'shift' && <Shift />}
          {tab === 'inventory' && <Inventory />}
          {tab === 'sales' && <Sales />}
          {tab === 'report' && <Report />}
          {(tab === 'attendance' || tab === 'roster') && <Staff start={tab === 'roster' ? 'roster' : undefined} />}
          {tab === 'settings' && <SettingsScreen />}
          {tab === 'help' && <Help />}
        </div>
      </div>
      {tabsFor(user.role).includes('ask') && <AskFloat />}
      <UpdateBanner idle={false} />
      {toast && <Toast msg={toast} />}
    </UserContext.Provider>
    </ToastContext.Provider>
  );
}

/**
 * The page buttons. When a role has more pages than fit (a supervisor on a short screen or large text), the list
 * scrolls and shows a small arrow at the top or bottom, so nobody misses Settings at the end.
 */
function RailTabs({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ up: false, down: false });
  const check = () => { const el = ref.current; if (el) setMore({ up: el.scrollTop > 4, down: el.scrollTop + el.clientHeight < el.scrollHeight - 4 }); };
  useEffect(() => {
    const el = ref.current; if (!el) return;
    check();
    const ro = new ResizeObserver(check); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const nudge = (dir: number) => ref.current?.scrollBy({ top: dir * 160, behavior: 'smooth' });
  return (
    <div className="rail-wrap">
      {more.up && <button className="rail-more up" aria-label="More pages above" onClick={() => nudge(-1)}>▲</button>}
      <div ref={ref} className={'rail-tabs' + (more.up ? ' fade-up' : '') + (more.down ? ' fade-down' : '')} onScroll={check}>{children}</div>
      {more.down && <button className="rail-more down" aria-label="More pages below" onClick={() => nudge(1)}>▼</button>}
    </div>
  );
}

/** The Ask helper as a round button at the lower right of every page; it opens a small panel over the page. */
function AskFloat() {
  const [open, setOpen] = useState(false);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return (
    <>
      {open && (
        <div className="glass ask-panel" role="dialog" aria-label="Ask">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div><div className="muted small">Answers from your own sales</div><h2 style={{ fontSize: 22 }}>Ask</h2></div>
            <button className="btn ghost" aria-label="Close Ask" onClick={() => setOpen(false)}>✕</button>
          </div>
          <Ask embedded />
        </div>
      )}
      <button className="ask-fab" aria-label={open ? 'Close Ask' : 'Ask about sales'} aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8zM5 15l.6 1.4L7 17l-1.4.6L5 19l-.6-1.4L3 17l1.4-.6z" />}
        </svg>
      </button>
    </>
  );
}

/** Above the name: whether this tablet's sales have reached Buddy's. Offline is fine: sales stay on the tablet and go later. */
function SyncDot() {
  const waiting = useLiveQuery(() => unsentSales(), []) ?? 0;
  const status = useLiveQuery(() => getSyncStatus(), []);
  if (!status && !waiting) return null;
  const ok = waiting === 0;
  const tip = ok ? 'All sales have reached the server.' : `${waiting} sale(s) are saved on this tablet and go to the server when the Wi-Fi is back. Keep selling.`;
  return (
    <div title={tip} aria-label={tip} style={{ fontSize: 10, fontWeight: 700, color: ok ? 'var(--ok)' : 'var(--warn)', lineHeight: 1.2, marginBottom: 2 }}>
      ● {ok ? 'All sent' : `${waiting} waiting`}
    </div>
  );
}
