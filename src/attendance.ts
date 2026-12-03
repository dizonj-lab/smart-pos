/**
 * Staff attendance: each person times in and out with their own PIN.
 * A time-in still open after 18 hours counts as a forgotten time-out: the next punch starts a
 * new time-in, and the old one waits for a supervisor to set its time-out.
 */
import { db, getActor, today, type Attendance, type User } from './db';
import { DAY_KIND_LABEL, holidayOn, kindLookup, PH_HOLIDAYS } from './holidays';
import { type HourBucket } from './timecalc';
export const sumBucket = (b?: HourBucket) => (b ? b.regular + b.ot + b.night + b.nightOt : 0);

export const FORGOT_AFTER_MS = 18 * 3600_000;
const DOUBLE_TAP_MS = 60_000;

export type Punch = { kind: 'in' | 'out' | 'again'; rec: Attendance };

/** The person's open time-in, if it is recent enough to time out from. */
export async function openRecord(userUid: string, now = Date.now()) {
  const recs = await db.attendance.where('userUid').equals(userUid).toArray();
  return recs.filter((r) => !r.out && now - r.in < FORGOT_AFTER_MS).sort((a, b) => b.in - a.in)[0];
}

/** Times the person in, or out if they are in. A second tap within a minute does nothing. */
export async function punch(user: User, now = Date.now()): Promise<Punch> {
  const recs = await db.attendance.where('userUid').equals(user.uid!).toArray();
  const last = recs.sort((a, b) => Math.max(b.in, b.out ?? 0) - Math.max(a.in, a.out ?? 0))[0];
  if (last && now - Math.max(last.in, last.out ?? 0) < DOUBLE_TAP_MS) return { kind: 'again', rec: last };
  const open = await openRecord(user.uid!, now);
  if (open) {
    await db.attendance.update(open.id!, { out: now });
    return { kind: 'out', rec: { ...open, out: now } };
  }
  const rec: Attendance = { userUid: user.uid!, name: user.name, in: now, day: await punchDay(user.uid!, now) };
  rec.id = await db.attendance.add(rec);
  return { kind: 'in', rec };
}

/** A supervisor sets or corrects a time. */
export async function fixTime(id: number, patch: { in?: number; out?: number }) {
  const rec = await db.attendance.get(id);
  if (!rec) throw new Error('Record not found');
  const inAt = patch.in ?? rec.in, outAt = patch.out ?? rec.out;
  if (outAt !== undefined && outAt <= inAt) throw new Error('Time out must be after time in');
  await db.attendance.update(id, { ...patch, fixedBy: getActor()?.name });
}

export const minutes = (r: Attendance, now = Date.now()) => Math.max(0, Math.round(((r.out ?? now) - r.in) / 60_000));
export const hoursText = (min: number) => `${Math.floor(min / 60)} hr ${String(min % 60).padStart(2, '0')} min`;
export const isForgotten = (r: Attendance, now = Date.now()) => !r.out && now - r.in >= FORGOT_AFTER_MS;

/** Records since a date, newest first; one person's or everyone's. */
export async function records(fromMs: number, userUid?: string) {
  const all = userUid ? await db.attendance.where('userUid').equals(userUid).toArray() : await db.attendance.toArray();
  return all.filter((r) => r.in >= fromMs || !r.out).sort((a, b) => b.in - a.in);
}

