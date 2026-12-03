import { Backdrop } from './Backdrop';
import { terminal } from '../terminal';
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { can, checkPin, lockedFor } from '../auth';
import { fixTime, hoursText, isForgotten, minutes, openRecord, punch, punchAllowed, records, scheduleNote, toCsv, weekStart, type Punch } from '../attendance';
import { timePlus } from '../timecalc';
import { FixInbox, MyPeriods, TeamPeriod } from './AttendancePeriods';
import { kioskText, PerformanceView, TodayBoard, useBoard } from './AttendanceBoard';

type View = 'today' | 'period' | 'performance' | 'records';
const VIEWS: [View, string][] = [['today', 'Today'], ['period', 'Pay period'], ['performance', 'Performance'], ['records', 'Punches']];
import { db, type Attendance, type User } from '../db';
import { Avatar, useToast, useUser } from '../ui';
import { PinPad } from './Lock';

const time = (ms: number) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
const date = (ms: number) => new Date(ms).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' });
const greet = (ms: number) => { const h = new Date(ms).getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
const BIG = { fontSize: 22 };

export function PunchResult({ p, user, note, onDone }: { p: Punch; user: User; note?: string; onDone: () => void }) {
  const at = p.kind === 'out' ? p.rec.out! : p.rec.in;
  const color = p.kind === 'in' ? 'rgba(21,128,61,.35)' : p.kind === 'out' ? 'rgba(220,90,40,.35)' : 'var(--tile2)';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minHeight: 0, flex: 1 }}>
      <div style={{ background: color, borderRadius: 24, padding: 24, textAlign: 'center' }}>
        <div style={{ fontSize: 24 }}>{greet(at)}, {user.name}!</div>
        <div style={{ fontSize: 40, fontWeight: 800, margin: '8px 0' }}>
          {p.kind === 'in' ? `✓ TIME IN  ${time(at)}` : p.kind === 'out' ? `✓ TIME OUT  ${time(at)}` : 'Already recorded'}
        </div>
        {note && p.kind === 'in' && <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 6 }}>{note}</div>}
        <div style={{ fontSize: 20 }}>
          {p.kind === 'in' ? 'Have a good shift.' : p.kind === 'out' ? `You worked ${hoursText(minutes(p.rec))}. Ingat pauwi!` : `Your last time ${p.rec.out ? 'out' : 'in'} was at ${time(p.rec.out ?? p.rec.in)}, less than a minute ago.`}
        </div>
      </div>
      <MyPeriods user={user} />
      <button className="btn primary" style={{ height: 72, fontSize: 24 }} onClick={onDone}>Done</button>
    </div>
  );
}

/** Under each name on the kiosk: working, due, late, or when the shift starts. */
export function TileState({ u, board, working }: { u: User; board: ReturnType<typeof useBoard>; working: boolean }) {
  const row = board?.rows.find((r) => r.user.uid === u.uid);
  const t = row ? kioskText(row.state) : { text: working ? 'Working now' : 'Not timed in', tone: working ? 'ok' : 'mut' };
  const color = { ok: 'var(--ok)', warn: 'var(--warn)', mut: 'var(--mut)' }[t.tone];
  return <span style={{ fontSize: 15, fontWeight: 600, color, lineHeight: 1.25 }}>{working || row?.state.kind === 'in' ? '● ' : '○ '}{t.text}</span>;
}

/**
 * The attendance page: tap your name, enter your PIN, and it records TIME IN or TIME OUT.
 * Then it shows only your own records, and goes back by itself after 20 seconds.
 */
