import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, addToMenu, closeShift, countAll, currentShift, db, getMenu, onHand, openShift, recordSale, removeFromMenu, resetAll, seedIfEmpty, summarizeShift, today, voidSale } from './db';
import { computeTotals, type Line } from './money';

const item = async (name: string) => (await db.items.filter((i) => i.name === name).first())!;
async function sell(name: string, qty: number, payments?: any[]) {
  const it = await item(name);
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: it.price, qty }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  return recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: payments ?? [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
}

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });

describe('split payment', () => {
  it('accepts payments that add up to the amount due', async () => {
    const s = await sell('Pork Adobo', 2, [{ method: 'cash', amount: 10000, tendered: 10000 }, { method: 'gcash_qr', amount: 7000, reference: '123456' }]);
    expect(s.payments).toHaveLength(2);
  });
  it('refuses payments that do not add up', async () => {
    await expect(sell('Pork Adobo', 2, [{ method: 'cash', amount: 10000 }])).rejects.toThrow(/do not match/);
    expect(await db.sales.count()).toBe(0);
  });
});

describe('voids', () => {
  it('puts stock back and marks the sale void', async () => {
    const a = await item('Pork Adobo');
    const s = await sell('Pork Adobo', 3);
    expect(await onHand(a.id!)).toBe(9);
    await voidSale(s.id!, 'Wrong order');
    expect(await onHand(a.id!)).toBe(12);
    expect((await db.sales.get(s.id!))!.status).toBe('void');
  });
  it('needs a reason and cannot void twice', async () => {
    const s = await sell('Pork Adobo', 1);
    await expect(voidSale(s.id!, ' ')).rejects.toThrow(/reason/);
    await voidSale(s.id!, 'Customer cancelled');
    await expect(voidSale(s.id!, 'Again')).rejects.toThrow(/already void/);
  });
});

describe('shift close', () => {
  it('expected cash = float + cash sales, voids and GCash excluded', async () => {
    await openShift(100000); // ₱1,000 float
    await sell('Pork Adobo', 2); // ₱170 cash
    await sell('Bicol Express', 1, [{ method: 'gcash_tap', amount: 8500, reference: '999999' }]);
    const v = await sell('Beef Kaldereta', 1); // ₱95 cash, then void
    await voidSale(v.id!, 'Wrong order');
    await sell('Pork Adobo', 1, [{ method: 'cash', amount: 5000, tendered: 5000 }, { method: 'gcash_qr', amount: 3500, reference: '111111' }]);
    const sum = await summarizeShift((await currentShift())!);
    expect(sum.sales).toBe(3);
    expect(sum.voids).toBe(1);
    expect(sum.byMethod.cash).toBe(22000);
    expect(sum.expected).toBe(122000);
    const res = await closeShift(121500, 'short 5 pesos');
    expect(res.variance).toBe(-500);
    expect(await currentShift()).toBeUndefined();
  });
  it('only one shift open at a time', async () => {
    await openShift(0);
    await expect(openShift(0)).rejects.toThrow(/already open/);
  });
});

describe('end-of-night count', () => {
  it('sets every count and reports the difference', async () => {
    const a = await item('Pork Adobo'), b = await item('Bicol Express');
    const res = await countAll({ [a.id!]: 10, [b.id!]: 10 });
    expect(res.find((r) => r.itemId === a.id)!.diff).toBe(-2);
    expect(res.find((r) => r.itemId === b.id)!.diff).toBe(0);
    expect(await onHand(a.id!)).toBe(10);
  });
});

describe('daily menu', () => {
  it('tonight starts with every-day items; last night had the full menu', async () => {
    const day = await today();
    expect((await getMenu(day))!.itemIds).toHaveLength(4);
    expect((await getMenu(addDays(day, -1)))!.itemIds).toHaveLength(10);
  });
  it('bringing items over records the portions carried', async () => {
    const day = await today();
    const a = await item('Pork Adobo'), r = await item('Steamed rice');
    await addToMenu(day, [], [a.id!, r.id!]);
    const m = (await getMenu(day))!;
    expect(m.itemIds).toContain(a.id);
    expect(m.carried[a.id!]).toBe(12);
    expect(m.carried[r.id!]).toBeUndefined(); // rice is not stock-tracked
    await removeFromMenu(day, a.id!);
    expect((await getMenu(day))!.itemIds).not.toContain(a.id);
  });
  it('addDays crosses month ends', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-01', -1)).toBe('2026-11-30');
  });
});
