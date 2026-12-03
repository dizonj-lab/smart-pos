import { Fragment, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { can, roleName, tabsFor } from '../auth';
import { db, today, type PayRate, type User } from '../db';
import { peso } from '../money';
import { CATEGORY_LABEL, dailyRate, dayTypeLabel, DEFAULT_DAYS_PER_YEAR, multiplier, payroll, payrollCsv, type Payslip } from '../payroll';
import { periodOf, previousPeriod } from '../timecalc';
import { Avatar, useSettings, useToast, useUser } from '../ui';
import AttendanceTab from './Attendance';
import { useLastChange } from './AttendancePeriods';
import { AttendanceRulesPanel } from './AttendanceSettings';
import { hm } from './HoursTable';
import Roster from './Roster';
import { AccessPanel, HolidaysPanel, UsersPanel } from './Settings';

/**
 * Staff: everything about the people in one place. Attendance and the roster for everyone who may see them;
 * people, pay rates, payroll and the rules behind them for supervisors.
 */
export type StaffView = 'attendance' | 'roster' | 'people' | 'payroll' | 'rules';
const VIEWS: [StaffView, string][] = [['attendance', 'Attendance'], ['roster', 'Roster'], ['people', 'People and pay'], ['payroll', 'Payroll'], ['rules', 'Rules and holidays']];
const KEY = 'smartpos.staffView';

export default function Staff({ start }: { start?: StaffView }) {
  const user = useUser()!;
  const boss = can(user, 'settings');
  const allowed = VIEWS.filter(([k]) => (k === 'attendance' ? tabsFor(user.role).includes('attendance') || boss : k === 'roster' ? tabsFor(user.role).includes('roster') : boss));
  const [view, setView] = useState<StaffView>(() => {
    if (start) return start;
    try { const v = localStorage.getItem(KEY) as StaffView; return allowed.some(([k]) => k === v) ? v : 'attendance'; } catch { return 'attendance'; }
  });
  useEffect(() => { if (start) setView(start); }, [start]);
  const pick = (v: StaffView) => { setView(v); try { localStorage.setItem(KEY, v); } catch { /* private mode */ } };
  const shown = allowed.some(([k]) => k === view) ? view : allowed[0]?.[0] ?? 'attendance';
  return (
    <>
      {allowed.length > 1 && (
        <div role="tablist" aria-label="Staff sections" className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {allowed.map(([k, l]) => <button key={k} role="tab" aria-selected={shown === k} className={'pill' + (shown === k ? ' on' : '')} onClick={() => pick(k)}>{l}</button>)}
        </div>
      )}
      {shown === 'attendance' && <AttendanceTab />}
      {shown === 'roster' && <Roster />}
      {shown === 'people' && <People />}
      {shown === 'payroll' && <Payroll />}
      {shown === 'rules' && <Rules />}
    </>
  );
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function People() {
  return (
    <>
      <div className="head"><div className="grow"><div className="muted small">Only supervisors see pay</div><h1 style={{ fontSize: 28 }}>People and pay</h1></div></div>
      <div className="scroll" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, alignItems: 'start', flex: 1, minHeight: 0 }}>
        <PayPanel />
        <UsersPanel />
        <AccessPanel />
      </div>
    </>
  );
}

