import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { checkPin, createUser, lockedFor, PIN_LENGTH, ROLE_NAMES, setPin as savePin, tabsFor } from '../auth';
import { JOBS, onTerminal, terminal, type Intent } from '../terminal';
import { Backdrop } from './Backdrop';
import { db, type User } from '../db';
import { getSyncStatus, syncNow } from '../sync';
import { Avatar, useSettings, useToast } from '../ui';
import { isForgotten, punch, punchAllowed, scheduleNote, type Punch } from '../attendance';
import { useBoard } from './AttendanceBoard';
import { PunchResult, TileState } from './Attendance';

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
export default function Lock({ onSignIn: signIn }: { onSignIn: (u: User, intent?: Intent) => void }) {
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
  // Time in / out: after the PIN, the punch is recorded here and the result shown, then the screen starts over.
  const [punched, setPunched] = useState<{ p: Punch; user: User; note: string } | null>(null);
  const working = useLiveQuery(async () => new Set((await db.attendance.filter((r) => !r.out && !isForgotten(r)).toArray()).map((r) => r.userUid)), []) ?? new Set<string>();
  const board = useBoard();
  const startOver = () => { setPunched(null); setIntent(null); setWho(null); setPin(''); };
  useEffect(() => { if (!punched) return; const t = setTimeout(startOver, 20_000); return () => clearTimeout(t); }, [punched]);
  if (!users) return null;

  const doPunch = async (u: User) => {
    const ok = await punchAllowed();
    if (!ok.ok) return toast({ text: ok.why, bad: true });
    const p = await punch(u);
    setPunched({ p, user: u, note: p.kind === 'in' ? await scheduleNote(u.uid!, p.rec.in) : '' });
  };
  const proceed = (u: User) => (intent === 'time' ? doPunch(u) : onSignIn(u));

  const enter = async (v = pin) => {
    if (!who) return;
    if (await checkPin(who, v)) {
      setPin('');
      if (v.length < PIN_LENGTH) { setUpgrade(who); setStep('pin'); setPin2(''); return; }
      await proceed(who); return;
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
      const u = upgrade; setUpgrade(null); setPin(''); setPin2(''); setStep('pin'); await proceed(u);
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

  // Who can sign in for the task they picked.
  const allowed = (u: User) => {
    const tabs = tabsFor(u.role);
    switch (intent) {
      case 'menu': return tabs.includes('menu');
      case 'cashier': return tabs.includes('register');
      case 'dispatch': return tabs.includes('kitchen');
      case 'leftovers': return tabs.includes('kitchen') || tabs.includes('shift');
      case 'mytime': return tabs.includes('attendance');
      default: return true;
    }
  };
  const list = users.filter(allowed);
  const jobName = JOBS.find(([k]) => k === term.job)![1];
  const place = term.name || (term.job === 'all' ? '' : jobName);
  const date = new Date(now);
  const TASKS: { id: Exclude<Intent, null | 'leftovers'>; label: string; sub: string; icon: string; bg: string }[] = [
    { id: 'time', label: 'Time in / Time out', sub: 'Papasok o uuwi', icon: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', bg: '#1F8A4C' },
    { id: 'cashier', label: 'Cashiering', sub: 'Take orders and payments', icon: 'M3 4h2l2.5 11h11L21 7H6M9 20h.01M18 20h.01', bg: '#3F64C8' },
    { id: 'menu', label: "Set today's menu", sub: 'What we sell tonight', icon: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', bg: '#8A4FC8' },
    { id: 'dispatch', label: 'Dispatch delivery', sub: 'Send food to the counter', icon: 'M1 4h13v12H1zM14 9h4l3 3v4h-7M5.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', bg: '#C27A1A' },
    { id: 'mytime', label: 'Check my attendance', sub: 'My time and requests', icon: 'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4M8 15l2 2 4-4', bg: '#13808A' },
    { id: 'other', label: 'Others', sub: 'Reports, stock, settings', icon: 'M5 12h.01M12 12h.01M19 12h.01', bg: 'rgba(255,255,255,.16)' },
  ];
  const task = TASKS.find((t) => t.id === intent);
  const choose = (i: Intent) => { setIntent(i); setWho(null); setPin(''); };
  const back = () => { if (who) { setWho(null); setPin(''); } else { setIntent(null); } };
  const stage = !intent ? 1 : !who ? 2 : punched ? 4 : 3;
  const nextIsOut = !!who && working.has(who.uid!);

  return (
    <div className="signin" style={{ position: 'relative', height: '100%', overflow: 'hidden' }}>
      <Backdrop photo={term.photo} />
      <div style={{ position: 'relative', zIndex: 1, height: '100%', display: 'flex', gap: 32, padding: 'clamp(16px, 3vw, 40px)', boxSizing: 'border-box' }}>
        <div style={{ flex: '0 1 34%', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '8px 4px', color: 'var(--ink)' }}>
          <div className="row" style={{ gap: 12 }}>
            <div className="logo-glass" aria-hidden="true">K</div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontWeight: 700, fontSize: 22 }}>Kusinaku Smart-PoS</span>
              <span className="muted" style={{ fontSize: 14 }}>Part of the Kusinaku ecosystem</span>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--a2)', letterSpacing: '.05em', textTransform: 'uppercase' }}>{date.toLocaleDateString('en-PH', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
            <span style={{ fontSize: 'clamp(56px, 8vw, 96px)', fontWeight: 600, lineHeight: 1, letterSpacing: '-.02em', fontVariantNumeric: 'tabular-nums' }}>{date.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}</span>
            <span className="muted" style={{ fontSize: 18 }}>{settings.outlet}{place ? ` · ${place}` : ''}</span>
          </div>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <span className="glass chip-lg"><span style={{ width: 8, height: 8, borderRadius: 99, background: status?.ok ? '#22c55e' : status ? '#f59e0b' : '#9ca3af' }} />{status ? (status.ok ? 'Online · synced' : 'Offline · will sync later') : 'Not synced yet'}</span>
          </div>
        </div>

        <section className="glass" style={{ flex: '1 1 0', minWidth: 0, borderRadius: 28, padding: 28, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 18, minHeight: 0 }}>
          <div className="row" style={{ alignItems: 'center', gap: 12 }}>
            {stage > 1 && stage < 4 && <button className="btn" style={{ height: 56, fontSize: 18, padding: '0 18px' }} onClick={back} aria-label="Back">‹ Back</button>}
            <div className="grow">
              <div className="muted small" aria-label={stage < 4 ? `Step ${stage} of 3` : 'Done'}>{stage < 4 ? `Step ${stage} of 3` : 'Done'}{task ? ` · ${task.label}` : ''}</div>
              <h1 style={{ fontSize: 30 }}>{stage === 1 ? 'What do you want to do today?' : stage === 2 ? 'Who are you?' : stage === 3 ? `Hi ${who!.name.split(' ')[0]}, enter your PIN` : 'Recorded'}</h1>
            </div>
          </div>

          {stage === 1 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gridAutoRows: '1fr', gap: 14, flex: 1, minHeight: 0 }}>
              {TASKS.map((t) => (
                <button key={t.id} className="btn task-tile" onClick={() => choose(t.id)} style={{ background: t.bg }}>
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={t.icon} /></svg>
                  <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, minWidth: 0 }}>
                    <span style={{ fontSize: 22, fontWeight: 800 }}>{t.label}</span>
                    <span style={{ fontSize: 14, fontWeight: 500, opacity: 0.85 }}>{t.sub}</span>
                  </span>
                </button>
              ))}
            </div>
          )}

          {stage === 2 && (
            <div className="scroll" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10, alignContent: 'start', flex: 1, minHeight: 0 }}>
              {list.map((u) => (
                <button key={u.id} className="card" onClick={() => { setWho(u); setPin(''); }} style={{ minHeight: 76, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <Avatar name={u.name} photo={u.photo} size={52} />
                  <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, textAlign: 'left' }}><strong style={{ fontSize: 17, overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.name}</strong>{intent === 'time' ? <TileState u={u} board={board} working={working.has(u.uid!)} /> : <span className="muted small">{ROLE_NAMES[u.role]}</span>}</span>
                </button>
              ))}
              {!list.length && <p className="muted" style={{ fontSize: 18 }}>Nobody can do this yet. A supervisor sets who can in Settings.</p>}
            </div>
          )}

          {stage === 4 && punched && (
            <div className="scroll" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              <PunchResult p={punched.p} user={punched.user} note={punched.note} onDone={startOver} />
            </div>
          )}

          {stage === 3 && who && (
            <div className="row" style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 40 }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                <Avatar name={who.name} photo={who.photo} size={120} />
                <strong style={{ fontSize: 22 }}>{who.name}</strong>
                {intent === 'time' ? (
                  <div style={{ fontSize: 24, fontWeight: 800, padding: '10px 18px', borderRadius: 16, textAlign: 'center', background: nextIsOut ? 'rgba(220,90,40,.35)' : 'rgba(21,128,61,.35)' }}>
                    {nextIsOut ? 'TIME OUT' : 'TIME IN'}<div style={{ fontSize: 15, fontWeight: 500 }}>{nextIsOut ? 'Uuwi na' : 'Papasok'}</div>
                  </div>
                ) : <span className="muted">{ROLE_NAMES[who.role]}</span>}
              </div>
              <div style={{ transform: 'scale(1.1)', transformOrigin: 'center' }}><PinPad value={pin} onChange={setPin} onEnter={enter} /></div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
