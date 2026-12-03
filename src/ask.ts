/**
 * The supervisors' Ask page. A few common questions are worked out right here on the tablet (no internet
 * needed); anything else goes to the AI helper on Buddy's, with a compact data pack of recent sales.
 */
import { addDays, db, getMenu, onHandAll, today, type Sale } from './db';
import { peso, portions } from './money';
import { getSyncConfig } from './sync';

export interface Night { day: string; weekday: string; gross: number; orders: number }
export interface DataPack {
  outlet: string; tonight: string; nights: Night[];
  dishes: { name: string; perNight: Record<string, number>; sales: number }[]; // portions per night, last 28 nights
  hours: { hour: number; avgSales: number }[];
  menu: { name: string; soldSoFar: number; left: number | null }[];
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const weekdayOf = (day: string) => WEEKDAYS[new Date(day + 'T12:00:00').getDay()];
const hourName = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;
const ok = (s: Sale) => s.status !== 'void';
const nameOf = (l: { name: string }) => l.name.replace(/ · Half$/, '');

/** The last 28 nights before tonight, tonight's progress, and the menu. Small enough to send to the AI. */
export async function buildDataPack(): Promise<DataPack> {
  const tonight = await today();
  const from = addDays(tonight, -28);
  const sales = (await db.sales.where('day').between(from, tonight, true, true).toArray()).filter(ok);
  const days = Array.from({ length: 28 }, (_, i) => addDays(tonight, -28 + i));
  const nights = days.map((d) => { const s = sales.filter((x) => x.day === d); return { day: d, weekday: weekdayOf(d), gross: s.reduce((a, x) => a + x.totals.due, 0), orders: s.length }; });
  const dish = new Map<string, { perNight: Record<string, number>; sales: number }>();
  const hours = new Map<number, number>();
  for (const s of sales) {
    if (s.day !== tonight) hours.set(new Date(s.at).getHours(), (hours.get(new Date(s.at).getHours()) ?? 0) + s.totals.due);
    for (const l of s.lines) {
      const k = nameOf(l); const t = dish.get(k) ?? { perNight: {}, sales: 0 };
      t.perNight[s.day] = (t.perNight[s.day] ?? 0) + portions(l); t.sales += l.qty * l.price; dish.set(k, t);
    }
  }
  const worked = Math.max(1, nights.filter((n) => n.orders).length);
  const menu = await getMenu(tonight);
  const stock = await onHandAll();
  const items = menu ? (await db.items.bulkGet(menu.itemIds)).filter(Boolean) : [];
  return {
    outlet: (await db.settings.get('main'))?.outlet ?? '',
    tonight, nights,
    dishes: [...dish.entries()].sort((a, b) => b[1].sales - a[1].sales).slice(0, 40).map(([name, v]) => ({ name, ...v })),
    hours: [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([hour, v]) => ({ hour, avgSales: Math.round(v / worked) })),
    menu: items.map((i) => ({ name: i!.name, soldSoFar: dish.get(i!.name)?.perNight[tonight] ?? 0, left: i!.trackStock ? Math.max(0, stock.get(i!.id!) ?? 0) : null })),
  };
}

export interface CookRow { name: string; expect: number; soldSoFar: number; left: number | null; cook: number }

/** How much of each dish on tonight's menu to have ready: the same weekday over the last 4 weeks, weighed with the last 7 nights, plus 10%. */
export function cookPlan(p: DataPack): CookRow[] {
  const same = [7, 14, 21, 28].map((w) => addDays(p.tonight, -w));
  const recent = Array.from({ length: 7 }, (_, i) => addDays(p.tonight, -1 - i));
  const opened = (d: string) => (p.nights.find((n) => n.day === d)?.orders ?? 0) > 0;
  const avg = (perNight: Record<string, number>, days: string[]) => { const ds = days.filter(opened); return ds.length ? ds.reduce((a, d) => a + (perNight[d] ?? 0), 0) / ds.length : null; };
  return p.menu.map((m) => {
    const per = p.dishes.find((d) => d.name === m.name)?.perNight ?? {};
    const a = avg(per, same), b = avg(per, recent);
    const base = a !== null && b !== null ? 0.6 * a + 0.4 * b : a ?? b ?? 0;
    const expect = Math.ceil(base * 1.1);
    const cook = Math.max(0, expect - m.soldSoFar - (m.left ?? 0));
    return { name: m.name, expect, soldSoFar: m.soldSoFar, left: m.left, cook };
  }).sort((x, y) => y.cook - x.cook || y.expect - x.expect);
}

export const QUICK = [
  { id: 'cook', q: 'How much should we cook tonight?' },
  { id: 'best', q: 'What sold best in the last 7 nights?' },
  { id: 'hour', q: 'When are we busiest?' },
  { id: 'week', q: 'How did this week compare with last week?' },
] as const;
export type QuickId = typeof QUICK[number]['id'];

/** Answers worked out on the tablet. */
export function quickAnswer(id: QuickId, p: DataPack): string {
  const last = (n: number, offset = 0) => p.nights.slice(p.nights.length - n - offset, p.nights.length - offset);
  if (id === 'cook') {
    const rows = cookPlan(p);
    if (!rows.length) return "Tonight's menu isn't set yet. Set it in Kitchen › Menu first.";
    const cookNow = rows.filter((r) => r.cook > 0);
    return [
      `Tonight is a ${weekdayOf(p.tonight)}. Based on the last 4 ${weekdayOf(p.tonight)}s and the last 7 nights, plus 10% extra:`,
      ...rows.map((r) => `• ${r.name}: expect about ${r.expect} portions. Sold ${r.soldSoFar} so far${r.left !== null ? `, ${r.left} left` : ''}.${r.cook ? ` Cook about ${r.cook} more.` : ' Enough for now.'}`),
      cookNow.length ? '' : 'Everything on the menu should last the night.',
    ].filter(Boolean).join('\n');
  }
  if (id === 'best') {
    const days = new Set(last(7).map((n) => n.day));
    const top = p.dishes.map((d) => ({ name: d.name, n: Object.entries(d.perNight).filter(([k]) => days.has(k)).reduce((a, [, v]) => a + v, 0) })).filter((d) => d.n).sort((a, b) => b.n - a.n).slice(0, 5);
    if (!top.length) return 'No sales in the last 7 nights yet.';
    return ['Most portions sold in the last 7 nights:', ...top.map((d, i) => `${i + 1}. ${d.name}: ${d.n} portions`)].join('\n');
  }
  if (id === 'hour') {
    const top = [...p.hours].sort((a, b) => b.avgSales - a.avgSales).slice(0, 3);
    if (!top.length) return 'Not enough sales yet to tell.';
    return [`Busiest hours on an average night (last 28 nights):`, ...top.map((h, i) => `${i + 1}. ${hourName(h.hour)} to ${hourName((h.hour + 1) % 24)}: about ${peso(h.avgSales)}`)].join('\n');
  }
  const a = last(7), b = last(7, 7);
  const sum = (ns: Night[]) => ns.reduce((x, n) => x + n.gross, 0);
  const orders = (ns: Night[]) => ns.reduce((x, n) => x + n.orders, 0);
  const pct = sum(b) ? Math.round(((sum(a) - sum(b)) / sum(b)) * 100) : null;
  return [
    `Last 7 nights: ${peso(sum(a))} from ${orders(a)} orders.`,
    `The 7 nights before: ${peso(sum(b))} from ${orders(b)} orders.`,
    pct === null ? '' : `That is ${pct >= 0 ? 'up' : 'down'} ${Math.abs(pct)}%.`,
  ].filter(Boolean).join('\n');
}

/** Is the AI helper set up on the sync service? */
export async function aiReady(fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<boolean> {
  const cfg = await getSyncConfig();
  try {
    const r = await fetchImpl(`${cfg.url.replace(/\/$/, '')}/ai`, { headers: cfg.key ? { authorization: `Bearer ${cfg.key}` } : {} });
    return r.ok && !!(await r.json()).ready;
  } catch { return false; }
}

export async function askAi(question: string, pack: DataPack, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<string> {
  const cfg = await getSyncConfig();
  const r = await fetchImpl(`${cfg.url.replace(/\/$/, '')}/ai`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}) },
    body: JSON.stringify({ outlet: cfg.outlet, question, data: pack }),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error || 'Could not reach Buddy\'s. Check the Wi-Fi.');
  return b.answer as string;
}
