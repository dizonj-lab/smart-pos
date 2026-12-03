/**
 * Paid time from the roster and the punches, with Kusinaku's rules:
 *  - The roster is the baseline: only rostered time is paid, and rostered overtime is already approved.
 *  - Late up to the grace period (10 min) is free; after that it is charged in steps (15 min): 11 min late
 *    is charged as 15, 16 min as 30.
 *  - Leaving before the block ends is undertime, charged by the minute.
 *  - Unpaid break: 30 min for every full 4 scheduled hours of a block (8 h → 1 h, 5 h → 30 min).
 *  - Over 8 paid hours in a day is overtime; 10 PM to 6 AM is night time (night differential).
 * Pay rates come later; this works out the hours, split by kind (regular, OT, night, night OT) and by
 * the kind of calendar day each minute falls on (regular day, regular holiday, special holiday).
 */
import type { AttendanceRules } from './db';
import type { DayKind } from './holidays';

export interface Span { start: number; end: number } // epoch ms
export interface BlockResult {
  start: number; end: number;
  firstIn?: number; lastOut?: number;
  lateMin: number; chargedLateMin: number; undertimeMin: number; breakMin: number; paidMin: number; nightMin: number;
  absent: boolean; open: boolean; // open: timed in, not out yet
}
export interface DayResult { blocks: BlockResult[]; split: HourSplit; paidMin: number; regularMin: number; otMin: number; nightMin: number; chargedLateMin: number; undertimeMin: number; absent: boolean; offRoster: boolean }

const MIN = 60_000;
const overlap = (a: Span, b: Span) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/**
 * Epoch ms for 'HH:MM' on a business day. When the business day runs past midnight (7 PM to 12 PM),
 * times after midnight and before closing fall on the next calendar date. Times in the gap between
 * closing and opening (12 PM to 7 PM) stay on the same date.
 */
export function at(day: string, hhmm: string, startHour: number, closeHour: number): number {
  const [y, m, d] = day.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const next = closeHour > 0 && closeHour <= startHour && h < closeHour ? 1 : 0;
  return new Date(y, m - 1, d + next, h, mi).getTime();
}

