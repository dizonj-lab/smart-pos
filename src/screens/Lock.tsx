import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { checkPin, createUser, lockedFor, PIN_LENGTH, ROLE_NAMES, setPin as savePin } from '../auth';
import { db, type User } from '../db';
import { getSyncStatus, syncNow } from '../sync';
import { Avatar, useToast } from '../ui';

/** Number pad for a PIN. Big keys for fingers at the counter. */
/** The 6th digit enters the PIN by itself. OK is still there for an older 4 or 5 digit PIN. */
export function PinPad({ value, onChange, onEnter, label = 'PIN' }: { value: string; onChange: (v: string) => void; onEnter?: (v: string) => void; label?: string }) {
  const key = (k: string) => {
    if (k === '⌫') onChange(value.slice(0, -1));
    else if (k === 'OK') onEnter?.(value);
    else if (value.length < PIN_LENGTH) { const v = value + k; onChange(v); if (v.length === PIN_LENGTH) onEnter?.(v); }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
      <div aria-label={label} role="status" className="row" style={{ gap: 12, height: 24 }}>
        {Array.from({ length: PIN_LENGTH }, (_, i) => <span key={i} style={{ width: 16, height: 16, borderRadius: 99, background: i < value.length ? 'var(--ink)' : 'transparent', border: '2px solid var(--mut)' }} />)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 76px)', gap: 10 }}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'].map((k) => (
          <button key={k} className={'btn' + (k === 'OK' ? ' primary' : '')} aria-label={k === '⌫' ? 'Delete' : k === 'OK' ? 'Enter' : k} style={{ height: 64, fontSize: 24, padding: 0 }} disabled={k === 'OK' && value.length < 4} onClick={() => key(k)}>{k}</button>
        ))}
      </div>
    </div>
  );
}

