import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { decideFix, periodCsv, periodRows, requestFix } from '../attendance';
import { db, today, type Attendance, type RosterDay, type User } from '../db';
import { periodOf, previousPeriod, timePlus, type DayResult } from '../timecalc';
import { useToast } from '../ui';

type Row = { day: string; plan?: RosterDay; recs: Attendance[]; result: DayResult; holiday?: import('../holidays').Holiday };
const time = (ms: number) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
const dayLabel = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' });
export const hm = (min: number) => (min ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}` : '–');

/** Changes whenever any record in the table is added or edited, so period totals recompute. */
export const useLastChange = (t: 'attendance' | 'roster') => useLiveQuery(async () => `${await db[t].count()}:${(await db[t].orderBy('updatedAt').last())?.updatedAt ?? 0}`, [t]);

export function totalsOf(rows: Row[]) {
  const t = { days: 0, paid: 0, ot: 0, night: 0, late: 0, under: 0, absent: 0, off: 0 };
  for (const { result: r } of rows) {
    if (r.paidMin) t.days++;
    t.paid += r.paidMin; t.ot += r.otMin; t.night += r.nightMin; t.late += r.chargedLateMin; t.under += r.undertimeMin;
    if (r.absent) t.absent++;
    if (r.offRoster) t.off++;
  }
  return t;
}

/** Current pay period (1 to 15, 16 to end) and earlier ones. */
export function usePeriod() {
  const [p, setP] = useState<{ from: string; to: string; label: string } | null>(null);
  const [cur, setCur] = useState('');
  useEffect(() => { today().then((d) => { setCur(periodOf(d).from); setP(periodOf(d)); }); }, []);
  const back = () => p && setP(previousPeriod(p));
  const fwd = () => { if (!p) return; const [y, m, d] = p.to.split('-').map(Number); const n = new Date(y, m - 1, d + 1); setP(periodOf(`${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`)); };
  return { p, isCurrent: !!p && p.from === cur, back, fwd };
}

export function PeriodPicker({ label, isCurrent, back, fwd }: { label: string; isCurrent: boolean; back: () => void; fwd: () => void }) {
  return (
    <div className="glass row" style={{ padding: 4, borderRadius: 14, gap: 4 }}>
      <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Previous pay period" onClick={back}>‹</button>
      <div style={{ minWidth: 150, textAlign: 'center', fontWeight: 600 }}>{label}{isCurrent ? ' · now' : ''}</div>
      <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Next pay period" disabled={isCurrent} onClick={fwd}>›</button>
    </div>
  );
}

const Tile = ({ k, v, warn }: { k: string; v: string | number; warn?: boolean }) => (
  <div className="glass" style={{ padding: '10px 14px', minWidth: 120 }}><div className="muted small">{k}</div><div style={{ fontSize: 22, fontWeight: 700, color: warn ? 'var(--warn)' : undefined }}>{v}</div></div>
);

/** A staff member's own pay period: each day against the roster, the totals, and asking for a time fix. */
export function MyPeriods({ user }: { user: User }) {
  const { p, isCurrent, back, fwd } = usePeriod();
  const fixes = useLiveQuery(() => db.fixes.where('userUid').equals(user.uid!).toArray(), [user.uid]) ?? [];
  const att = useLastChange('attendance');
  const ros = useLastChange('roster');
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { if (p) periodRows(user.uid!, p).then(setRows); }, [p?.from, user.uid, att, ros, fixes.length]);
  const [ask, setAsk] = useState<Row | null>(null);
  const [now, setNow] = useState('');
  useEffect(() => { today().then(setNow); }, []);
  if (!p) return null;
  const t = totalsOf(rows);
  const shown = rows.filter((r) => r.plan || r.recs.length);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0, flex: 1 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 22 }}>My pay period</h2>
        <PeriodPicker label={p.label} isCurrent={isCurrent} back={back} fwd={fwd} />
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <Tile k="Days worked" v={t.days} /><Tile k="Paid hours" v={hm(t.paid)} /><Tile k="Overtime" v={hm(t.ot)} /><Tile k="Night (10pm–6am)" v={hm(t.night)} />
        <Tile k="Late (charged)" v={hm(t.late)} warn={t.late > 0} /><Tile k="Undertime" v={hm(t.under)} warn={t.under > 0} /><Tile k="Absent" v={t.absent} warn={t.absent > 0} />
      </div>
      <div className="scroll" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {!shown.length && <p className="muted" style={{ fontSize: 20 }}>Nothing rostered or recorded in this period yet.</p>}
        {shown.map((r) => {
          const pending = fixes.filter((f) => f.day === r.day && f.status === 'pending').length;
          const last = fixes.filter((f) => f.day === r.day && f.status !== 'pending').sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))[0];
          return (
            <div key={r.day} className="row" style={{ background: 'var(--tile)', borderRadius: 16, padding: '10px 14px', fontSize: 17, gap: 14, flexWrap: 'wrap' }}>
              <span style={{ width: 120, fontWeight: 700 }}>{dayLabel(r.day)}</span>
              <span style={{ width: 190 }} className="muted">{!r.plan ? 'Not rostered' : r.plan.kind !== 'work' ? (r.plan.kind === 'rest' ? 'Rest day' : 'Leave') : r.result.blocks.map((b) => `${time(b.start)}–${timePlus(b.end, b.start)}`).join(', ')}</span>
              <span className="grow">{r.recs.length ? r.recs.map((x) => `${time(x.in)} → ${x.out ? timePlus(x.out, x.in) : '…'}`).join(', ') : r.result.absent ? <span className="chip warn">Absent</span> : ''}
                {r.result.chargedLateMin > 0 && <span className="chip warn" style={{ marginLeft: 6 }}>late {r.result.chargedLateMin}m</span>}
                {r.result.undertimeMin > 0 && <span className="chip warn" style={{ marginLeft: 6 }}>under {r.result.undertimeMin}m</span>}
                {r.result.otMin > 0 && <span className="chip ok" style={{ marginLeft: 6 }}>OT {hm(r.result.otMin)}</span>}
                {r.result.split.total.nightOt > 0 && <span className="chip ok" style={{ marginLeft: 6 }}>Night OT {hm(r.result.split.total.nightOt)}</span>}
                {r.holiday && <span className="chip warn" style={{ marginLeft: 6 }} title={r.holiday.name}>{r.holiday.kind === 'regular-holiday' ? 'Regular holiday' : 'Special holiday'}</span>}
                {r.result.offRoster && <span className="chip warn" style={{ marginLeft: 6 }}>not rostered</span>}
              </span>
              <strong style={{ width: 60, textAlign: 'right' }}>{hm(r.result.paidMin)}</strong>
              {r.day > now ? null : pending ? <span className="chip">Fix asked · waiting</span>
                : <button className="btn" style={{ height: 40 }} onClick={() => setAsk(r)}>Request fix</button>}
              {!pending && last && <span className={`chip ${last.status === 'approved' ? 'ok' : 'warn'}`}>Fix {last.status}{last.decidedBy ? ` by ${last.decidedBy}` : ''}</span>}
            </div>
          );
        })}
      </div>
      {ask && <FixDialog user={user} row={ask} onClose={() => setAsk(null)} />}
    </div>
  );
}

const local = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function FixDialog({ user, row, onClose }: { user: User; row: Row; onClose: () => void }) {
  const toast = useToast();
  const rec = row.recs.find((r) => !r.out) ?? row.recs[0];
  const b = row.result.blocks[0];
  const [inAt, setIn] = useState(rec ? local(rec.in) : b ? local(b.start) : '');
  const [outAt, setOut] = useState(rec?.out ? local(rec.out) : b ? local(b.end) : '');
  const [reason, setReason] = useState('');
  const send = async () => {
    try {
      const wantIn = inAt ? new Date(inAt).getTime() : undefined, wantOut = outAt ? new Date(outAt).getTime() : undefined;
      await requestFix(user, row.day, {
        attendanceUid: rec?.uid,
        wantIn: rec && wantIn === rec.in ? undefined : wantIn,
        wantOut: rec && wantOut === rec.out ? undefined : wantOut,
        reason,
      });
      toast({ text: 'Sent to your supervisor' }); onClose();
    } catch (e) { toast({ text: (e as Error).message, bad: true }); }
  };
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Request a time fix">
      <div className="glass" style={{ width: 460, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 style={{ fontSize: 22 }}>Request a time fix · {dayLabel(row.day)}</h2>
        <p className="muted" style={{ margin: 0 }}>{rec ? `Recorded: in ${time(rec.in)}, out ${rec.out ? time(rec.out) : 'none'}.` : 'No time in was recorded this day.'} Your supervisor approves or declines it.</p>
        <label className="f">Time in should be<input className="fld" type="datetime-local" value={inAt} onChange={(e) => setIn(e.target.value)} /></label>
        <label className="f">Time out should be<input className="fld" type="datetime-local" value={outAt} onChange={(e) => setOut(e.target.value)} /></label>
        <label className="f">Reason<input className="fld" placeholder="e.g. Forgot to time out, tablet was off" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <div className="row"><button className="btn grow" onClick={onClose}>Cancel</button><button className="btn primary grow" onClick={send}>Send request</button></div>
      </div>
    </div>
  );
}

/** Supervisor: time-fix requests waiting for a decision. */
export function FixInbox() {
  const toast = useToast();
  const pending = useLiveQuery(() => db.fixes.where('status').equals('pending').sortBy('createdAt'), []) ?? [];
  const recs = useLiveQuery(() => db.attendance.where('uid').anyOf(pending.map((f) => f.attendanceUid ?? '-')).toArray(), [pending.map((f) => f.id).join()]) ?? [];
  if (!pending.length) return null;
  const go = async (id: number, ok: boolean) => { try { await decideFix(id, ok); toast({ text: ok ? 'Approved and applied' : 'Declined' }); } catch (e) { toast({ text: (e as Error).message, bad: true }); } };
  return (
    <section className="glass" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <strong>Time-fix requests ({pending.length})</strong>
      {pending.map((f) => {
        const r = recs.find((x) => x.uid === f.attendanceUid);
        return (
          <div key={f.id} className="row" style={{ background: 'var(--tile)', borderRadius: 12, padding: '8px 12px', gap: 12, flexWrap: 'wrap' }}>
            <strong style={{ width: 120 }}>{f.name}</strong>
            <span style={{ width: 110 }}>{dayLabel(f.day)}</span>
            <span className="grow">
              {r ? `Recorded ${time(r.in)} → ${r.out ? timePlus(r.out, r.in) : 'no out'}` : 'No punch recorded'}
              {' · wants '}{f.wantIn !== undefined ? `in ${time(f.wantIn)}` : ''}{f.wantIn !== undefined && f.wantOut !== undefined ? ', ' : ''}{f.wantOut !== undefined ? `out ${timePlus(f.wantOut, f.wantIn ?? r?.in ?? f.wantOut)}` : ''}
              <div className="muted small">“{f.reason}”</div>
            </span>
            <button className="btn" style={{ height: 40 }} onClick={() => go(f.id!, false)}>Decline</button>
            <button className="btn primary" style={{ height: 40 }} onClick={() => go(f.id!, true)}>Approve</button>
          </div>
        );
      })}
    </section>
  );
}

/** Supervisor: everyone's totals for a pay period, against the roster. */
export function TeamPeriod() {
  const { p, isCurrent, back, fwd } = usePeriod();
  const users = useLiveQuery(() => db.users.filter((u) => u.active).sortBy('name'), []) ?? [];
  const att = useLastChange('attendance');
  const ros = useLastChange('roster');
  const [data, setData] = useState<{ u: User; t: ReturnType<typeof totalsOf> }[]>([]);
  useEffect(() => { if (p) Promise.all(users.map(async (u) => ({ u, t: totalsOf(await periodRows(u.uid!, p)) }))).then(setData); }, [p?.from, users.length, att, ros]);
  if (!p) return null;
  return (
    <section className="glass scroll" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div><strong>Pay period totals (from the roster)</strong><div className="muted small">The spreadsheet has one row per person per day: the input for payroll.</div></div>
        <div className="row">
          <button className="btn" onClick={async () => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([await periodCsv(p)], { type: 'text/csv' }));
            a.download = `attendance-${p.from}-to-${p.to}.csv`; a.click();
          }}>Download period CSV</button>
          <PeriodPicker label={p.label} isCurrent={isCurrent} back={back} fwd={fwd} />
        </div>
      </div>
      <table>
        <thead><tr><th>Name</th><th className="num">Days</th><th className="num">Paid h</th><th className="num">OT</th><th className="num">Night</th><th className="num">Late</th><th className="num">Under</th><th className="num">Absent</th><th className="num">Not rostered</th></tr></thead>
        <tbody>
          {data.map(({ u, t }) => (
            <tr key={u.id}><td><strong>{u.name}</strong></td><td className="num">{t.days}</td><td className="num">{hm(t.paid)}</td><td className="num">{hm(t.ot)}</td><td className="num">{hm(t.night)}</td>
              <td className="num" style={{ color: t.late ? 'var(--warn)' : undefined }}>{hm(t.late)}</td><td className="num" style={{ color: t.under ? 'var(--warn)' : undefined }}>{hm(t.under)}</td>
              <td className="num" style={{ color: t.absent ? 'var(--warn)' : undefined }}>{t.absent}</td><td className="num">{t.off || ''}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
