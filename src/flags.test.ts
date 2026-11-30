import { beforeEach, describe, expect, it } from 'vitest';
import { currentShift, db, logNoSale, openShift, recordSale, resetAll, seedIfEmpty, setActor, today, voidSale } from './db';
import { nightFlags } from './flags';
import { computeTotals, type Line } from './money';

async function sell(discount: 'none' | 'senior' = 'none') {
  const it = (await db.items.filter((i) => i.active && !i.trackStock).first())!;
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: it.price, qty: 1 }];
  const totals = computeTotals(lines, 'vat12', 0, discount);
  return recordSale({ mode: 'Dine-in', lines, totals, discount, ...(discount !== 'none' ? { discountInfo: { name: 'Lola', idNo: '1' } } : {}), payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
}

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); await db.sales.clear(); setActor({ name: 'Ana', role: 'cashier' }); await openShift(100000); });

describe('things to check', () => {
  it('nothing unusual on a clean night', async () => {
    await sell(); await sell();
    expect(await nightFlags(await today())).toEqual([]);
  });

  it('late voids and self-approved voids', async () => {
    const a = await sell(); const b = await sell(); await sell();
    await db.sales.update(a.id!, { at: Date.now() - 40 * 60_000 });
    await voidSale(a.id!, 'Customer cancelled', 'Ben');
    await voidSale(b.id!, 'Wrong order', 'Ana');
    const f = await nightFlags(await today());
    expect(f).toHaveLength(2);
    expect(f[0]).toMatchObject({ level: 'warn', text: expect.stringContaining('40 minutes later') });
    expect(f[1]).toMatchObject({ level: 'info', text: expect.stringContaining('approved by the same person') });
  });

  it('Senior/PWD sales without an ID photo', async () => {
    const s = await sell('senior');
    const f = await nightFlags(await today());
    expect(f).toEqual([expect.objectContaining({ kind: 'discount', text: expect.stringContaining(`#${s.no}`) })]);
  });

  it('logs drawer opens without a sale', async () => {
    await expect(logNoSale(' ')).rejects.toThrow();
    await logNoSale('Change for a big bill');
    expect((await currentShift())!.noSales).toEqual([expect.objectContaining({ by: 'Ana', reason: 'Change for a big bill' })]);
    const f = await nightFlags(await today());
    expect(f).toEqual([expect.objectContaining({ kind: 'nosale', level: 'info', text: expect.stringContaining('Ana (Change for a big bill)') })]);
  });
});
