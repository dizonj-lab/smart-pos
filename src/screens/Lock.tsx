import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { checkPin, createUser, lockedFor, PIN_LENGTH, ROLE_NAMES, setPin as savePin, tabsFor } from '../auth';
import { JOBS, onTerminal, terminal, type Intent } from '../terminal';
import { Backdrop } from './Backdrop';
import { db, type User } from '../db';
import { getSyncStatus, syncNow } from '../sync';
import { Avatar, useSettings, useToast } from '../ui';

/** This tablet's job (Settings > This tablet), kept up to date when a supervisor changes it. */
export function useTerminal() {
  const [t, setT] = useState(terminal);
  useEffect(() => onTerminal(() => setT(terminal())), []);
  return t;
}
function useClock() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 5_000); return () => clearInterval(i); }, []);
  return now;
}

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
export default function Lock({ onSignIn: signIn, onAttendance }: { onSignIn: (u: User, intent?: Intent) => void; onAttendance?: () => void }) {
  const toast = useToast();
  const term = useTerminal();
  const settings = useSettings();
  const now = useClock();
  const [intent, setIntent] = useState<Intent>(null);
  const onSignIn = (u: User) => signIn(u, intent);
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

  // Who can sign in here: at the register only people who sell; for a commissary shortcut only those who can do it.
  const allowed = (u: User) => {
    const tabs = tabsFor(u.role);
    if (intent === 'dispatch') return tabs.includes('kitchen');
    if (intent === 'leftovers') return tabs.includes('kitchen') || tabs.includes('shift');
    if (term.job === 'register') return tabs.includes('register');
    return true;
  };
  const list = users.filter(allowed);
  const jobName = JOBS.find(([k]) => k === term.job)![1];
  const place = term.name || (term.job === 'all' ? '' : jobName);
  const date = new Date(now);
  const big = (bg: string): React.CSSProperties => ({ minHeight: 72, padding: '0 26px', borderRadius: 22, background: bg, border: 0, color: '#fff', fontSize: 21, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 14, boxShadow: '0 12px 30px rgba(0,0,0,.3)' });
  const icon = (d: string) => <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
  const CLOCK = 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2';
  const TRUCK = 'M1 4h13v12H1zM14 9h4l3 3v4h-7M5.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z';
  const TRAY = 'M3 15h18M5 15a7 7 0 0 1 14 0M12 6V4M2 19h20';
  const pick = (i: Intent) => { setIntent(i); setWho(null); setPin(''); };

  return (
    <div className="signin" style={{ position: 'relative', height: '100%', overflow: 'hidden' }}>
      <Backdrop photo={term.photo} />
      <div style={{ position: 'relative', zIndex: 1, height: '100%', display: 'flex', gap: 32, padding: 'clamp(16px, 3vw, 40px)', boxSizing: 'border-box' }}>
        <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '8px 4px', color: 'var(--ink)' }}>
          <div className="row" style={{ gap: 12 }}>
            <div className="logo-glass" aria-hidden="true">K</div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontWeight: 700, fontSize: 22 }}>Kusinaku Smart-PoS</span>
              <span style={{ fontSize: 14, opacity: 0.75 }}>Part of the Kusinaku ecosystem</span>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--a2)', letterSpacing: '.05em', textTransform: 'uppercase' }}>{date.toLocaleDateString('en-PH', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
            <span style={{ fontSize: 'clamp(64px, 9vw, 104px)', fontWeight: 600, lineHeight: 1, letterSpacing: '-.02em', fontVariantNumeric: 'tabular-nums' }}>{date.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}</span>
            <span style={{ fontSize: 18, opacity: 0.8 }}>{settings.outlet}{place ? ` · ${place}` : ''}</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start', marginTop: 14 }}>
              {term.job !== 'register' && onAttendance && <button className="btn" style={big('#1F8A4C')} onClick={onAttendance}>{icon(CLOCK)}Time in or time out</button>}
              {term.job === 'commissary' && (
                <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
                  <button className="btn" style={{ ...big(intent === 'dispatch' ? '#C27A1A' : 'rgba(194,122,26,.75)'), fontSize: 18, minHeight: 60 }} aria-pressed={intent === 'dispatch'} onClick={() => pick(intent === 'dispatch' ? null : 'dispatch')}>{icon(TRUCK)}Dispatch delivery</button>
                  <button className="btn" style={{ ...big(intent === 'leftovers' ? '#3F64C8' : 'rgba(63,100,200,.75)'), fontSize: 18, minHeight: 60 }} aria-pressed={intent === 'leftovers'} onClick={() => pick(intent === 'leftovers' ? null : 'leftovers')}>{icon(TRAY)}End of shift: leftovers</button>
                </div>
              )}
              {term.job === 'register' && <span style={{ fontSize: 18, opacity: 0.85 }}>Cashier on duty: tap your name and enter your PIN.<br />Time in and out at the commissary.</span>}
            </div>
          </div>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <span className="glass chip-lg"><span style={{ width: 8, height: 8, borderRadius: 99, background: status?.ok ? '#22c55e' : status ? '#f59e0b' : '#9ca3af' }} />{status ? (status.ok ? 'Online · synced' : 'Offline · will sync later') : 'Not synced yet'}</span>
            <span className="glass chip-lg">Works offline, syncs later</span>
          </div>
        </div>

        <section className="glass" style={{ width: 'min(600px, 58%)', borderRadius: 28, padding: 28, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 18, minHeight: 0 }}>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <div className="grow">
              <h1 style={{ fontSize: 28 }}>{intent === 'dispatch' ? 'Who is sending the delivery?' : intent === 'leftovers' ? 'Who is recording leftovers?' : term.job === 'register' ? 'Cashier sign in' : "Who's working?"}</h1>
              <div className="muted">{who ? 'Enter your 6-digit PIN.' : 'Tap your name, then enter your PIN.'}</div>
            </div>
            {intent && <button className="btn ghost" onClick={() => pick(null)}>Cancel</button>}
          </div>
          <div className="row" style={{ gap: 24, alignItems: 'stretch', flex: 1, minHeight: 0 }}>
            <div className="scroll grow" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8, alignContent: 'start' }}>
              {list.map((u) => (
                <button key={u.id} className="card" aria-pressed={who?.id === u.id} onClick={() => { setWho(u); setPin(''); }}
                  style={{ minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 10, ...(who?.id === u.id ? { background: 'var(--chipbg)', borderColor: 'var(--a)' } : {}) }}>
                  <Avatar name={u.name} photo={u.photo} size={44} />
                  <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, textAlign: 'left' }}><strong style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.name}</strong><span className="muted small">{ROLE_NAMES[u.role]}</span></span>
                </button>
              ))}
              {!list.length && <p className="muted">Nobody here can do this. A supervisor sets who can in Settings.</p>}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center', justifyContent: 'center' }}>
              <strong style={{ fontSize: 18 }}>{who ? who.name : 'Pick your name'}</strong>
              <PinPad value={pin} onChange={setPin} onEnter={enter} />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