/** Start of this week (Monday 00:00), for weekly totals. */
export function weekStart(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export function toCsv(rows: Attendance[]) {
  const t = (ms?: number) => (ms ? new Date(ms).toLocaleString('en-PH') : '');
  const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [['Name', 'Business day', 'Time in', 'Time out', 'Hours', 'Fixed by'].join(',')];
  for (const r of rows) lines.push([q(r.name), r.day, q(t(r.in)), q(t(r.out)), r.out ? (minutes(r) / 60).toFixed(2) : '', q(r.fixedBy ?? '')].join(','));
  return lines.join('\r\n');
}

// ---------- Roster, schedule checks, pay periods and time fixes ----------
import { DEFAULT_RULES, DEVICE, getSettings, type AttendanceRules, type RosterDay, type Settings, type TimeFix } from './db';
import { businessHours, DEFAULT_SHIFTS } from './shifts';
import { businessDayOf } from './money';
import { addDays } from './db';
import { blockSpan, computeDay, daysIn, distanceM, liveState, performanceOf, type DayResult, type LiveState, type Performance, type Span } from './timecalc';

export const rulesOf = (s: Settings): AttendanceRules => ({ ...DEFAULT_RULES, ...(s.attRules ?? {}) });
export const kindOfDay = (s: Settings) => kindLookup(s.holidays ?? PH_HOLIDAYS);
const hoursOf = (s: Settings) => businessHours(s.shifts ?? DEFAULT_SHIFTS, s.dayStartsWith);

export async function setRosterDay(day: string, userUid: string, kind: RosterDay['kind'], blocks: RosterDay['blocks'] = []) {
  const uid = `roster:${day}:${userUid}`;
  const cur = await db.roster.where('uid').equals(uid).first();
  const rec: RosterDay = { ...(cur ?? {}), uid, day, userUid, kind, blocks: kind === 'work' ? blocks : [] };
  if (cur) await db.roster.put({ ...rec, id: cur.id }); else await db.roster.add(rec);
}
export async function clearRosterDay(day: string, userUid: string) {
  const cur = await db.roster.where('uid').equals(`roster:${day}:${userUid}`).first();
  if (cur) await db.roster.delete(cur.id!);
}
export const rosterRange = (from: string, to: string) => db.roster.where('day').between(from, to, true, true).toArray();

/** Copies each day from the same weekday 4 weeks earlier (a month of patterns), for every person. */
export async function copyFourWeeksBack(days: string[]) {
  for (const day of days) {
    const [y, m, d] = day.split('-').map(Number);
    const src = new Date(y, m - 1, d - 28);
    const srcDay = `${src.getFullYear()}-${String(src.getMonth() + 1).padStart(2, '0')}-${String(src.getDate()).padStart(2, '0')}`;
    for (const r of await db.roster.where('day').equals(srcDay).toArray()) await setRosterDay(day, r.userUid, r.kind, r.blocks);
  }
}

export type CopyMode = 'fill' | 'replace';
export interface CopyResult { copied: number; kept: number; cleared: number }

/**
 * Copies roster days to later days, for staff who are active now (resigned staff are left out).
 * pairs: [source day, target day]. 'fill' only fills empty days; 'replace' overwrites them, and a person with
 * nothing on the source day gets the target day cleared, so the copy matches exactly.
 */
export async function copyRosterDays(pairs: [string, string][], mode: CopyMode = 'fill'): Promise<CopyResult> {
  const staff = (await db.users.filter((u) => u.active).toArray()).map((u) => u.uid!);
  const res: CopyResult = { copied: 0, kept: 0, cleared: 0 };
  await db.transaction('rw', db.roster, async () => {
    for (const [from, to] of pairs) {
      if (from === to) continue;
      const src = new Map((await db.roster.where('day').equals(from).toArray()).map((r) => [r.userUid, r]));
      const dst = new Map((await db.roster.where('day').equals(to).toArray()).map((r) => [r.userUid, r]));
      for (const uid of staff) {
        const r = src.get(uid), cur = dst.get(uid);
        if (cur && mode === 'fill') { if (r) res.kept++; continue; }
        if (r) { await setRosterDay(to, uid, r.kind, r.blocks.map((b) => ({ ...b }))); res.copied++; }
        else if (cur && mode === 'replace') { await clearRosterDay(to, uid); res.cleared++; }
      }
    }
  });
  return res;
}

/** One day to each of the target days. */
export const copyDayTo = (from: string, targets: string[], mode?: CopyMode) => copyRosterDays(targets.map((t) => [from, t]), mode);

/** The 7 days starting at weekFrom (a Monday) to each of the next `weeks` weeks. */
export function copyWeekTo(weekFrom: string, weeks: number, mode?: CopyMode) {
  const pairs: [string, string][] = [];
  for (let w = 1; w <= weeks; w++) for (let i = 0; i < 7; i++) pairs.push([addDays(weekFrom, i), addDays(weekFrom, i + 7 * w)]);
  return copyRosterDays(pairs, mode);
}

/** The 7 days starting at weekFrom to the 7 days starting at weekTo (any week, e.g. one picked on a calendar). */
export function copyWeekToWeek(weekFrom: string, weekTo: string, mode?: CopyMode) {
  return copyRosterDays(Array.from({ length: 7 }, (_, i) => [addDays(weekFrom, i), addDays(weekTo, i)] as [string, string]), mode);
}

/**
 * One person's roster on the given days, copied to other people (current staff only).
 * 'fill' keeps days the others already have; 'replace' makes their days match exactly (clearing where the source has none).
 */
export async function copyPersonTo(fromUid: string, toUids: string[], days: string[], mode: CopyMode = 'fill'): Promise<CopyResult> {
  const active = new Set((await db.users.filter((u) => u.active).toArray()).map((u) => u.uid!));
  const res: CopyResult = { copied: 0, kept: 0, cleared: 0 };
  const targets = toUids.filter((u) => u !== fromUid && active.has(u));
  await db.transaction('rw', db.roster, async () => {
    for (const day of days) {
      const src = await db.roster.where('uid').equals(`roster:${day}:${fromUid}`).first();
      for (const uid of targets) {
        const cur = await db.roster.where('uid').equals(`roster:${day}:${uid}`).first();
        if (cur && mode === 'fill') { if (src) res.kept++; continue; }
        if (src) { await setRosterDay(day, uid, src.kind, src.blocks.map((b) => ({ ...b }))); res.copied++; }
        else if (cur && mode === 'replace') { await clearRosterDay(day, uid); res.cleared++; }
      }
    }
  });
  return res;
}

/** Monday of the week a day falls in. */
export function mondayOf(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return addDays(day, -((new Date(y, m - 1, d).getDay() + 6) % 7));
}

/**
 * The business day a time-in belongs to: the day of the person's roster block closest to it (within 3 hours),
 * so a chef who starts at 11 AM for tonight's 6:30 PM delivery is counted on tonight's day, not last night's.
 * Without a nearby block, it is the business day of the clock.
 */
export async function punchDay(userUid: string, now = Date.now()): Promise<string> {
  const s = await getSettings();
  const { startHour, closeHour } = hoursOf(s);
  const base = businessDayOf(new Date(now), startHour, closeHour);
  let best = { day: base, gap: 3 * 3600_000 + 1 };
  for (const day of [addDays(base, -1), base, addDays(base, 1)]) {
    const plan = await db.roster.where('uid').equals(`roster:${day}:${userUid}`).first();
    if (plan?.kind !== 'work') continue;
    for (const b of plan.blocks) {
      const sp = blockSpan(day, b, startHour, closeHour);
      const gap = now < sp.start ? sp.start - now : now > sp.end ? now - sp.end : 0;
      if (gap < best.gap) best = { day, gap };
    }
  }
  return best.day;
}

/** One person's day worked out against the roster. */
export async function dayResult(userUid: string, day: string, now = Date.now()): Promise<{ plan?: RosterDay; result: DayResult; recs: Attendance[]; spans: Span[] }> {
  const s = await getSettings();
  const { startHour, closeHour } = hoursOf(s);
  const plan = await db.roster.where('uid').equals(`roster:${day}:${userUid}`).first();
  const recs = await db.attendance.where('day').equals(day).filter((r) => r.userUid === userUid).toArray();
  const spans = plan?.kind === 'work' ? plan.blocks.map((b) => blockSpan(day, b, startHour, closeHour)) : [];
  return { plan, recs, spans, result: computeDay(spans, recs, rulesOf(s), now, kindOfDay(s)) };
}

export async function periodRows(userUid: string, p: { from: string; to: string }, now = Date.now()) {
  const rows = [];
  const s = await getSettings();
  for (const day of daysIn(p)) rows.push({ day, holiday: holidayOn(day, s.holidays ?? PH_HOLIDAYS), ...(await dayResult(userUid, day, now)) });
  return rows;
}

/** What the person sees right after timing in: on time, late (and what is charged), or not on today's roster. */
export async function scheduleNote(userUid: string, at: number): Promise<string> {
  const { result, plan } = await dayResult(userUid, await punchDay(userUid, at), at);
  if (!plan || plan.kind !== 'work') return plan?.kind === 'leave' ? 'You are on leave today. Tell your supervisor.' : "You are not on today's roster. Tell your supervisor; unrostered time is not paid.";
  const b = result.blocks.find((x) => at < x.end) ?? result.blocks[result.blocks.length - 1];
  const t = new Date(b.start).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  const late = Math.round((at - b.start) / 60_000);
  const r = rulesOf(await getSettings());
  if (late < -60) {
    const when = new Date(b.start).toDateString() === new Date(at).toDateString() ? t : new Date(b.start).toLocaleString('en-PH', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    return `Early · your block starts ${when}. Time before it is not paid.`;
  }
  if (late <= 0) return `On time · your block starts ${t}`;
  if (late <= r.graceMin) return `On time (within the ${r.graceMin}-minute grace) · started ${t}`;
  return `Late ${late} min · counted as ${Math.ceil(late / r.lateStepMin) * r.lateStepMin} min · started ${t}`;
}

/** Time in only on allowed tablets and near the outlet, when the supervisor turned those on. */
export async function punchAllowed(getPosition?: () => Promise<{ lat: number; lon: number }>): Promise<{ ok: true } | { ok: false; why: string }> {
  const s = await getSettings();
  if (s.punchDevices?.on && !s.punchDevices.allowed.some((d) => d.id === DEVICE)) return { ok: false, why: 'This tablet is not set up for time in. Use the attendance tablet, or ask a supervisor to allow this one.' };
  const place = s.punchPlace;
  if (place?.on) {
    let here: { lat: number; lon: number };
    try { here = await (getPosition ?? currentPosition)(); }
    catch { return { ok: false, why: 'Cannot check your location. Allow location for this app, use the HTTPS address, and try again.' }; }
    const d = distanceM(here, place);
    if (d > place.radiusM) return { ok: false, why: `You are about ${Math.round(d)} m from ${place.label || 'the outlet'}. Time in only works within ${place.radiusM} m.` };
  }
  return { ok: true };
}
export function currentPosition(): Promise<{ lat: number; lon: number }> {
  return new Promise((ok, bad) => {
    if (!navigator.geolocation) return bad(new Error('No location on this device'));
    navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude }), bad, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 });
  });
}