/** Shown when nobody is signed in: pick your name, enter your PIN. On a brand-new outlet, create the first supervisor. */
export default function Lock({ onSignIn, onAttendance }: { onSignIn: (u: User) => void; onAttendance?: () => void }) {
  const toast = useToast();
  const users = useLiveQuery(() => db.users.filter((u) => u.active).sortBy('name'), []);
  const status = useLiveQuery(() => getSyncStatus(), []);
  const [who, setWho] = useState<User | null>(null);
  const [pin, setPin] = useState('');
  const [name, setName] = useState('');
  const [pin2, setPin2] = useState('');
  const [step, setStep] = useState<'pin' | 'confirm'>('pin');
  // Someone whose PIN is from before PINs were 6 digits. They choose a new one before going in.
  const [upgrade, setUpgrade] = useState<User | null>(null);
  if (!users) return null;

  const enter = async (v = pin) => {
    if (!who) return;
    if (await checkPin(who, v)) {
      setPin('');
      if (v.length < PIN_LENGTH) { setUpgrade(who); setStep('pin'); setPin2(''); return; }
      onSignIn(who); return;
    }
    const wait = lockedFor(who.uid!);
    toast({ text: wait ? `Too many wrong PINs. Try again in ${wait} seconds.` : 'Wrong PIN', bad: true });
    setPin('');
  };

  if (upgrade) {
    const next = async (v: string) => {
      if (v.length < PIN_LENGTH) return toast({ text: `Please use ${PIN_LENGTH} numbers.`, bad: true });
      if (step === 'pin') return setStep('confirm');
      if (pin !== v) { toast({ text: 'The two PINs were different. Please start again.', bad: true }); setPin(''); setPin2(''); setStep('pin'); return; }
      await savePin(upgrade, v); toast({ text: 'New PIN saved. Use it from now on.' });
      const u = upgrade; setUpgrade(null); setPin(''); setPin2(''); setStep('pin'); onSignIn(u);
    };
    return (
      <div style={{ height: '100%', display: 'grid', placeItems: 'center', padding: 16 }}>
        <section className="glass" style={{ width: 460, padding: 24, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', textAlign: 'center' }}>
          <h1 style={{ fontSize: 26 }}>Hi {upgrade.name}, please choose a new PIN</h1>
          <p style={{ margin: 0, fontSize: 18 }}>PINs are now <strong>6 numbers</strong>. {step === 'pin' ? 'Type your new PIN.' : 'Type the same 6 numbers again.'}</p>
          <PinPad value={step === 'pin' ? pin : pin2} onChange={step === 'pin' ? setPin : setPin2} onEnter={next} label={step === 'pin' ? 'New PIN' : 'New PIN again'} />
          <button className="btn ghost" onClick={() => { setUpgrade(null); setPin(''); setPin2(''); setStep('pin'); }}>Cancel</button>
        </section>
      </div>
    );
  }

  if (!users.length) {
    const create = async (v: string) => {
      if (step === 'pin') { if (v.length < PIN_LENGTH) return; return setStep('confirm'); }
      if (pin !== v) { toast({ text: 'The PINs do not match. Try again.', bad: true }); setPin(''); setPin2(''); setStep('pin'); return; }
      try { onSignIn(await createUser(name, 'supervisor', pin)); } catch (e) { toast({ text: (e as Error).message, bad: true }); }
    };
    return (
      <div style={{ height: '100%', display: 'grid', placeItems: 'center', padding: 16 }}>
        <section className="glass" style={{ width: 460, padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h1 style={{ fontSize: 26 }}>Set up the first supervisor</h1>
          <p className="muted" style={{ margin: 0 }}>The supervisor adds cashiers, kitchen staff and the iQOR auditor later in Settings. If this outlet already has users on another tablet, sync first and they will appear here.</p>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="muted small">{status ? (status.ok ? 'Synced, no users yet' : `Sync failed: ${status.error}`) : 'Not synced yet'}</span>
            <button className="btn" onClick={() => syncNow()}>Sync now</button>
          </div>
          <label className="f">Your name<input className="fld" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
          <span className="muted small">{step === 'pin' ? 'Choose a 6-digit PIN' : 'Enter the same PIN again'}</span>
          <PinPad value={step === 'pin' ? pin : pin2} onChange={step === 'pin' ? setPin : setPin2} onEnter={name.trim() ? create : undefined} />
        </section>
      </div>
    );
  }

  return (
    <div style={{ height: '100%', display: 'grid', placeItems: 'center', padding: 16 }}>
      <section className="glass" style={{ width: 'min(760px, 100%)', padding: 24, display: 'flex', gap: 24 }}>
        <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="row" style={{ gap: 12 }}>
            <div className="logo" style={{ width: 44, height: 44, borderRadius: 99, background: '#000', color: '#fff', display: 'grid', placeItems: 'center', fontFamily: 'Fraunces, serif', fontSize: 20 }}>K</div>
            <div className="grow"><h1 style={{ fontSize: 24 }}>Who's working?</h1><div className="muted small">Tap your name, then enter your PIN</div></div>
          </div>
          {onAttendance && <button className="btn" onClick={onAttendance} style={{ height: 64, fontSize: 20, background: 'rgba(21,128,61,.35)', borderColor: 'transparent' }}>⏱  Time in / Time out</button>}
          <div className="scroll" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8, maxHeight: 360 }}>
            {users.map((u) => (
              <button key={u.id} className="card" aria-pressed={who?.id === u.id} onClick={() => { setWho(u); setPin(''); }}
                style={{ minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Avatar name={u.name} photo={u.photo} size={48} />
                <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}><strong>{u.name}</strong><span className="muted small">{ROLE_NAMES[u.role]}</span></span>
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center', justifyContent: 'center', minWidth: 250 }}>
          <strong>{who ? who.name : 'Pick your name'}</strong>
          <PinPad value={pin} onChange={setPin} onEnter={enter} />
        </div>
      </section>
    </div>
  );
}
