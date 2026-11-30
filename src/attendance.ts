/**
 * Staff attendance: each person times in and out with their own PIN.
 * A time-in still open after 18 hours counts as a forgotten time-out: the next punch starts a
 * new time-in, and the old one waits for a supervisor to set its time-out.
 */
import { db, getActor, today, type Attendance, type User } from './db';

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
  const rec: Attendance = { userUid: user.uid!, name: user.name, in: now, day: await today() };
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
