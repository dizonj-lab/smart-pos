/**
 * Kitchen numbers for cooks who cook to the current orders:
 *  - cook plan: for each dish on tonight's menu, portions ordered vs portions left, and when it runs out at the current pace;
 *  - velocity: orders since the shift opened, the average per hour, the last 30 minutes, and orders per half hour;
 *  - tickets: tonight's orders the kitchen hasn't marked done yet.
 */
import { db, getSettings, onHandAll, today, type Sale } from './db';
import { DEFAULT_LEAD_MIN, deliveriesByItem, freshness, traysOf, type Freshness, type Tray } from './batches';
import { portions } from './money';

export interface DishPlan {
  itemId: number; name: string; category: string;
  ordered: number; // portions sold tonight
  left: number | null; // portions on hand now; null when the item's stock isn't tracked
  perHour: number; // portions per hour since the shift opened
  runsOutMin: number | null; // minutes until it runs out at that pace
  status: 'ok' | 'low' | 'out' | 'untracked';
  delivered: number; // portions delivered tonight, all batches added up
  trays: Tray[]; // what is left of each batch, oldest first
  fresh: Freshness; // the worst tray: due means a tray is past 4 hours (or carried over) and needs refreshing
  sendMore: boolean; // runs out before the kitchen could get the next batch here
}
export interface Velocity {
  since: number; // when the shift opened (or the first order, if no shift is open)
  orders: number;
  perHour: number;
  last30PerHour: number;
  trend: 'busier' | 'slower' | 'steady';
  avgTicketMin: number | null; // order to marked done
  buckets: { start: number; orders: number }[]; // per 30 minutes since `since`
}
export interface KitchenView { day: string; leadMin: number; dishes: DishPlan[]; velocity: Velocity; tickets: Sale[] }

const HALF_HOUR = 30 * 60_000;

/** Low means less than about half an hour left at the current pace, and never more than 2 portions before that. */
export function dishStatus(left: number | null, perHour: number): DishPlan['status'] {
  if (left === null) return 'untracked';
  if (left <= 0) return 'out';
  return left <= Math.max(2, Math.ceil(perHour / 2)) ? 'low' : 'ok';
}

export function velocityOf(sales: Sale[], since: number, now: number): Velocity {
  const ok = sales.filter((s) => s.status === 'ok' && s.at >= since && s.at <= now);
  const hours = Math.max((now - since) / 3_600_000, 0.25);
  const perHour = ok.length / hours;
  const last30PerHour = ok.filter((s) => s.at > now - HALF_HOUR).length * 2;
  const trend = now - since < HALF_HOUR ? 'steady' : last30PerHour > perHour * 1.15 ? 'busier' : last30PerHour < perHour * 0.85 ? 'slower' : 'steady';
  const served = ok.filter((s) => s.servedAt);
  const avgTicketMin = served.length ? served.reduce((a, s) => a + (s.servedAt! - s.at), 0) / served.length / 60_000 : null;
  const buckets: Velocity['buckets'] = [];
  for (let t = since; t < now; t += HALF_HOUR) buckets.push({ start: t, orders: ok.filter((s) => s.at >= t && s.at < t + HALF_HOUR).length });
  return { since, orders: ok.length, perHour, last30PerHour, trend, avgTicketMin, buckets };
}

export async function kitchenView(now = Date.now()): Promise<KitchenView> {
  const day = await today();
  const sales = (await db.sales.where('day').equals(day).toArray()).sort((a, b) => a.at - b.at);
  const ok = sales.filter((s) => s.status === 'ok');
  const shifts = (await db.shifts.toArray()).filter((s) => s.day === day);
  const since = Math.min(...shifts.map((s) => s.openedAt), ok[0]?.at ?? now);

  const ordered = new Map<number, number>();
  for (const s of ok) for (const l of s.lines) ordered.set(l.itemId, (ordered.get(l.itemId) ?? 0) + portions(l));
  const menu = await db.menus.get(day);
  const ids = [...new Set([...(menu?.itemIds ?? []), ...ordered.keys(), ...(await deliveriesByItem(day)).keys()])];
  const items = new Map((await db.items.bulkGet(ids)).filter(Boolean).map((i) => [i!.id!, i!]));
  const stock = await onHandAll();
  const hours = Math.max((now - since) / 3_600_000, 0.25);
  const batches = await deliveriesByItem(day);
  const leadMin = (await getSettings()).deliveryLeadMin ?? DEFAULT_LEAD_MIN;
  const rankF = { ok: 0, soon: 1, due: 2 };

  const dishes: DishPlan[] = ids.filter((id) => items.has(id)).map((id) => {
    const it = items.get(id)!;
    const n = ordered.get(id) ?? 0;
    const left = it.trackStock ? Math.max(0, stock.get(id) ?? 0) : null;
    const perHour = n / hours;
    const runsOutMin = left !== null && left > 0 && perHour > 0 ? (left / perHour) * 60 : null;
    const mine = batches.get(id) ?? [];
    const trays = left !== null && (mine.length || left > 0) ? traysOf(mine, left) : [];
    const fresh = trays.reduce<Freshness>((w, t) => { const f = freshness(t, now); return rankF[f] > rankF[w] ? f : w; }, 'ok');
    return {
      itemId: id, name: it.name, category: it.category, ordered: n, left, perHour, runsOutMin,
      status: dishStatus(left, perHour),
      delivered: mine.reduce((a, m) => a + m.qty, 0), trays, fresh,
      sendMore: left !== null && (left <= 0 ? n > 0 : runsOutMin !== null && runsOutMin <= leadMin),
    };
  });
  const rank = { out: 0, low: 1, ok: 2, untracked: 3 };
  dishes.sort((a, b) => rank[a.status] - rank[b.status] || (a.runsOutMin ?? Infinity) - (b.runsOutMin ?? Infinity) || b.ordered - a.ordered);

  return { day, leadMin, dishes, velocity: velocityOf(sales, since, now), tickets: ok.filter((s) => !s.servedAt) }; // oldest first, so the kitchen works in order
}

/** The kitchen marks an order as done (or undoes it). Synced, so every tablet sees it. */
export async function markServed(saleId: number, done = true) {
  await db.sales.update(saleId, { servedAt: done ? Date.now() : undefined });
}
