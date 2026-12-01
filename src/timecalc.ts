/**
 * Paid time from the roster and the punches, with Kusinaku's rules:
 *  - The roster is the baseline: only rostered time is paid, and rostered overtime is already approved.
 *  - Late up to the grace period (10 min) is free; after that it is charged in steps (15 min): 11 min late
 *    is charged as 15, 16 min as 30.
 *  - Leaving before the block ends is undertime, charged by the minute.
 *  - Unpaid break: 30 min for every full 4 scheduled hours of a block (8 h → 1 h, 5 h → 30 min).
 *  - Over 8 paid hours in a day is overtime; 10 PM to 6 AM is night time (night differential).
 * Pay rates and holidays come later; this works out the hours.
 */
import type { AttendanceRules } from './db';

export interface Span { start: number; end: number } // epoch ms
export interface BlockResult {
  start: number; end: number;
  firstIn?: number; lastOut?: number;
  lateMin: number; chargedLateMin: number; undertimeMin: number; breakMin: number; paidMin: number; nightMin: number;
  absent: boolean; open: boolean; // open: timed in, not out yet
}
export interface DayResult { blocks: BlockResult[]; paidMin: number; regularMin: number; otMin: number; nightMin: number; chargedLateMin: number; undertimeMin: number; absent: boolean; offRoster: boolean }

const MIN = 60_000;
const overlap = (a: Span, b: Span) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/** Epoch ms for 'HH:MM' on a business day. Times before the day's start hour fall on the next calendar date. */
export function at(day: string, hhmm: string, startHour: number, closeHour: number): number {
  const [y, m, d] = day.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const next = closeHour > 0 && h < startHour ? 1 : 0;
  return new Date(y, m - 1, d + next, h, mi).getTime();
}

/** A block as epoch times; an end at or before the start runs past midnight. */
export function blockSpan(day: string, b: { start: string; end: string }, startHour: number, closeHour: number): Span {
  const start = at(day, b.start, startHour, closeHour);
  let end = at(day, b.end, startHour, closeHour);
  while (end <= start) end += 86_400_000;
  return { start, end };
}

/** Night minutes (10 PM to 6 AM) inside a span. */
export function nightMinutes(s: Span): number {
  let total = 0;
  const d0 = new Date(s.start); d0.setHours(0, 0, 0, 0);
  for (let t = d0.getTime() - 86_400_000; t < s.end; t += 86_400_000) {
    const night = { start: t + 22 * 3600_000, end: t + 30 * 3600_000 }; // 10 PM to 6 AM next day
    total += overlap(s, night);
  }
  return Math.round(total / MIN);
}

export const breakFor = (scheduledMin: number, r: AttendanceRules) => Math.floor(scheduledMin / 240) * r.breakMinPer4h;
export function chargeLate(lateMin: number, r: AttendanceRules) {
  if (lateMin <= r.graceMin) return 0;
  return Math.ceil(lateMin / r.lateStepMin) * r.lateStepMin;
}

/** Works out one person's day from their rostered blocks and their punches. */
export function computeDay(blocks: Span[], punches: { in: number; out?: number }[], r: AttendanceRules, now = Date.now()): DayResult {
  const results: BlockResult[] = blocks.map((b) => {
    const mine = punches.filter((p) => overlap(b, { start: p.in, end: p.out ?? now }) > 0 || (p.in >= b.start - 3 * 3600_000 && p.in < b.end));
    const scheduled = Math.round((b.end - b.start) / MIN);
    const brk = breakFor(scheduled, r);
    if (!mine.length) return { start: b.start, end: b.end, lateMin: 0, chargedLateMin: 0, undertimeMin: 0, breakMin: brk, paidMin: 0, nightMin: 0, absent: b.start < now, open: false };
    const firstIn = Math.min(...mine.map((p) => p.in));
    const open = mine.some((p) => !p.out);
    const lastOut = open ? undefined : Math.max(...mine.map((p) => p.out!));
    const lateMin = Math.max(0, Math.round((firstIn - b.start) / MIN));
    const chargedLateMin = chargeLate(lateMin, r);
    const undertimeMin = lastOut === undefined ? 0 : Math.max(0, Math.round((b.end - lastOut) / MIN));
    const paidMin = open ? 0 : Math.max(0, scheduled - chargedLateMin - undertimeMin - brk);
    const worked = { start: Math.max(b.start, firstIn), end: Math.min(b.end, lastOut ?? now) };
    const attended = Math.max(1, Math.round((worked.end - worked.start) / MIN));
    // Night time counts only paid minutes: the break is spread across the block.
    const nightMin = open ? 0 : Math.round(nightMinutes(worked) * Math.min(1, paidMin / attended));
    return { start: b.start, end: b.end, firstIn, lastOut, lateMin, chargedLateMin, undertimeMin, breakMin: brk, paidMin, nightMin, absent: false, open };
  });
  const paidMin = results.reduce((a, x) => a + x.paidMin, 0);
  return {
    blocks: results, paidMin, regularMin: Math.min(480, paidMin), otMin: Math.max(0, paidMin - 480),
    nightMin: results.reduce((a, x) => a + x.nightMin, 0),
    chargedLateMin: results.reduce((a, x) => a + x.chargedLateMin, 0),
    undertimeMin: results.reduce((a, x) => a + x.undertimeMin, 0),
    absent: results.length > 0 && results.every((x) => x.absent),
    offRoster: !blocks.length && punches.length > 0,
  };
}

/** Pay periods: the 1st to the 15th, and the 16th to the end of the month. */
export function periodOf(day: string): { from: string; to: string; label: string } {
  const [y, m, d] = day.split('-').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  const last = new Date(y, m, 0).getDate();
  const mon = new Date(y, m - 1, 1).toLocaleDateString('en-PH', { month: 'short' });
  return d <= 15
    ? { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-15`, label: `${mon} 1 to 15` }
    : { from: `${y}-${pad(m)}-16`, to: `${y}-${pad(m)}-${pad(last)}`, label: `${mon} 16 to ${last}` };
}
export function previousPeriod(p: { from: string }) {
  const [y, m, d] = p.from.split('-').map(Number);
  const prev = d === 1 ? new Date(y, m - 1, 0) : new Date(y, m - 1, 15);
  const s = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}-${String(prev.getDate()).padStart(2, '0')}`;
  return periodOf(s);
}
export function daysIn(p: { from: string; to: string }): string[] {
  const out: string[] = [];
  const [y, m, d] = p.from.split('-').map(Number);
  const last = Number(p.to.slice(8));
  for (let i = d; i <= last; i++) out.push(`${y}-${String(m).padStart(2, '0')}-${String(i).padStart(2, '0')}`);
  return out;
}

/** Distance in metres between two points on Earth. */
export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
