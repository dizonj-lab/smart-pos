import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addUser, roleLabel, signIn } from '../auth';
import { db, type User } from '../db';
import { useToast } from '../ui';

/** Number pad for PINs. Big keys for touch; also accepts a hardware keyboard. */
export function PinPad({ onDone, busy, label = 'PIN' }: { onDone: (pin: string) => Promise<boolean | void>; busy?: boolean; label?: string }) {
  const [pin, setPin] = useState('');
  const submit = async (p = pin) => { if (p.length >= 4 && !busy) { const ok = await onDone(p); if (ok === false || ok === undefined) setPin(''); } };
  const press = (k: string) => {
    if (k === 'del') return setPin((p) => p.slice(0, -1));
    if (k === 'ok') return void submit();
    setPin((p) => (p.length < 6 ? p + k : p));
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return; // typing elsewhere
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
      else if (e.key === 'Enter') press('ok');
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
      <div aria-label={`${label}: ${pin.length} digits entered`} role="status" className="row" style={{ gap: 12, height: 20 }}>
        {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} style={{ width: 14, height: 14, borderRadius: '50%', background: i < pin.length ? 'var(--a)' : 'var(--tile2)', opacity: i < 4 || i < pin.length ? 1 : 0.4 }} />)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 72px)', gap: 10 }}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'].map((k) => (
          <button key={k} className={'btn' + (k === 'ok' ? ' primary' : '')} style={{ height: 64, borderRadius: 9999, fontSize: k.length > 1 ? 15 : 24 }}
            disabled={busy || (k === 'ok' && pin.length < 4)} aria-label={k === 'del' ? 'Delete' : k === 'ok' ? 'Enter' : k} onClick={() => press(k)}>
            {k === 'del' ? '⌫' : k === 'ok' ? 'Enter' : k}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Lock screen: pick your name, enter your PIN. On a brand-new outlet, set up the owner first. */
export default function SignIn() {
  const users = useLiveQuery(() => db.users.filter((u) => u.active).sortBy('name'), []);
  const outlet = useLiveQuery(() => db.settings.get('main'), [])?.outlet;
  const [sel, setSel] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  if (!users) return null;
  if (!users.length) return <OwnerSetup />;

  return (
    <div className="overlay" style={{ background: 'transparent' }}>
      <section className="glass" style={{ width: 'min(760px, 100%)', padding: 24, display: 'flex', flexDirection: 'column', gap: 16, borderRadius: 'var(--r-window, 30px)' }}>
        <div><div className="muted small">{outlet ?? 'Kusinaku'} · Smart-PoS</div><h1 style={{ fontSize: 28 }}>{sel ? `Hi, ${sel.name}` : 'Who is using this tablet?'}</h1></div>
        {!sel ? (
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
            {users.map((u) => (
              <button key={u.id} className="card" style={{ minHeight: 96, alignItems: 'flex-start' }} onClick={() => { setSel(u); setErr(''); }}>
                <span style={{ width: 40, height: 40, borderRadius: '50%', background: 'var(--a)', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700 }} aria-hidden="true">{u.name.slice(0, 1).toUpperCase()}</span>
                <strong>{u.name}</strong><span className="muted small">{roleLabel(u.role)}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="row" style={{ alignItems: 'flex-start', gap: 24, flexWrap: 'wrap', justifyContent: 'center' }}>
            <div style={{ flex: '1 1 200px' }}>
              <p className="muted" style={{ marginTop: 0 }}>Enter your PIN to sign in as {roleLabel(sel.role).toLowerCase()}.</p>
              {err && <p role="alert" style={{ color: 'var(--bad)', fontWeight: 600 }}>{err}</p>}
              <button className="btn ghost" onClick={() => { setSel(null); setErr(''); }}>← Not {sel.name}?</button>
            </div>
            <PinPad busy={busy} onDone={async (pin) => {
              setBusy(true);
              try { const a = await signIn(sel.id!, pin); toast({ text: `Signed in as ${a.name}` }); return true; }
              catch (e) { setErr((e as Error).message); return false; }
              finally { setBusy(false); }
            }} />
          </div>
        )}
      </section>
    </div>
  );
}

function OwnerSetup() {
  const toast = useToast();
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState('');
  const go = async () => {
    setErr('');
    if (pin !== pin2) return setErr('The two PINs do not match');
    try {
      const id = await addUser(name, 'owner', pin);
      await signIn(id, pin);
      toast({ text: 'Owner set up. Add your staff in Settings > Staff and roles.' });
    } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="overlay" style={{ background: 'transparent' }}>
      <section className="glass" style={{ width: 'min(480px, 100%)', padding: 24, display: 'flex', flexDirection: 'column', gap: 12, borderRadius: 'var(--r-window, 30px)' }}>
        <div className="muted small">First time on this outlet</div>
        <h1 style={{ fontSize: 26 }}>Set up the owner</h1>
        <p className="muted" style={{ margin: 0 }}>The owner adds staff and gives each person a role and PIN. With sync on, staff appear on the outlet's other tablets too. If this outlet already has staff on another tablet, wait a moment instead: they appear here as soon as this tablet syncs.</p>
        <label className="f">Your name<input className="fld" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></label>
        <div className="row">
          <label className="f grow">PIN (4–6 digits)<input className="fld" type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
          <label className="f grow">PIN again<input className="fld" type="password" inputMode="numeric" autoComplete="new-password" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
        </div>
        {err && <p role="alert" style={{ color: 'var(--bad)', fontWeight: 600, margin: 0 }}>{err}</p>}
        <button className="btn primary big" disabled={!name.trim() || pin.length < 4} onClick={go}>Create owner and sign in</button>
      </section>
    </div>
  );
}