// Time fixes: staff ask, a supervisor decides. Staff never change their own time.
export async function requestFix(user: User, day: string, f: { attendanceUid?: string; wantIn?: number; wantOut?: number; reason: string }) {
  if (!f.reason.trim()) throw new Error('Write a short reason');
  if (f.wantIn === undefined && f.wantOut === undefined) throw new Error('Set the time in or time out you want');
  await db.fixes.add({ userUid: user.uid!, name: user.name, day, ...f, reason: f.reason.trim(), status: 'pending', createdAt: Date.now() });
}
export async function decideFix(id: number, approve: boolean) {
  const fx = await db.fixes.get(id);
  if (!fx || fx.status !== 'pending') throw new Error('This request was already handled');
  if (approve) {
    const rec = fx.attendanceUid ? await db.attendance.where('uid').equals(fx.attendanceUid).first() : undefined;
    if (rec) await fixTime(rec.id!, { ...(fx.wantIn !== undefined ? { in: fx.wantIn } : {}), ...(fx.wantOut !== undefined ? { out: fx.wantOut } : {}) });
    else {
      if (fx.wantIn === undefined) throw new Error('A missed time-in needs the time in');
      await db.attendance.add({ userUid: fx.userUid, name: fx.name, in: fx.wantIn, out: fx.wantOut, day: fx.day, fixedBy: getActor()?.name });
    }
  }
  await db.fixes.update(id, { status: approve ? 'approved' : 'declined', decidedBy: getActor()?.name, decidedAt: Date.now() });
}
export type { TimeFix };

