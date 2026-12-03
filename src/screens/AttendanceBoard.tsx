import { useEffect, useState } from 'react';
import { rulesOf, teamPerformance, todayBoard } from '../attendance';
import type { Attendance, RosterDay, User } from '../db';
import { timePlus, type LiveState, type Performance } from '../timecalc';
import { Avatar, useSettings } from '../ui';
import { hm, PeriodPicker, useLastChange, usePeriod } from './AttendancePeriods';

const time = (ms: number) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
const dateTime = (ms: number) => new Date(ms).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
type BoardRow = { user: User; plan?: RosterDay; state: LiveState; recs: Attendance[] };

/** Order on the board: what needs the supervisor first. */
const RANK: Record<LiveState['kind'], number> = { missing: 0, due: 1, 'unrostered-in': 2, in: 3, between: 4, upcoming: 5, absent: 6, done: 7, off: 8 };

/** Plain words for a state. Used on the board and on the kiosk name tiles. */
export function stateText(s: LiveState, graceMin = 10): { text: string; tone: 'ok' | 'warn' | 'bad' | 'mut' } {
  switch (s.kind) {
    case 'missing': return { text: `Not in yet · ${s.minLate} min late (started ${time(s.start)})`, tone: 'bad' };
    case 'due': return { text: `Due now · started ${time(s.start)} (in grace)`, tone: 'warn' };
    case 'in': return s.overMin > 30
      ? { text: `Still in · block ended ${hm(s.overMin)} ago`, tone: 'warn' }
      : { text: `Working since ${time(s.since)}${s.lateMin > 0 ? ` · ${s.lateMin} min late` : ''}`, tone: s.lateMin > graceMin ? 'warn' : 'ok' };
    case 'between': return { text: `On a split-shift gap · back at ${time(s.next)}`, tone: 'mut' };
    case 'upcoming': return { text: `Starts ${time(s.start)}`, tone: 'mut' };
    case 'done': return { text: `Done${s.lateMin > graceMin ? ` · ${s.lateMin} min late` : ''}${s.undertimeMin ? ` · left ${s.undertimeMin} min early` : ''}`, tone: s.undertimeMin || s.lateMin > graceMin ? 'warn' : 'ok' };
    case 'absent': return { text: 'Absent · no time in', tone: 'bad' };
    case 'unrostered-in': return { text: `In since ${time(s.since)} · not on today's roster`, tone: 'warn' };
    case 'off': return { text: s.why === 'rest' ? 'Rest day' : s.why === 'leave' ? 'On leave' : 'Not on the roster', tone: 'mut' };
  }
}
/** Shorter words for the shared kiosk: everyone can see it, so no late minutes. */
export function kioskText(s: LiveState): { text: string; tone: 'ok' | 'warn' | 'mut' } {
  switch (s.kind) {
    case 'in': case 'unrostered-in': return { text: 'Working now', tone: 'ok' };
    case 'due': case 'missing': return { text: `Shift started ${time(s.start)}`, tone: 'warn' };
    case 'upcoming': return { text: `Starts ${time(s.start)}`, tone: 'mut' };
    case 'between': return { text: `Back at ${time(s.next)}`, tone: 'mut' };
    case 'done': return { text: 'Done for today', tone: 'mut' };
    case 'absent': return { text: 'Not timed in', tone: 'mut' };
    case 'off': return { text: s.why === 'rest' ? 'Rest day' : s.why === 'leave' ? 'On leave' : 'Not timed in', tone: 'mut' };
  }
}
const toneColor = { ok: 'var(--ok)', warn: 'var(--warn)', bad: 'var(--bad)', mut: 'var(--mut)' };