/** A block as epoch times; an end at or before the start runs past midnight. */
export function blockSpan(day: string, b: { start: string; end: string }, startHour: number, closeHour: number): Span {
  // A daytime block that starts in the morning and ends in the afternoon gap (a chef's 11 AM to 6 PM,
  // cooking for the 6:30 PM delivery) belongs to that calendar date, like the gap itself.
  const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const s0 = mins(b.start), e0 = mins(b.end);
  if (closeHour > 0 && closeHour <= startHour && s0 < closeHour * 60 && e0 > closeHour * 60 && e0 <= startHour * 60) {
    const [y, m, d] = day.split('-').map(Number);
    return { start: new Date(y, m - 1, d, Math.floor(s0 / 60), s0 % 60).getTime(), end: new Date(y, m - 1, d, Math.floor(e0 / 60), e0 % 60).getTime() };
  }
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

export interface HourBucket { regular: number; ot: number; night: number; nightOt: number }
export interface HourSplit { paidMin: number; breakMin: number; total: HourBucket; byKind: Partial<Record<DayKind, HourBucket>> & Record<string, HourBucket | undefined> }
const emptyBucket = (): HourBucket => ({ regular: 0, ot: 0, night: 0, nightOt: 0 });
const localDate = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/**
 * Splits a day's paid minutes into regular, OT (after 8 paid hours), night (10 PM to 6 AM, within the first 8 h)
 * and night OT, and by the kind of calendar day each minute is on. The unpaid break is spread evenly across its
 * block, the same way night time is counted for pay. Each part: the span worked or scheduled and its paid minutes.
 */
export function splitHours(parts: { span: Span; paidMin: number; breakMin: number }[], kindOf: (date: string) => string = () => 'regular'): HourSplit {
  const acc: Record<string, HourBucket> = {};
  let cum = 0;
  for (const p of [...parts].sort((a, b) => a.span.start - b.span.start)) {
    const len = Math.round((p.span.end - p.span.start) / MIN);
    if (len <= 0 || p.paidMin <= 0) continue;
    const w = p.paidMin / len;
    let lastDate = '', kind = 'regular';
    for (let m = 0; m < len; m++) {
      const t = p.span.start + m * MIN;
      const date = localDate(t);
      if (date !== lastDate) { kind = kindOf(date); lastDate = date; }
      const h = new Date(t).getHours();
      const night = h >= 22 || h < 6;
      const b = (acc[kind] ??= emptyBucket());
      // The part of this minute before 8 paid hours is regular; the rest is overtime.
      const reg = Math.max(0, Math.min(w, 480 - cum));
      if (night) { b.night += reg; b.nightOt += w - reg; } else { b.regular += reg; b.ot += w - reg; }
      cum += w;
    }
  }
  const paidMin = parts.reduce((a, p) => a + Math.max(0, p.paidMin), 0);
  const byKind: Record<string, HourBucket> = {};
  const total = emptyBucket();
  let biggest: { b: HourBucket; k: keyof HourBucket } | null = null;
  for (const [k, b] of Object.entries(acc)) {
    const r = { regular: Math.round(b.regular), ot: Math.round(b.ot), night: Math.round(b.night), nightOt: Math.round(b.nightOt) };
    byKind[k] = r;
    for (const f of ['regular', 'ot', 'night', 'nightOt'] as const) { total[f] += r[f]; if (!biggest || r[f] > biggest.b[biggest.k]) biggest = { b: r, k: f }; }
  }
  // Rounding each part can be a minute off the paid total: the largest part takes the difference.
  const diff = paidMin - (total.regular + total.ot + total.night + total.nightOt);
  if (diff && biggest) { biggest.b[biggest.k] += diff; total[biggest.k] += diff; }
  return { paidMin, breakMin: parts.reduce((a, p) => a + p.breakMin, 0), total, byKind };
}

/** The worked part of each finished block, with its paid minutes: what splitHours and pay work from. */
export function workedParts(blocks: BlockResult[]) {
  return blocks.filter((x) => x.firstIn !== undefined && !x.open && x.paidMin > 0)
    .map((x) => ({ span: { start: Math.max(x.start, x.firstIn!), end: Math.min(x.end, x.lastOut!) }, paidMin: x.paidMin, breakMin: x.breakMin }));
}

/** The hours a rostered day is planned for, before anyone punches in: scheduled time less the unpaid break. */
export function planSplit(blocks: Span[], r: AttendanceRules, kindOf?: (date: string) => DayKind): HourSplit {
  return splitHours(blocks.map((b) => { const sched = Math.round((b.end - b.start) / MIN); const brk = breakFor(sched, r); return { span: b, paidMin: Math.max(0, sched - brk), breakMin: brk }; }), kindOf);
}

/** Works out one person's day from their rostered blocks and their punches. */
export function computeDay(blocks: Span[], punches: { in: number; out?: number }[], r: AttendanceRules, now = Date.now(), kindOf?: (date: string) => DayKind): DayResult {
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
    blocks: results, paidMin,
    split: splitHours(workedParts(results), kindOf),
    regularMin: Math.min(480, paidMin), otMin: Math.max(0, paidMin - 480),
    nightMin: results.reduce((a, x) => a + x.nightMin, 0),
    chargedLateMin: results.reduce((a, x) => a + x.chargedLateMin, 0),
    undertimeMin: results.reduce((a, x) => a + x.undertimeMin, 0),
    absent: results.length > 0 && results.every((x) => x.absent),
    offRoster: !blocks.length && punches.length > 0,
  };
}