/** The supervisor's live view of today's business day: one line per active staff member. */
export async function todayBoard(now = Date.now()): Promise<{ day: string; rows: { user: User; plan?: RosterDay; state: LiveState; recs: Attendance[] }[]; forgot: Attendance[] }> {
  const day = await today();
  const r = rulesOf(await getSettings());
  const users = await db.users.filter((u) => u.active).sortBy('name');
  const rows = [];
  for (const user of users) {
    const d = await dayResult(user.uid!, day, now);
    rows.push({ user, plan: d.plan, recs: d.recs, state: liveState(d.plan?.kind, d.spans, d.recs, r, now) });
  }
  const forgot = (await db.attendance.filter((x) => !x.out && isForgotten(x, now)).toArray()).sort((a, b) => b.in - a.in);
  return { day, rows, forgot };
}

/** Each active person's attendance record over a range of days, for the performance page. */
export async function teamPerformance(days: string[], now = Date.now()): Promise<{ user: User; perf: Performance; fixes: number }[]> {
  const r = rulesOf(await getSettings());
  const users = await db.users.filter((u) => u.active).sortBy('name');
  const out = [];
  for (const user of users) {
    const rows = [];
    for (const day of days) rows.push(await dayResult(user.uid!, day, now));
    const fixes = await db.fixes.where('userUid').equals(user.uid!).filter((f) => days.includes(f.day)).count();
    out.push({ user, perf: performanceOf(rows, r), fixes });
  }
  return out;
}