/** Today's board, refreshed every 30 seconds and whenever a punch or the roster changes. */
export function useBoard() {
  const [b, setB] = useState<{ day: string; rows: BoardRow[]; forgot: Attendance[] } | null>(null);
  const [tick, setTick] = useState(0);
  const att = useLastChange('attendance');
  const ros = useLastChange('roster');
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => { let live = true; todayBoard().then((x) => live && setB(x)); return () => { live = false; }; }, [att, ros, tick]);
  return b;
}

/** Supervisor: who is in, who is late or missing, who is due, who forgot to time out. */
export function TodayBoard({ onSetOut }: { onSetOut: (r: Attendance) => void }) {
  const b = useBoard();
  const grace = rulesOf(useSettings()).graceMin;
  if (!b) return null;
  const rows = [...b.rows].sort((x, y) => RANK[x.state.kind] - RANK[y.state.kind] || x.user.name.localeCompare(y.user.name));
  const n = (k: LiveState['kind'][]) => b.rows.filter((r) => k.includes(r.state.kind)).length;
  const lateIn = b.rows.filter((r) => (r.state.kind === 'in' || r.state.kind === 'done') && r.state.lateMin > grace).length;
  const tiles: [string, number, string?][] = [
    ['Working now', n(['in', 'unrostered-in'])],
    ['Not in yet (late)', n(['missing']), 'var(--bad)'],
    ['Due now (grace)', n(['due']), 'var(--warn)'],
    ['Came in late', lateIn, 'var(--warn)'],
    ['Coming later', n(['upcoming', 'between'])],
    ['Absent', n(['absent']), 'var(--bad)'],
    ['Rest or leave', n(['off'])],
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        {tiles.map(([k, v, c]) => (
          <div key={k} className="glass" style={{ padding: '10px 14px', minWidth: 120 }}><div className="muted small">{k}</div><div style={{ fontSize: 26, fontWeight: 800, color: v ? c : undefined }}>{v}</div></div>
        ))}
      </div>
      {b.forgot.length > 0 && (
        <section className="glass" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong style={{ color: 'var(--warn)' }}>Forgot to time out ({b.forgot.length})</strong>
          {b.forgot.map((r) => (
            <div key={r.id} className="row" style={{ background: 'var(--tile)', borderRadius: 12, padding: '6px 12px' }}>
              <strong style={{ width: 160 }}>{r.name}</strong><span className="grow">Timed in {dateTime(r.in)}</span>
              <button className="btn" style={{ height: 40 }} onClick={() => onSetOut(r)}>Set time out</button>
            </div>
          ))}
        </section>
      )}
      <section className="glass scroll" style={{ padding: 12, flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {!rows.length && <p className="muted" style={{ textAlign: 'center' }}>No staff yet. Add staff in Staff › People and pay.</p>}
        {rows.map(({ user, plan, state, recs }) => {
          const t = stateText(state, grace);
          return (
            <div key={user.id} className="row" style={{ background: 'var(--tile)', borderRadius: 14, padding: '8px 12px', gap: 12, borderLeft: `4px solid ${toneColor[t.tone]}` }}>
              <Avatar name={user.name} photo={user.photo} size={40} />
              <strong style={{ width: 150 }}>{user.name}</strong>
              <span className="muted" style={{ width: 200 }}>{plan?.kind === 'work' ? plan.blocks.map((x) => `${x.start}–${x.end}`).join(', ') : plan?.kind === 'rest' ? 'Rest day' : plan?.kind === 'leave' ? 'Leave' : 'Not rostered'}</span>
              <span className="grow" style={{ fontWeight: 600, color: toneColor[t.tone] }}>{t.text}</span>
              <span className="muted small">{recs.map((x) => `${time(x.in)} → ${x.out ? timePlus(x.out, x.in) : '…'}`).join(', ')}</span>
            </div>
          );
        })}
      </section>
    </div>
  );
}

const Bar = ({ pct, good = 90, ok = 75 }: { pct: number; good?: number; ok?: number }) => (
  <div className="row" style={{ gap: 8, minWidth: 140 }}>
    <div style={{ flex: 1, height: 8, borderRadius: 4, background: 'var(--tile)' }}><div style={{ width: `${pct}%`, height: '100%', borderRadius: 4, background: pct >= good ? 'var(--ok)' : pct >= ok ? 'var(--warn)' : 'var(--bad)' }} /></div>
    <strong style={{ width: 42, textAlign: 'right' }}>{pct}%</strong>
  </div>
);

/** Supervisor: how reliable each person was over a pay period or a whole month. */
export function PerformanceView() {
  const { p, isCurrent, back, fwd } = usePeriod();
  const [month, setMonth] = useState(false);
  const att = useLastChange('attendance');
  const ros = useLastChange('roster');
  const [data, setData] = useState<{ user: User; perf: Performance; fixes: number }[]>([]);
  const days = (() => {
    if (!p) return [];
    const [y, m] = p.from.split('-').map(Number);
    const from = month ? 1 : Number(p.from.slice(8)), to = month ? new Date(y, m, 0).getDate() : Number(p.to.slice(8));
    return Array.from({ length: to - from + 1 }, (_, i) => `${p.from.slice(0, 8)}${String(from + i).padStart(2, '0')}`);
  })();
  useEffect(() => { if (days.length) teamPerformance(days).then(setData); }, [days[0], days.length, att, ros]);
  if (!p) return null;
  const ranked = [...data].sort((a, b) => b.perf.attendancePct + b.perf.punctualPct - (a.perf.attendancePct + a.perf.punctualPct) || a.user.name.localeCompare(b.user.name));
  const label = month ? new Date(p.from + 'T12:00:00').toLocaleDateString('en-PH', { month: 'long', year: 'numeric' }) : p.label;
  return (
    <section className="glass scroll" style={{ padding: 12, flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div><strong>Staff performance · {label}</strong><div className="muted small">Counts days already worked or missed. On time means within the grace.</div></div>
        <div className="row">
          <div className="glass row" style={{ padding: 4, borderRadius: 14, gap: 4 }}>
            <button className={`btn ${!month ? 'primary' : 'ghost'}`} style={{ height: 36, border: 0 }} onClick={() => setMonth(false)}>Pay period</button>
            <button className={`btn ${month ? 'primary' : 'ghost'}`} style={{ height: 36, border: 0 }} onClick={() => setMonth(true)}>Whole month</button>
          </div>
          <PeriodPicker label={p.label} isCurrent={isCurrent} back={back} fwd={fwd} />
        </div>
      </div>
      <table>
        <thead><tr><th>Name</th><th>Attendance</th><th>On time</th><th className="num">Late (times)</th><th className="num">Late min</th><th className="num">Absent</th><th className="num">Undertime</th><th className="num">OT</th><th className="num">Fixes asked</th><th className="num">Not rostered</th></tr></thead>
        <tbody>
          {ranked.map(({ user, perf: x, fixes }) => (
            <tr key={user.id}>
              <td><span className="row" style={{ gap: 8 }}><Avatar name={user.name} photo={user.photo} size={28} /><strong>{user.name}</strong></span></td>
              <td>{x.rostered ? <Bar pct={x.attendancePct} good={95} ok={85} /> : <span className="muted">–</span>}</td>
              <td>{x.blocks ? <Bar pct={x.punctualPct} /> : <span className="muted">–</span>}</td>
              <td className="num" style={{ color: x.late ? 'var(--warn)' : undefined }}>{x.late}</td>
              <td className="num">{hm(x.lateMin)}</td>
              <td className="num" style={{ color: x.absent ? 'var(--bad)' : undefined }}>{x.absent}{x.rostered ? <span className="muted small"> / {x.rostered}</span> : ''}</td>
              <td className="num">{hm(x.undertimeMin)}</td>
              <td className="num">{hm(x.otMin)}</td>
              <td className="num">{fixes || ''}</td>
              <td className="num">{x.unrostered || ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
