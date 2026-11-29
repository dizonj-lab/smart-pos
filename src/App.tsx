import { useState } from 'react';
import Register from './screens/Register';
import Inventory from './screens/Inventory';
import Sales from './screens/Sales';
import SettingsScreen from './screens/Settings';
import { Toast, ToastContext, type ToastMsg } from './ui';

type Tab = 'register' | 'inventory' | 'sales' | 'settings';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'register', label: 'Register', icon: 'M3 4h2l2.5 11h11L21 7H6' },
  { id: 'inventory', label: 'Inventory', icon: 'M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8' },
  { id: 'sales', label: 'Sales', icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2' },
  { id: 'settings', label: 'Settings', icon: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6' },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('register');
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const show = (t: ToastMsg) => { setToast(t); setTimeout(() => setToast((cur) => (cur === t ? null : cur)), 3500); };
  return (
    <ToastContext.Provider value={show}>
      <div className="shell">
        <nav className="glass rail" aria-label="Main">
          <div className="logo" aria-hidden="true">K</div>
          {TABS.map((t) => (
            <button key={t.id} className={'nav' + (tab === t.id ? ' on' : '')} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={t.icon} /></svg>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="main">
          {tab === 'register' && <Register />}
          {tab === 'inventory' && <Inventory />}
          {tab === 'sales' && <Sales />}
          {tab === 'settings' && <SettingsScreen />}
        </div>
      </div>
      {toast && <Toast msg={toast} />}
    </ToastContext.Provider>
  );
}
