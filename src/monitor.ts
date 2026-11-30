/**
 * Sales monitor: sales for a range of business days, optionally only between two clock times each night,
 * compared with the same length of time just before, and grouped by hour, day, week or month.
 * Business days come from the operating hours in Settings (7 PM to 6 AM by default).
 */
import { addDays, db, getSettings, onHandAll, type Sale } from './db';
import { portions } from './money';
import { businessHours, DEFAULT_SHIFTS } from './shifts';

export const hourLabel = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;

export type Group = 'hour' | 'day' | 'week' | 'month';
/** Business days, inclusive. Optional clock window each night, and optional shift (template id, or 'none' for drawers opened without one). */
export interface Range { from: string; to: string; fromHour?: number; toHour?: number; shift?: string }
export interface Kpis { gross: number; orders: number; avg: number; busiestHour: number | null }
export interface Bar { key: string; label: string; value: number; prev?: number }
export interface MenuRow { itemId: number; name: string; sold: number; left: number | null; sales: number }
export interface Monitor { range: Range; prevRange: Range; kpi: Kpis; prev: Kpis; bars: Bar[]; menu: MenuRow[]; menuDay: string; hours: [number, number] }

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
export function daysOf(r: Range): string[] {
  const out: string[] = [];
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) out.push(d);
  return out;
}
/** The range of the same length right before this one. */
export const previous = (r: Range): Range => {
  const n = daysBetween(r.from, r.to) + 1;
  return { ...r, from: addDays(r.from, -n), to: addDays(r.from, -1) };
};
/** Monday of the week a day key falls in. */
export const weekOf = (day: string) => { const d = new Date(day + 'T12:00:00'); return addDays(day, -((d.getDay() + 6) % 7)); };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}`;

/** Is the hour inside the time window, counting through midnight from opening? */
export function inWindow(hour: number, r: Range, open: number): boolean {
  if (r.fromHour === undefined || r.toHour === undefined) return true;
  const o = (h: number) => (h - open + 24) % 24;
  return o(hour) >= o(r.fromHour) && o(hour) <= o(r.toHour);
}

export function kpis(sales: Sale[]): Kpis {
  const gross = sales.reduce((a, s) => a + s.totals.due, 0);
  const byHour = new Map<number, number>();
  for (const s of sales) { const h = new Date(s.at).getHours(); byHour.set(h, (byHour.get(h) ?? 0) + s.totals.due); }
  const busiest = [...byHour.entries()].sort((a, b) => b[1] - a[1])[0];
  return { gross, orders: sales.length, avg: sales.length ? Math.round(gross / sales.length) : 0, busiestHour: busiest ? busiest[0] : null };
}

async function salesIn(r: Range, open: number): Promise<Sale[]> {
  const all = await db.sales.where('day').between(r.from, r.to, true, true).toArray();
  let tpl: Map<number, string | undefined> | null = null;
  if (r.shift) tpl = new Map((await db.shifts.where('day').between(r.from, r.to, true, true).toArray()).map((x) => [x.id!, x.shiftTemplate]));
  return all.filter((s) => s.status !== 'void' && inWindow(new Date(s.at).getHours(), r, open)
    && (!tpl || (tpl.get(s.shiftId ?? -1) ?? 'none') === r.shift));
}

export async function buildMonitor(range: Range, group: Group, tonight: string, now = Date.now()): Promise<Monitor> {
  const st = await getSettings();
  const { startHour: open, closeHour: close } = businessHours(st.shifts ?? DEFAULT_SHIFTS, st.dayStartsWith);
  const prevRange = previous(range);
  const [cur, before] = await Promise.all([salesIn(range, open), salesIn(prevRange, open)]);
  // A range that ends tonight is still running: compare with the period before only up to the same time.
  const shiftMs = (daysBetween(range.from, range.to) + 1) * 86_400_000;
  const old = range.to >= tonight ? before.filter((s) => s.at + shiftMs <= now) : before;
  const sum = (list: Sale[], key: (s: Sale) => string) => { const m = new Map<string, number>(); for (const s of list) m.set(key(s), (m.get(key(s)) ?? 0) + s.totals.due); return m; };

  let bars: Bar[] = [];
  if (group === 'hour') {
    const a = sum(cur, (s) => String(new Date(s.at).getHours())), b = sum(before, (s) => String(new Date(s.at).getHours()));
    const span = ((close - open + 24) % 24) || 24;
    for (let i = 0; i < span; i++) { const h = (open + i) % 24; if (!inWindow(h, range, open)) continue; bars.push({ key: String(h), label: hourLabel(h), value: a.get(String(h)) ?? 0, prev: b.get(String(h)) ?? 0 }); }
  } else {
    const keyOf = (day: string) => (group === 'day' ? day : group === 'week' ? weekOf(day) : day.slice(0, 7));
    const a = sum(cur, (s) => keyOf(s.day));
    const keys = [...new Set(daysOf(range).map(keyOf))];
    bars = keys.map((k) => ({ key: k, label: group === 'month' ? MONTHS[Number(k.slice(5, 7)) - 1] : group === 'week' ? `Wk ${short(k)}` : short(k), value: a.get(k) ?? 0 }));
  }

  // The menu of the last night in the range: what sold, what's left (tonight only) and the pesos.
  const menuDay = range.to;
  const menu = await db.menus.get(menuDay);
  const sold = new Map<number, { q: number; amt: number; name: string }>();
  for (const s of cur.filter((x) => x.day === menuDay)) for (const l of s.lines) {
    const t = sold.get(l.itemId) ?? { q: 0, amt: 0, name: l.name.replace(/ · Half$/, '') };
    t.q += portions(l); t.amt += l.qty * l.price; sold.set(l.itemId, t);
  }
  const ids = [...new Set([...(menu?.itemIds ?? []), ...sold.keys()])];
  const items = new Map((await db.items.bulkGet(ids)).filter(Boolean).map((i) => [i!.id!, i!]));
  const stock = menuDay === tonight ? await onHandAll() : null;
  const rows: MenuRow[] = ids.map((id) => {
    const it = items.get(id);
    return { itemId: id, name: it?.name ?? sold.get(id)?.name ?? '?', sold: sold.get(id)?.q ?? 0, sales: sold.get(id)?.amt ?? 0, left: stock && it?.trackStock ? Math.max(0, stock.get(id) ?? 0) : null };
  }).sort((x, y) => y.sales - x.sales || x.name.localeCompare(y.name));

  return { range, prevRange, kpi: kpis(cur), prev: kpis(old), bars, menu: rows, menuDay, hours: [open, close] };
}

/** Preset ranges, all ending on a business day key. */
export function preset(name: 'tonight' | 'yesterday' | '7d' | '8w' | '6m', tonight: string): Range {
  switch (name) {
    case 'tonight': return { from: tonight, to: tonight };
    case 'yesterday': { const y = addDays(tonight, -1); return { from: y, to: y }; }
    case '7d': return { from: addDays(tonight, -6), to: tonight };
    case '8w': return { from: weekOf(addDays(tonight, -7 * 7)), to: tonight };
    case '6m': return { from: `${addDays(tonight.slice(0, 8) + '01', -150).slice(0, 7)}-01`, to: tonight };
  }
}
