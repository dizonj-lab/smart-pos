import { beforeEach, describe, expect, it } from 'vitest';
import { addToMenu, db, openShift, recordSale, resetAll, seedIfEmpty, stockIn, today } from './db';
import { dishStatus, kitchenView, markServed, velocityOf } from './kitchen';
import { computeTotals, type Line } from './money';

const item = async (name: string) => (await db.items.filter((i) => i.name === name).first())!;
async function sell(name: string, qty: number) {
  const it = await item(name);
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: it.price, qty }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  return recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
}

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });

describe('kitchen cook plan', () => {
  it('shows ordered vs left for tonight\'s dishes, lowest first, and open tickets', async () => {
    const day = await today();
    const adobo = await item('Pork Adobo');
    await addToMenu(day, [adobo.id!]);
    await openShift(0);
    await stockIn(adobo.id!, 5, 'Cooked batch');
    const before = (await kitchenView()).dishes.find((d) => d.name === 'Pork Adobo')!;
    const s = await sell('Pork Adobo', 3);
    const k = await kitchenView();
    const d = k.dishes.find((x) => x.name === 'Pork Adobo')!;
    expect(d.ordered).toBe(3);
    expect(d.left).toBe(before.left! - 3);
    expect(k.velocity.orders).toBe(1);
    expect(k.tickets.map((t) => t.id)).toEqual([s.id]);
    await markServed(s.id!);
    expect((await kitchenView()).tickets).toEqual([]);
  });

  it('flags low and sold-out dishes', () => {
    expect(dishStatus(0, 4)).toBe('out');
    expect(dishStatus(2, 0)).toBe('low');
    expect(dishStatus(3, 8)).toBe('low'); // under half an hour at 8 an hour
    expect(dishStatus(10, 8)).toBe('ok');
    expect(dishStatus(null, 8)).toBe('untracked');
  });

  it('works out the pace since the shift opened and in the last 30 minutes', () => {
    const t0 = Date.parse('2026-11-30T19:00:00+08:00');
    const min = 60_000;
    const sale = (m: number) => ({ at: t0 + m * min, status: 'ok' } as any);
    const v = velocityOf([sale(10), sale(70), sale(100), sale(105), sale(110)], t0, t0 + 120 * min);
    expect(v.orders).toBe(5);
    expect(v.perHour).toBeCloseTo(2.5);
    expect(v.last30PerHour).toBe(6); // 3 orders in the last 30 minutes
    expect(v.trend).toBe('busier');
    expect(v.buckets.map((b) => b.orders)).toEqual([1, 0, 1, 3]);
  });
});
