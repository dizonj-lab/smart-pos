import { beforeEach, describe, expect, it } from 'vitest';
import { cashCheck, closeShift, db, openShift, recordSale, resetAll, seedIfEmpty, today, voidSale } from './db';
import { computeTotals, type Line } from './money';

async function sell(name: string, qty: number, payments?: any[]) {
  const it = (await db.items.filter((i) => i.name === name).first())!;
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: it.price, qty }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  return recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: payments ?? [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
}
const anyItem = async () => (await db.items.toCollection().first())!;

beforeEach(async () => {
  await resetAll(); await seedIfEmpty();
  const it = await anyItem();
  await db.items.update(it.id!, { trackStock: false, price: 10000 }); // ₱100, always sellable
});

describe('cash drawer vs sales tonight', () => {
  it('cash sales + floats = what should be in the drawer; GCash and voids do not count', async () => {
    const name = (await anyItem()).name;
    await openShift(100000); // ₱1,000 float
    await sell(name, 2); // ₱200 cash
    await sell(name, 1, [{ method: 'gcash_qr', amount: 10000, reference: '123' }]);
    await sell(name, 1, [{ method: 'cash', amount: 4000, tendered: 5000 }, { method: 'gcash_tap', amount: 6000, reference: '456' }]); // ₱40 cash
    const v = await sell(name, 1); await voidSale(v.id!, 'Wrong order');
    let c = await cashCheck(await today());
    expect(c.cashSales).toBe(24000);
    expect(c.shouldHave).toBe(124000);
    expect(c.allClosed).toBe(false);
    expect(c.variance).toBeUndefined();
    await closeShift(123500, 'short 5');
    c = await cashCheck(await today());
    expect(c.counted).toBe(123500);
    expect(c.variance).toBe(-500);
    expect(c.drawers[0].variance).toBe(-500);
    expect(c.drawers[0].mine).toBe(true);
  });

  it('cash taken with no shift open is listed, not lost', async () => {
    const name = (await anyItem()).name;
    const s = await sell(name, 1); // no shift
    await openShift(50000);
    await sell(name, 1);
    await closeShift(70000);
    const c = await cashCheck(await today());
    expect(c.cashSales).toBe(20000);
    expect(c.inDrawers).toBe(10000);
    expect(c.outside).toEqual({ count: 1, amount: 10000, nos: [s.no] });
    expect(c.shouldHave).toBe(70000);
    expect(c.variance).toBe(0);
  });

  it('includes drawers from other tablets (arrived by sync)', async () => {
    const day = await today();
    await db.shifts.add({ day, device: 'other-tablet', openedAt: Date.now(), float: 20000, closedAt: Date.now(), counted: 20000, expected: 20000 });
    await openShift(10000);
    const c = await cashCheck(day);
    expect(c.drawers).toHaveLength(2);
    expect(c.drawers.filter((d) => !d.mine)).toHaveLength(1);
    expect(c.floats).toBe(30000);
    expect(c.allClosed).toBe(false);
  });
});