/** One row per person per day in a pay period, for a spreadsheet (the payroll input later). */
export async function periodCsv(p: { from: string; to: string }, now = Date.now()) {
  const users = await db.users.filter((u) => u.active).sortBy('name');
  const hhmm = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
  const q = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = [['Name', 'Day', 'Roster', 'Scheduled', 'Time in', 'Time out', 'Late min', 'Late charged', 'Undertime', 'Paid min', 'Regular min', 'OT min', 'Night min', 'Status', 'Day type', 'Regular (day) min', 'OT (day) min', 'Night min (first 8 h)', 'Night OT min', 'Unpaid break min', 'Regular holiday min', 'Special holiday min'].join(',')];
  const kindOf = kindOfDay(await getSettings());
  for (const u of users) {
    for (const row of await periodRows(u.uid!, p, now)) {
      const { plan, recs, result: d } = row;
      if (!plan && !recs.length) continue;
      const sched = d.blocks.map((b) => `${hhmm(b.start)}-${hhmm(b.end)}`).join(' + ');
      const status = d.offRoster ? 'not rostered' : plan?.kind === 'rest' ? 'rest' : plan?.kind === 'leave' ? 'leave' : d.absent ? 'absent' : d.blocks.some((b) => b.open) ? 'open' : d.blocks.some((b) => b.firstIn !== undefined) ? 'worked' : 'upcoming';
      lines.push([u.name, row.day, plan?.kind ?? '', sched, recs.map((x) => hhmm(x.in)).join(' + '), recs.map((x) => hhmm(x.out)).join(' + '),
        d.blocks.reduce((a, b) => a + b.lateMin, 0), d.chargedLateMin, d.undertimeMin, d.paidMin, d.regularMin, d.otMin, d.nightMin, status,
        DAY_KIND_LABEL[kindOf(row.day)], d.split.total.regular, d.split.total.ot, d.split.total.night, d.split.total.nightOt, d.split.breakMin,
        sumBucket(d.split.byKind['regular-holiday']), sumBucket(d.split.byKind['special-holiday'])].map(q).join(','));
    }
  }
  return lines.join('\n') + '\n';
}

/**
 * The chefs (Kitchen group) working right now, and those missing from a block that has started (or that ended
 * today with no time-in). Looks at tonight and the next day, so the 11 AM cooks show from 11 AM.
 */
export async function chefsNow(now = Date.now()): Promise<{ on: User[]; absent: User[] }> {
  const s = await getSettings();
  const r = rulesOf(s);
  const { startHour, closeHour } = hoursOf(s);
  const base = businessDayOf(new Date(now), startHour, closeHour);
  const chefs = await db.users.filter((u) => u.active && u.role === 'kitchen').sortBy('name');
  const on: User[] = [], absent: User[] = [];
  for (const u of chefs) {
    let state: '' | 'on' | 'absent' = '';
    for (const day of [base, addDays(base, 1)]) {
      const d = await dayResult(u.uid!, day, now);
      const ls = liveState(d.plan?.kind, d.spans, d.recs, r, now);
      if (ls.kind === 'in' || ls.kind === 'unrostered-in') { state = 'on'; break; }
      if (ls.kind === 'missing' || (ls.kind === 'absent' && day === base)) state = 'absent';
    }
    if (state === 'on') on.push(u); else if (state === 'absent') absent.push(u);
  }
  return { on, absent };
}
