/**
 * Pay for a period, Philippine Labor Code style, from the roster and the punches (only rostered, paid time).
 *
 * Hourly rate = daily rate ÷ 8. A monthly rate becomes a daily rate: monthly × 12 ÷ days a year (313 by default,
 * for a 6-day week). Every paid minute is priced by the kind of calendar day it falls on and what it is:
 *
 *                              first 8 h    overtime (past 8 h)
 *   Ordinary day                 100%        125%
 *   Rest day                     130%        169%
 *   Special (non-working) day    130%        169%
 *   Special day on rest day      150%        195%
 *   Regular holiday              200%        260%
 *   Regular holiday on rest day  260%        338%
 *
 * Night differential (10 PM to 6 AM): +10% of the rate for that hour (so night OT on an ordinary day is 137.5%).
 * A regular holiday not worked is paid at 100% (8 hours); a special day not worked is unpaid ("no work, no pay").
 */
import { dayResult, kindOfDay } from './attendance';
import { db, getSettings, type PayRate, type Settings, type User } from './db';
import { DAY_KIND_LABEL, type DayKind } from './holidays';
import { daysIn, splitHours, workedParts, type HourBucket } from './timecalc';

export const DEFAULT_DAYS_PER_YEAR = 313;

/** Daily rate in centavos. */
export function dailyRate(p: PayRate, daysPerYear = DEFAULT_DAYS_PER_YEAR): number {
  return p.type === 'daily' ? p.rate : Math.round((p.rate * 12) / daysPerYear);
}
export const hourlyRate = (p: PayRate, daysPerYear?: number) => dailyRate(p, daysPerYear) / 8;

/** The pay multiplier for one paid hour. */
export function multiplier(kind: DayKind, rest: boolean, ot: boolean, night: boolean): number {
  const base = kind === 'regular-holiday' ? (rest ? 2.6 : 2) : kind === 'special-holiday' ? (rest ? 1.5 : 1.3) : rest ? 1.3 : 1;
  const otF = kind === 'regular' && !rest ? 1.25 : 1.3;
  return base * (ot ? otF : 1) * (night ? 1.1 : 1);
}

export type PayCategory = keyof HourBucket | 'holidayNotWorked';
export const CATEGORY_LABEL: Record<PayCategory, string> = {
  regular: 'Regular hours', ot: 'Overtime', night: 'Night differential', nightOt: 'Night differential OT', holidayNotWorked: 'Regular holiday, not worked',
};
export interface PayLine { kind: DayKind; rest: boolean; category: PayCategory; minutes: number; pct: number; amount: number }
export interface Payslip {
  user: User; rate?: PayRate; daily: number; hourly: number;
  lines: PayLine[]; gross: number;
  hours: { regular: number; ot: number; night: number; nightOt: number; holiday: number; rest: number };
  daysWorked: number; absent: number; lateMin: number; undertimeMin: number;
}

export const dayTypeLabel = (kind: DayKind, rest: boolean) => DAY_KIND_LABEL[kind] + (rest ? ' on rest day' : '');
const weekday = (date: string) => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d).getDay(); };