/** A time with "+1" when it falls on the day after `from` (a shift that runs past midnight), "+2" two days on. */
export function timePlus(ms: number, from: number): string {
  const t = new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  const a = new Date(from); a.setHours(0, 0, 0, 0);
  const b = new Date(ms); b.setHours(0, 0, 0, 0);
  const n = Math.round((b.getTime() - a.getTime()) / 86_400_000);
  return n > 0 ? `${t} +${n}` : t;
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

/** Where someone stands right now on their rostered day. */
export type LiveState =
  | { kind: 'off'; why: 'rest' | 'leave' | 'none' }
  | { kind: 'upcoming'; start: number }
  | { kind: 'due'; start: number; minLate: number } // started, still inside the grace
  | { kind: 'missing'; start: number; minLate: number } // past the grace, not timed in
  | { kind: 'in'; since: number; lateMin: number; end?: number; overMin: number } // overMin: still in past the block end
  | { kind: 'between'; next: number } // split shift: first block done, next one later
  | { kind: 'done'; undertimeMin: number; lateMin: number }
  | { kind: 'absent' }
  | { kind: 'unrostered-in'; since: number };

export function liveState(planKind: 'work' | 'rest' | 'leave' | undefined, blocks: Span[], punches: { in: number; out?: number }[], r: AttendanceRules, now = Date.now()): LiveState {
  const open = punches.find((p) => !p.out);
  if (!blocks.length) return open ? { kind: 'unrostered-in', since: open.in } : { kind: 'off', why: planKind === 'rest' ? 'rest' : planKind === 'leave' ? 'leave' : 'none' };
  const day = computeDay(blocks, punches, r, now);
  if (open) {
    const b = day.blocks.find((x) => x.open) ?? day.blocks[day.blocks.length - 1];
    return { kind: 'in', since: open.in, lateMin: b.lateMin, end: b.end, overMin: Math.max(0, Math.round((now - b.end) / MIN)) };
  }
  const cur = day.blocks.find((b) => b.start <= now && now < b.end && b.firstIn === undefined);
  if (cur) {
    const minLate = Math.round((now - cur.start) / MIN);
    return minLate <= r.graceMin ? { kind: 'due', start: cur.start, minLate } : { kind: 'missing', start: cur.start, minLate };
  }
  const next = day.blocks.find((b) => b.start > now);
  if (next) return day.blocks.some((b) => b.firstIn !== undefined) ? { kind: 'between', next: next.start } : { kind: 'upcoming', start: next.start };
  if (day.absent) return { kind: 'absent' };
  return { kind: 'done', undertimeMin: day.undertimeMin, lateMin: day.blocks.reduce((a, b) => a + b.lateMin, 0) };
}

/** How reliable someone was over a range of days (past days only). */
export interface Performance {
  rostered: number; present: number; absent: number; // days
  blocks: number; onTime: number; late: number; // attended blocks
  lateMin: number; chargedLateMin: number; undertimeMin: number; otMin: number; paidMin: number; nightMin: number;
  unrostered: number; // days worked that were not on the roster
  attendancePct: number; punctualPct: number;
}
export function performanceOf(days: { result: DayResult }[], r: AttendanceRules): Performance {
  const p: Performance = { rostered: 0, present: 0, absent: 0, blocks: 0, onTime: 0, late: 0, lateMin: 0, chargedLateMin: 0, undertimeMin: 0, otMin: 0, paidMin: 0, nightMin: 0, unrostered: 0, attendancePct: 0, punctualPct: 0 };
  for (const { result: d } of days) {
    if (d.offRoster) p.unrostered++;
    if (!d.blocks.length) continue;
    const attended = d.blocks.filter((b) => b.firstIn !== undefined);
    const over = d.absent || attended.length > 0; // days still to come do not count
    if (!over) continue;
    p.rostered++;
    if (d.absent) p.absent++; else p.present++;
    for (const b of attended) { p.blocks++; if (b.lateMin > r.graceMin) { p.late++; p.lateMin += b.lateMin; } else p.onTime++; }
    p.chargedLateMin += d.chargedLateMin; p.undertimeMin += d.undertimeMin; p.otMin += d.otMin; p.paidMin += d.paidMin; p.nightMin += d.nightMin;
  }
  p.attendancePct = p.rostered ? Math.round((p.present / p.rostered) * 100) : 0;
  p.punctualPct = p.blocks ? Math.round((p.onTime / p.blocks) * 100) : 0;
  return p;
}