/** Employee ID, and a daily or monthly rate with the rest day, for each person. */
function PayPanel() {
  const s = useSettings();
  const toast = useToast();
  const users = useLiveQuery(() => db.users.filter((u) => u.active).sortBy('name'), []) ?? [];
  const dpy = s.daysPerYear || DEFAULT_DAYS_PER_YEAR;
  const setPay = (u: User, patch: Partial<PayRate>) => {
    const p: PayRate = { type: 'daily', rate: 0, ...u.pay, ...patch };
    return db.users.update(u.id!, { pay: p });
  };
  const setId = async (u: User, v: string) => {
    const id = v.trim();
    if (id && users.some((x) => x.id !== u.id && x.empId?.toLowerCase() === id.toLowerCase())) return toast({ text: `${id} is already ${users.find((x) => x.empId?.toLowerCase() === id.toLowerCase())!.name}'s ID`, bad: true });
    await db.users.update(u.id!, { empId: id || undefined });
  };
  return (
    <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, gridColumn: '1 / -1' }}>
      <h2 style={{ fontSize: 20 }}>Employee ID and pay rate</h2>
      <p className="muted small" style={{ margin: 0 }}>
        Enter a <b>daily</b> or a <b>monthly</b> rate. Hourly rate = daily rate ÷ 8. A monthly rate becomes a daily rate as monthly × 12 ÷ {dpy}.
        The rest day is the person's weekly day off: work on it is paid as rest-day work.
      </p>
      <table>
        <thead><tr><th>Employee ID</th><th>Name</th><th>Rate is</th><th>Rate (₱)</th><th>Rest day</th><th className="num">Daily</th><th className="num">Hourly</th></tr></thead>
        <tbody>
          {users.map((u) => {
            const d = u.pay ? dailyRate(u.pay, dpy) : 0;
            return (
              <tr key={u.id}>
                <td><input className="fld" style={{ width: 110, height: 40 }} defaultValue={u.empId ?? ''} key={u.empId ?? ''} placeholder="e.g. K-001" aria-label={`Employee ID of ${u.name}`} onBlur={(e) => { if (e.target.value.trim() !== (u.empId ?? '')) setId(u, e.target.value); }} /></td>
                <td><span className="row" style={{ gap: 8 }}><Avatar name={u.name} photo={u.photo} size={32} /><span><strong>{u.name}</strong><div className="muted small">{roleName(u.role)}</div></span></span></td>
                <td>
                  <select className="fld" style={{ width: 120, height: 40 }} value={u.pay?.type ?? 'daily'} aria-label={`Rate type of ${u.name}`} onChange={(e) => setPay(u, { type: e.target.value as PayRate['type'] })}>
                    <option value="daily">Daily</option><option value="monthly">Monthly</option>
                  </select>
                </td>
                <td><input className="fld num" style={{ width: 120, height: 40 }} inputMode="decimal" key={u.pay?.rate ?? 0} defaultValue={u.pay?.rate ? (u.pay.rate / 100).toFixed(2) : ''} placeholder={u.pay?.type === 'monthly' ? 'e.g. 15650' : 'e.g. 645'} aria-label={`Rate of ${u.name}`}
                  onBlur={(e) => { const v = Math.round(Number(e.target.value.replace(/[₱,\s]/g, '')) * 100); if (Number.isFinite(v) && v >= 0 && v !== (u.pay?.rate ?? 0)) setPay(u, { rate: v }); }} /></td>
                <td>
                  <select className="fld" style={{ width: 130, height: 40 }} value={u.pay?.restDay ?? ''} aria-label={`Rest day of ${u.name}`} onChange={(e) => setPay(u, { restDay: e.target.value === '' ? undefined : Number(e.target.value) })}>
                    <option value="">None set</option>{WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}
                  </select>
                </td>
                <td className="num">{d ? peso(d) : <span className="muted">—</span>}</td>
                <td className="num">{d ? peso(Math.round(d / 8)) : <span className="muted">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <label className="row small" style={{ gap: 8 }}>Days a year for monthly rates
        <select className="fld" style={{ width: 280, height: 40 }} value={dpy} onChange={(e) => db.settings.put({ ...s, daysPerYear: Number(e.target.value) })}>
          <option value={313}>313 (6 days a week)</option><option value={261}>261 (5 days a week)</option><option value={365}>365 (paid every day, incl. rest days)</option>
        </select>
      </label>
    </section>
  );
}

const pct = (m: number) => `${Math.round(m * 1000) / 10}%`;

function Payroll() {
  const [base, setBase] = useState('');
  useEffect(() => { today().then(setBase); }, []);
  const [period, setPeriod] = useState<ReturnType<typeof periodOf> | null>(null);
  useEffect(() => { if (base && !period) setPeriod(periodOf(base)); }, [base]);
  const att = useLastChange('attendance'), ros = useLastChange('roster');
  const users = useLiveQuery(() => db.users.toArray(), []);
  const s = useSettings();
  const [slips, setSlips] = useState<Payslip[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!period) return;
    let live = true;
    setSlips(null);
    payroll(period).then((r) => { if (live) setSlips(r); });
    return () => { live = false; };
  }, [period?.from, att, ros, users, s]);
  if (!period) return null;
  const next = () => { const d = new Date(period.to + 'T12:00:00'); d.setDate(d.getDate() + 1); setPeriod(periodOf(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)); };
  const paid = (slips ?? []).filter((p) => p.rate?.rate);
  const noRate = (slips ?? []).filter((p) => !p.rate?.rate);
  const total = paid.reduce((a, p) => a + p.gross, 0);
  const csv = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([payrollCsv(paid, period)], { type: 'text/csv' }));
    a.download = `payroll-${period.from}-to-${period.to}.csv`; a.click();
  };
  return (
    <>
      <div className="head">
        <div className="grow"><div className="muted small">Paid on the 15th and the 30th · from the roster and time in/out</div><h1 style={{ fontSize: 28 }}>Payroll</h1></div>
        <div className="glass row" style={{ padding: 4, borderRadius: 14, gap: 4 }}>
          <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Previous pay period" onClick={() => setPeriod(previousPeriod(period))}>‹</button>
          <div style={{ minWidth: 150, textAlign: 'center', fontWeight: 600 }}>{period.label} {period.from.slice(0, 4)}</div>
          <button className="btn ghost" style={{ width: 44, padding: 0, border: 0 }} aria-label="Next pay period" onClick={next}>›</button>
        </div>
        <button className="btn primary" disabled={!paid.length} onClick={csv}>Download CSV</button>
      </div>
      <section className="glass scroll" style={{ padding: 12, flex: 1 }}>
        {!slips && <p className="muted">Working it out…</p>}
        {slips && (
          <table>
            <thead><tr><th>ID</th><th>Name</th><th className="num">Daily rate</th><th className="num">Days</th><th className="num">Regular</th><th className="num">OT</th><th className="num">Night diff</th><th className="num">Night diff OT</th><th className="num">On holidays</th><th className="num">Late / under</th><th className="num">Gross pay</th><th></th></tr></thead>
            <tbody>
              {paid.map((p) => (
                <Fragment key={p.user.uid}>
                  <tr onClick={() => setOpen(open === p.user.uid ? null : p.user.uid!)} style={{ cursor: 'pointer' }}>
                    <td className="muted">{p.user.empId ?? ''}</td>
                    <td><strong>{p.user.name}</strong><div className="muted small">{p.rate!.type === 'monthly' ? `${peso(p.rate!.rate)} a month` : 'daily rate'}</div></td>
                    <td className="num">{peso(p.daily)}<div className="muted small">{peso(Math.round(p.hourly))}/h</div></td>
                    <td className="num">{p.daysWorked}{p.absent ? <div className="small" style={{ color: 'var(--bad, #f88)' }}>{p.absent} absent</div> : null}</td>
                    <td className="num">{hm(p.hours.regular)}</td><td className="num">{hm(p.hours.ot)}</td><td className="num">{hm(p.hours.night)}</td><td className="num">{hm(p.hours.nightOt)}</td><td className="num">{hm(p.hours.holiday)}</td>
                    <td className="num">{p.lateMin || p.undertimeMin ? `${hm(p.lateMin)} / ${hm(p.undertimeMin)}` : ''}</td>
                    <td className="num"><strong>{peso(p.gross)}</strong></td>
                    <td className="num">{open === p.user.uid ? '▲' : '▼'}</td>
                  </tr>
                  {open === p.user.uid && (
                    <tr><td colSpan={12} style={{ background: 'var(--tile)' }}><Breakdown p={p} /></td></tr>
                  )}
                </Fragment>
              ))}
              {paid.length > 0 && <tr><td /><td colSpan={9}><strong>Total, {paid.length} {paid.length === 1 ? 'person' : 'people'}</strong></td><td className="num"><strong>{peso(total)}</strong></td><td /></tr>}
            </tbody>
          </table>
        )}
        {slips && !paid.length && <p className="muted" style={{ fontSize: 18 }}>No pay rates yet. Set them in Staff › People and pay.</p>}
        {noRate.length > 0 && <p className="muted small">No pay rate yet: {noRate.map((p) => p.user.name).join(', ')}. Set it in People and pay.</p>}
        <p className="muted small" style={{ margin: '8px 0 0' }}>
          Gross pay before deductions (SSS, PhilHealth, Pag-IBIG, tax) and before any 13th-month pay. Regular hours are 6:00 AM to 9:59 PM and night
          differential hours are 10:00 PM to 5:59 AM; OT is paid time past 8 hours in a work day. Late and undertime are already left out of the hours.
          Tap a person to see each line.
        </p>
      </section>
    </>
  );
}