/** One person's pay for the days of a period (business days, as the roster has them). */
export async function payslip(user: User, period: { from: string; to: string }, now = Date.now(), s?: Settings): Promise<Payslip> {
  s ??= await getSettings();
  const kindOf = kindOfDay(s);
  const rate = user.pay;
  const daily = rate ? dailyRate(rate, s.daysPerYear || DEFAULT_DAYS_PER_YEAR) : 0;
  const hourly = daily / 8;
  const isRest = (date: string) => rate?.restDay !== undefined && weekday(date) === rate.restDay;
  const acc = new Map<string, PayLine>();
  const add = (kind: DayKind, rest: boolean, category: PayCategory, minutes: number, pct: number) => {
    if (minutes <= 0) return;
    const k = `${kind}|${rest}|${category}`;
    const l = acc.get(k) ?? { kind, rest, category, minutes: 0, pct, amount: 0 };
    l.minutes += minutes; acc.set(k, l);
  };
  const slip: Payslip = { user, rate, daily, hourly, lines: [], gross: 0, hours: { regular: 0, ot: 0, night: 0, nightOt: 0, holiday: 0, rest: 0 }, daysWorked: 0, absent: 0, lateMin: 0, undertimeMin: 0 };
  const workedDates = new Set<string>();
  for (const day of daysIn(period)) {
    const { result } = await dayResult(user.uid!, day, now);
    slip.lateMin += result.chargedLateMin; slip.undertimeMin += result.undertimeMin;
    if (result.absent) slip.absent++;
    const parts = workedParts(result.blocks);
    if (!parts.length) continue;
    slip.daysWorked++;
    // Each minute is keyed by its calendar date's kind and whether it is the person's rest day.
    const split = splitHours(parts, (date) => { workedDates.add(date); return `${kindOf(date)}|${isRest(date) ? 1 : 0}`; });
    for (const [key, b] of Object.entries(split.byKind)) {
      if (!b) continue;
      const [kind, r] = key.split('|') as [DayKind, string];
      const rest = r === '1';
      add(kind, rest, 'regular', b.regular, multiplier(kind, rest, false, false));
      add(kind, rest, 'ot', b.ot, multiplier(kind, rest, true, false));
      add(kind, rest, 'night', b.night, multiplier(kind, rest, false, true));
      add(kind, rest, 'nightOt', b.nightOt, multiplier(kind, rest, true, true));
      slip.hours.regular += b.regular; slip.hours.ot += b.ot; slip.hours.night += b.night; slip.hours.nightOt += b.nightOt;
      const sum = b.regular + b.ot + b.night + b.nightOt;
      if (kind !== 'regular') slip.hours.holiday += sum;
      if (rest) slip.hours.rest += sum;
    }
  }
  // Regular holidays in the period that were not worked are still paid, 8 hours at 100%.
  for (const date of daysIn(period)) {
    if (kindOf(date) === 'regular-holiday' && !workedDates.has(date)) add('regular-holiday', isRest(date), 'holidayNotWorked', 480, 1);
  }
  slip.lines = [...acc.values()].map((l) => ({ ...l, amount: Math.round((l.minutes / 60) * hourly * l.pct) }))
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || +a.rest - +b.rest || CATS.indexOf(a.category) - CATS.indexOf(b.category));
  slip.gross = slip.lines.reduce((a, l) => a + l.amount, 0);
  return slip;
}
const ORDER: DayKind[] = ['regular', 'special-holiday', 'regular-holiday'];
const CATS: PayCategory[] = ['regular', 'ot', 'night', 'nightOt', 'holidayNotWorked'];

/** Everyone active with a pay rate set, for a period. */
export async function payroll(period: { from: string; to: string }, now = Date.now()) {
  const s = await getSettings();
  const users = await db.users.filter((u) => u.active).sortBy('name');
  const out: Payslip[] = [];
  for (const u of users) out.push(await payslip(u, period, now, s));
  return out;
}

/** The payroll as CSV, one row per person and pay line. */
export function payrollCsv(slips: Payslip[], period: { from: string; to: string }) {
  const q = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const peso = (c: number) => (c / 100).toFixed(2);
  const rows = [['Period', 'Name', 'Rate type', 'Rate', 'Daily rate', 'Hourly rate', 'Day type', 'Pay item', 'Hours', 'Rate %', 'Amount'].join(',')];
  for (const p of slips) {
    if (!p.rate) continue;
    for (const l of p.lines) rows.push([`${period.from} to ${period.to}`, p.user.name, p.rate.type, peso(p.rate.rate), peso(p.daily), peso(Math.round(p.hourly)), dayTypeLabel(l.kind, l.rest), CATEGORY_LABEL[l.category], (l.minutes / 60).toFixed(2), Math.round(l.pct * 1000) / 10, peso(l.amount)].map(q).join(','));
    rows.push([`${period.from} to ${period.to}`, p.user.name, p.rate.type, peso(p.rate.rate), peso(p.daily), peso(Math.round(p.hourly)), '', 'Gross pay', '', '', peso(p.gross)].map(q).join(','));
  }
  return rows.join('\n') + '\n';
}
