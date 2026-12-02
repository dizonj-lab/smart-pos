/**
 * Numbers for the Dashboard: a business day hour by hour (sales or orders), ordering velocity in 15-minute
 * steps, and a week's purchase heatmap (weekday × hour). Each can be compared with the business day before.
 * Business days run from opening (7 PM) to closing (12 PM next day), as set by the shifts in Settings.
 */
import { addDays, db, getSettings, type Sale } from './db';
import { businessHours, DEFAULT_SHIFTS } from './shifts';
import { hourLabel, weekOf } from './monitor';

export type Metric = 'sales' | 'orders';
const HOUR = 3_600_000;

export async function dayHours() {
  const s = await getSettings();
  const { startHour: open, closeHour: close } = businessHours(s.shifts ?? DEFAULT_SHIFTS, s.dayStartsWith);
  const span = ((close - open + 24) % 24) || 24;
  return { open, close, span, hours: Array.from({ length: span }, (_, i) => (open + i) % 24) };
}

/** When a business day opens, as epoch ms. */
export function openAt(day: string, open: number) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, open).getTime();
}

export const salesOf = async (day: string) => (await db.sales.where('day').equals(day).toArray()).filter((s) => s.status !== 'void');
const value = (list: Sale[], metric: Metric) => (metric === 'orders' ? list.length : list.reduce((a, s) => a + s.totals.due, 0));

export interface DayTotals { gross: number; orders: number; avg: number }
const totals = (list: Sale[]): DayTotals => { const gross = value(list, 'sales'); return { gross, orders: list.length, avg: list.length ? Math.round(gross / list.length) : 0 }; };

/**
 * A business day hour by hour, and the business day before. For a day still running, the day before is also
 * totalled up to the same time since opening, so "vs last business day" compares like with like.
 */
export async function hourly(day: string, metric: Metric, now = Date.now()) {
  const { open, hours } = await dayHours();
  const prevDay = addDays(day, -1);
  const [cur, prev] = await Promise.all([salesOf(day), salesOf(prevDay)]);
  const slot = (s: Sale, d: string) => Math.floor((s.at - openAt(d, open)) / HOUR);
  const series = (list: Sale[], d: string) => hours.map((_, i) => value(list.filter((s) => slot(s, d) === i), metric));
  const elapsed = now - openAt(day, open);
  const running = elapsed > 0 && elapsed < hours.length * HOUR;
  const prevSoFar = running ? prev.filter((s) => s.at - openAt(prevDay, open) <= elapsed) : prev;
  return {
    // A running day stops at the current hour, so the line doesn't drop to zero for hours still to come.
    labels: hours.map(hourLabel), cur: running ? series(cur, day).slice(0, Math.floor(elapsed / HOUR) + 1) : series(cur, day), prev: series(prev, prevDay),
    nowIndex: running ? Math.floor(elapsed / HOUR) : null,
    kpi: totals(cur), prevKpi: totals(prevSoFar), running, prevDay,
    top: topDishes(cur),
  };
}

function topDishes(list: Sale[]) {
  const m = new Map<string, { name: string; qty: number; amt: number }>();
  for (const s of list) for (const l of s.lines) {
    const name = l.name.replace(/ · (Combo|Half)$/, '');
    const t = m.get(name) ?? { name, qty: 0, amt: 0 };
    t.qty += l.qty; t.amt += l.qty * l.price; m.set(name, t);
  }
  return [...m.values()].sort((a, b) => b.amt - a.amt).slice(0, 8);
}

/**
 * Order speed through a business day: every 15 minutes, how many orders came in over the hour before
 * (a rolling "orders per hour"). A rolling hour reads like a car's speedometer: smooth, in a unit people know,
 * and it never jumps from 0 to 9 the way raw 15-minute counts do. The business day before gives the same line,
 * and "pace" compares the speed now with the speed at the same time on that day.
 */
export async function velocity(day: string, stepMin = 15, now = Date.now()) {
  const { open, span } = await dayHours();
  const prevDay = addDays(day, -1);
  const [cur, prev] = await Promise.all([salesOf(day), salesOf(prevDay)]);
  const step = stepMin * 60_000;
  const n = Math.ceil((span * HOUR) / step);
  const count = (list: Sale[], d: string) => { const a = new Array(n).fill(0); for (const s of list) { const i = Math.floor((s.at - openAt(d, open)) / step); if (i >= 0 && i < n) a[i]++; } return a; };
  // Orders in the hour up to the end of each step (fewer steps at opening, so the first hour isn't understated).
  const per = Math.round(HOUR / step);
  const rolling = (a: number[]) => a.map((_, i) => { const from = Math.max(0, i - per + 1); const sum = a.slice(from, i + 1).reduce((x, y) => x + y, 0); return +(sum * (per / (i - from + 1))).toFixed(1); });
  const c = count(cur, day), p = count(prev, prevDay);
  const rc = rolling(c), rp = rolling(p);
  const elapsed = now - openAt(day, open);
  const running = elapsed > 0 && elapsed < span * HOUR;
  const at = running ? Math.floor(elapsed / step) : null;
  const last = (ms: number) => cur.filter((s) => s.at > now - ms && s.at <= now).length;
  const peakI = rc.indexOf(Math.max(...rc));
  const labels = c.map((_, i) => { const t = new Date(openAt(day, open) + (i + 1) * step); return t.getMinutes() === 0 ? hourLabel(t.getHours()) : ''; });
  // The same moment on the business day before, for "faster or slower than last time".
  const prevAtSameTime = running ? prev.filter((s) => { const t = s.at - openAt(prevDay, open); return t > elapsed - HOUR && t <= elapsed; }).length : null;
  return {
    labels, stepMin, running, nowIndex: at,
    rate: running ? rc.slice(0, (at ?? 0) + 1) : rc, prevRate: rp,
    perHourNow: running ? last(HOUR) : null, last15: running ? last(15 * 60_000) : null, prevAtSameTime,
    avgPerHour: cur.length ? +(cur.length / Math.max(1, Math.min(span, (running ? elapsed : span * HOUR) / HOUR))).toFixed(1) : 0,
    peak: rc[peakI] ? { at: openAt(day, open) + (peakI + 1) * step - HOUR, until: openAt(day, open) + (peakI + 1) * step, perHour: Math.round(rc[peakI]) } : null,
    peakEver: Math.max(1, ...rc, ...rp),
    orders: cur.length, prevOrders: p.reduce((a, b) => a + b, 0),
  };
}

/**
 * A week (Monday to Sunday business days) of orders and sales by weekday and hour. All 24 hours from opening are
 * shown, the closed ones too, so a quiet hour or an order taken after closing is visible. `openHours` is how many
 * of them fall inside business hours.
 */
export async function heatmap(weekStart: string) {
  const { open, span } = await dayHours();
  const hours = Array.from({ length: 24 }, (_, i) => (open + i) % 24);
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const list = (await db.sales.where('day').between(days[0], days[6], true, true).toArray()).filter((s) => s.status !== 'void');
  const orders = days.map(() => hours.map(() => 0));
  const sales = days.map(() => hours.map(() => 0));
  for (const s of list) {
    const r = days.indexOf(s.day);
    const c = Math.floor((s.at - openAt(s.day, open)) / HOUR);
    if (r < 0 || c < 0 || c >= hours.length) continue;
    orders[r][c]++; sales[r][c] += s.totals.due;
  }
  return { days, hours, openHours: span, labels: hours.map(hourLabel), orders, sales };
}

export { weekOf };