function Breakdown({ p }: { p: Payslip }) {
  return (
    <div style={{ padding: '6px 4px' }}>
      <table className="small">
        <thead><tr><th>Day type</th><th>Pay item</th><th className="num">Hours</th><th className="num">Rate</th><th className="num">Per hour</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {p.lines.map((l, i) => (
            <tr key={i}><td>{dayTypeLabel(l.kind, l.rest)}</td><td>{CATEGORY_LABEL[l.category]}</td><td className="num">{hm(l.minutes)}</td><td className="num">{pct(l.pct)}</td><td className="num">{peso(Math.round(p.hourly * l.pct))}</td><td className="num">{peso(l.amount)}</td></tr>
          ))}
          <tr><td colSpan={5}><strong>Gross pay</strong></td><td className="num"><strong>{peso(p.gross)}</strong></td></tr>
        </tbody>
      </table>
    </div>
  );
}

const RATE_ROWS: [string, Parameters<typeof multiplier>[0], boolean][] = [
  ['Ordinary work day', 'regular', false], ['Rest day', 'regular', true], ['Special (non-working) day', 'special-holiday', false],
  ['Special day on a rest day', 'special-holiday', true], ['Regular holiday', 'regular-holiday', false], ['Regular holiday on a rest day', 'regular-holiday', true],
];