export function AttendanceKiosk({ onExit }: { onExit?: () => void }) {
  const toast = useToast();
  const users = useLiveQuery(() => db.users.filter((u) => u.active).sortBy('name'), []) ?? [];
  const [who, setWho] = useState<User | null>(null);
  const [pin, setPin] = useState('');
  const [result, setResult] = useState<Punch | null>(null);
  const [note, setNote] = useState('');
  const [now, setNow] = useState(Date.now());
  const working = useLiveQuery(async () => new Set((await db.attendance.filter((r) => !r.out && !isForgotten(r)).toArray()).map((r) => r.userUid)), []) ?? new Set<string>();
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(t); }, []);
  const board = useBoard();
  const reset = () => { setWho(null); setPin(''); setResult(null); };
  useEffect(() => { if (!result) return; const t = setTimeout(reset, 20_000); return () => clearTimeout(t); }, [result]);
  const nextIsOut = who ? working.has(who.uid!) : false;

  const enter = async (v = pin) => {
    if (!who) return;
    if (!(await checkPin(who, v))) {
      const wait = lockedFor(who.uid!);
      toast({ text: wait ? `Too many wrong PINs. Wait ${wait} seconds.` : 'Wrong PIN. Try again.', bad: true });
      return setPin('');
    }
    setPin('');
    const ok = await punchAllowed();
    if (!ok.ok) return toast({ text: ok.why, bad: true });
    const p = await punch(who);
    setNote(p.kind === 'in' ? await scheduleNote(who.uid!, p.rec.in) : '');
    setResult(p);
  };

  return (
    <div className="signin" style={{ position: 'relative', height: '100%', padding: 16, display: 'flex', boxSizing: 'border-box' }}>
      <Backdrop photo={terminal().photo} />
      <section className="glass" style={{ position: 'relative', zIndex: 1, flex: 1, padding: 24, display: 'flex', flexDirection: 'column', gap: 16, minHeight: 0 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h1 style={{ fontSize: 34 }}>Attendance</h1>
            <div style={{ fontSize: 20 }} className="muted">{new Date(now).toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric' })} · <strong style={{ color: 'var(--ink)' }}>{time(now)}</strong></div>
          </div>
          {onExit && !result && <button className="btn" style={{ height: 56, fontSize: 18 }} onClick={() => (who ? reset() : onExit())}>{who ? '‹ Back' : '‹ Back to sign in'}</button>}
        </div>

        {result && who ? <PunchResult p={result} user={who} note={note} onDone={reset} /> : !who ? (
          <>
            <div style={{ fontSize: 24 }}>1. Tap your name</div>
            <div className="scroll" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12, alignContent: 'start' }}>
              {users.map((u) => (
                <button key={u.id} className="card" onClick={() => setWho(u)} style={{ minHeight: 100, flexDirection: 'row', alignItems: 'center', gap: 14, fontSize: 26, fontWeight: 700 }}>
                  <Avatar name={u.name} photo={u.photo} size={72} />
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                    {u.name}
                    <TileState u={u} board={board} working={working.has(u.uid!)} />
                  </span>
                </button>
              ))}
              {!users.length && <p className="muted" style={BIG}>No staff yet. A supervisor adds staff in Settings.</p>}
            </div>
          </>
        ) : (
          <div className="row" style={{ alignItems: 'flex-start', gap: 32, justifyContent: 'center', flex: 1 }}>
            <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 360 }}>
              <div style={{ fontSize: 30, fontWeight: 700 }}>{who.name}</div>
              <div style={{ fontSize: 26, fontWeight: 800, padding: '14px 18px', borderRadius: 18, background: nextIsOut ? 'rgba(220,90,40,.35)' : 'rgba(21,128,61,.35)' }}>
                {nextIsOut ? 'TIME OUT' : 'TIME IN'}<div style={{ fontSize: 16, fontWeight: 500 }}>{nextIsOut ? 'Uuwi na' : 'Papasok'}</div>
              </div>
              <div style={{ fontSize: 22 }}>2. Enter your PIN, then press OK</div>
            </div>
            <div style={{ transform: 'scale(1.15)', transformOrigin: 'top center', marginTop: 8 }}>
              <PinPad value={pin} onChange={setPin} onEnter={enter} />
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

/** Attendance tab after sign-in: staff see their own records; a supervisor sees everyone and fixes times. */
export default function AttendanceTab() {
  const user = useUser()!;
  const toast = useToast();
  const open = useLiveQuery(() => openRecord(user.uid!), [user.uid]);
  if (!can(user, 'team')) {
    return (
      <>
        <div className="head"><div className="grow"><div className="muted small">Only you can see your records</div><h1 style={{ fontSize: 28 }}>My attendance</h1></div>
          <button className="btn primary" style={{ height: 64, fontSize: 22, padding: '0 28px', background: open ? 'rgb(200,90,40)' : 'rgb(21,128,61)', borderColor: 'transparent' }}
            onClick={async () => {
              const ok = await punchAllowed();
              if (!ok.ok) return toast({ text: ok.why, bad: true });
              const p = await punch(user);
              const n = p.kind === 'in' ? ' · ' + (await scheduleNote(user.uid!, p.rec.in)) : '';
              toast({ text: p.kind === 'again' ? 'Already recorded a minute ago' : `TIME ${p.kind.toUpperCase()} at ${time(Date.now())}${n}` });
            }}>
            {open ? `TIME OUT · in since ${time(open.in)}` : 'TIME IN'}
          </button>
        </div>
        <section className="glass" style={{ padding: 18, flex: 1, minHeight: 0, display: 'flex' }}><MyPeriods user={user} /></section>
      </>
    );
  }
  return <TeamAttendance />;
}

function TeamAttendance() {
  const toast = useToast();
  const [weeksBack, setWeeksBack] = useState(0);
  const from = weekStart() - weeksBack * 7 * 86_400_000, to = from + 7 * 86_400_000;
  const recs = (useLiveQuery(() => records(from), [from]) ?? []).filter((r) => r.in < to);
  const [fixing, setFixing] = useState<Attendance | null>(null);
  const [outAt, setOutAt] = useState('');
  const totals = new Map<string, { name: string; min: number; open: number }>();
  for (const r of recs) {
    const t = totals.get(r.userUid) ?? { name: r.name, min: 0, open: 0 };
    if (r.out) t.min += minutes(r); else t.open++;
    totals.set(r.userUid, t);
  }
  const local = (ms: number) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000); return d.toISOString().slice(0, 16); };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([toCsv([...recs].reverse())], { type: 'text/csv' }));
    a.download = `attendance-${new Date(from).toISOString().slice(0, 10)}.csv`; a.click();
  };
  const [view, setView] = useState<View>(() => { try { return (localStorage.getItem('smartpos.attView') as View) || 'today'; } catch { return 'today'; } });
  const pick = (v: View) => { setView(v); try { localStorage.setItem('smartpos.attView', v); } catch { /* private mode */ } };
  const startFix = (r: Attendance) => { setFixing(r); setOutAt(local(Math.min(Date.now(), r.in + 8 * 3600_000))); };
  return (
    <>
      <div className="head">
        <div className="grow"><div className="muted small">Everyone's time in and out · staff only see their own</div><h1 style={{ fontSize: 28 }}>Attendance</h1></div>
        <div className="glass row" role="tablist" style={{ padding: 4, borderRadius: 14, gap: 4 }}>
          {VIEWS.map(([v, label]) => <button key={v} role="tab" aria-selected={view === v} className={`btn ${view === v ? 'primary' : 'ghost'}`} style={{ height: 40, border: 0 }} onClick={() => pick(v)}>{label}</button>)}
        </div>
      </div>
      <FixInbox />
      {view === 'today' && <TodayBoard onSetOut={startFix} />}
      {view === 'period' && <TeamPeriod />}
      {view === 'performance' && <PerformanceView />}
      {view === 'records' && (<>
      <div className="row" style={{ gap: 10 }}>
        <div className="glass row" style={{ padding: 4, borderRadius: 14, gap: 4 }}>
          <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Previous week" onClick={() => setWeeksBack(weeksBack + 1)}>‹</button>
          <div style={{ minWidth: 150, textAlign: 'center', fontWeight: 600 }}>{weeksBack === 0 ? 'This week' : `Week of ${date(from)}`}</div>
          <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Next week" disabled={weeksBack === 0} onClick={() => setWeeksBack(weeksBack - 1)}>›</button>
        </div>
        <span className="grow" />
        <button className="btn" onClick={download}>Download punches CSV</button>
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
        {[...totals.values()].map((t) => (
          <div key={t.name} className="glass" style={{ padding: '10px 14px', minWidth: 170 }}><div className="muted small">{t.name}</div><div style={{ fontSize: 20, fontWeight: 700 }}>{hoursText(t.min)}</div>{t.open > 0 && <div className="small" style={{ color: 'var(--warn)' }}>{t.open} open</div>}</div>
        ))}
      </div>
      <section className="glass scroll" style={{ padding: 12, flex: 1 }}>
        {!recs.length && <p className="muted" style={{ textAlign: 'center' }}>No time records this week.</p>}
        {recs.length > 0 && (
          <table>
            <thead><tr><th>Name</th><th>Day</th><th>Time in</th><th>Time out</th><th className="num">Hours</th><th></th></tr></thead>
            <tbody>
              {recs.map((r) => (
                <tr key={r.id}>
                  <td><strong>{r.name}</strong>{r.fixedBy && <div className="muted small">fixed by {r.fixedBy}</div>}</td>
                  <td>{date(r.in)}</td>
                  <td>{time(r.in)}</td>
                  <td>{r.out ? timePlus(r.out, r.in) : isForgotten(r) ? <span className="chip warn">Forgot to time out</span> : <span className="chip ok">Working</span>}</td>
                  <td className="num">{r.out ? hoursText(minutes(r)) : ''}</td>
                  <td className="num">{!r.out && <button className="btn" style={{ height: 40 }} onClick={() => startFix(r)}>Set time out</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      </>)}
      {fixing && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Set time out">
          <div className="glass" style={{ width: 420, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h2 style={{ fontSize: 22 }}>Set time out for {fixing.name}</h2>
            <p className="muted" style={{ margin: 0 }}>Timed in {date(fixing.in)} at {time(fixing.in)}. Your name is saved with the change.</p>
            <label className="f">Time out<input className="fld" type="datetime-local" value={outAt} onChange={(e) => setOutAt(e.target.value)} /></label>
            <div className="row">
              <button className="btn grow" onClick={() => setFixing(null)}>Cancel</button>
              <button className="btn primary grow" onClick={async () => {
                try { await fixTime(fixing.id!, { out: new Date(outAt).getTime() }); setFixing(null); toast({ text: 'Time out saved' }); } catch (e) { toast({ text: (e as Error).message, bad: true }); }
              }}>Save</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
