import { db, type Sale } from './db';

/**
 * Loss check: signs that food left the kitchen without being rung up, or cash left the drawer.
 * A cashier who serves an order without entering it leaves no sale behind, so the drawer still
 * matches. What gives it away is the stock: at the end-of-night count there is less food than
 * the sales explain. This adds those signs up per night and per person.
 */
export interface MissingItem { itemId: number; name: string; portions: number; value: number }
export interface PersonSigns { name: string; sales: number; voids: number; voided: number; discounts: number; short: number }
export interface LossCheck {
  day: string;
  missing: MissingItem[]; // counted less than the sales left: likely served but not rung up (or taken)
  missingValue: number; // at menu price, centavos
  waste: number; // portions written off as waste, with a reason (not a loss signal on its own)
  drawerShort: number; // sum of drawers closed short that night, centavos
  voids: number;
  voidedValue: number;
  people: PersonSigns[];
  level: 'ok' | 'watch' | 'check'; // check: worth looking into tonight
}

export async function lossCheck(day: string): Promise<LossCheck> {
  const [moves, sales, shifts, items] = await Promise.all([
    db.moves.where('day').equals(day).toArray(),
    db.sales.where('day').equals(day).toArray(),
    db.shifts.where('day').equals(day).toArray(),
    db.items.toArray(),
  ]);
  const itemById = new Map(items.map((i) => [i.id!, i]));
  // End-of-night counts that came out lower than the system expected. Starting counts are setup, not loss.
  const short = new Map<number, number>();
  for (const m of moves) if (m.type === 'count' && m.qty < 0 && !/starting/i.test(m.note ?? '')) short.set(m.itemId, (short.get(m.itemId) ?? 0) - m.qty);
  const missing = [...short].map(([itemId, portions]) => {
    const it = itemById.get(itemId);
    return { itemId, name: it?.name ?? 'Item ' + itemId, portions, value: portions * (it?.price ?? 0) };
  }).sort((a, b) => b.value - a.value);
  const missingValue = missing.reduce((a, m) => a + m.value, 0);
  const waste = moves.filter((m) => m.type === 'waste').reduce((a, m) => a - m.qty, 0);
  const drawerShort = shifts.filter((s) => s.closedAt && s.counted !== undefined && s.expected !== undefined && s.counted < s.expected)
    .reduce((a, s) => a + (s.expected! - s.counted!), 0);

  const people = new Map<string, PersonSigns>();
  const who = (n?: string) => { const k = n || 'Unknown'; if (!people.has(k)) people.set(k, { name: k, sales: 0, voids: 0, voided: 0, discounts: 0, short: 0 }); return people.get(k)!; };
  for (const s of sales as Sale[]) {
    const p = who(s.by);
    if (s.status === 'void') { p.voids++; p.voided += s.totals.due; } else p.sales++;
    if (s.status !== 'void' && s.discount !== 'none') p.discounts++;
  }
  for (const s of shifts) if (s.closedAt && s.counted !== undefined && s.expected !== undefined && s.counted < s.expected) who(s.openedBy).short += s.expected - s.counted;

  const voidList = sales.filter((s) => s.status === 'void');
  const voidedValue = voidList.reduce((a, s) => a + s.totals.due, 0);
  const level: LossCheck['level'] = missingValue >= 20000 || drawerShort >= 20000 ? 'check' : missingValue > 0 || drawerShort > 0 || voidList.length >= 3 ? 'watch' : 'ok';
  return {
    day, missing, missingValue, waste, drawerShort, voids: voidList.length, voidedValue,
    people: [...people.values()].filter((p) => p.name !== 'Unknown' || p.sales + p.voids > 0).sort((a, b) => b.voids + b.short - (a.voids + a.short)),
    level,
  };
}