function Rules() {
  return (
    <>
      <div className="head"><div className="grow"><div className="muted small">Philippine Labor Code</div><h1 style={{ fontSize: 28 }}>Rules and holidays</h1></div></div>
      <div className="scroll" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, alignItems: 'start', flex: 1, minHeight: 0 }}>
        <section className="glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: 20 }}>Pay rates</h2>
          <table className="small">
            <thead><tr><th>Day</th><th className="num">Regular</th><th className="num">OT</th><th className="num">Night diff</th><th className="num">Night diff OT</th></tr></thead>
            <tbody>{RATE_ROWS.map(([l, k, r]) => (
              <tr key={l}><td>{l}</td>{[[false, false], [true, false], [false, true], [true, true]].map(([ot, n], i) => <td key={i} className="num">{pct(multiplier(k, r, ot, n))}</td>)}</tr>
            ))}</tbody>
          </table>
          <p className="muted small" style={{ margin: 0 }}>
            Percent of the hourly rate. Regular hours are 6:00 AM to 9:59 PM; night differential is 10:00 PM to 5:59 AM and adds 10% of that hour's rate.
            Overtime is past 8 paid hours in a work day: +25% on an ordinary day, +30% on rest days and holidays. Holiday hours follow the calendar date
            they fall on, so a shift from Dec 24, 7 PM to Dec 25, 6 AM is paid as Christmas from midnight. A regular holiday not worked is paid 100%
            (8 hours); a special day not worked is unpaid.
          </p>
        </section>
        <HolidaysPanel />
        <AttendanceRulesPanel />
      </div>
    </>
  );
}
