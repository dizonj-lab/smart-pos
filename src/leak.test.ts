import { beforeEach, describe, expect, it } from 'vitest';
import { countAll, db, onHand, openShift, recordSale, recordWaste, resetAll, seedIfEmpty, today, voidSale } from './db';
import { lossCheck } from './leak';
import { computeTotals, type Line } from './money';

const item = async (name: string) => (await db.items.filter((i) => i.name === name).first())!;
async function sell(name: string, qty: number) {
  const it = await item(name);
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: it.price, qty }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  return recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
}

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); await openShift(0); });

describe('loss check', () => {
  it('nothing missing when the count matches the sales', async () => {
    const a = await item('Pork Adobo');
    await sell('Pork Adobo', 2);
    await countAll({ [a.id!]: await onHand(a.id!) });
    const c = await lossCheck(await today());
    expect(c.missing).toEqual([]);
    expect(c.level).toBe('ok');
  });

  it('food counted short of the sales is flagged at menu price; waste is not', async () => {
    const a = await item('Pork Adobo');
    await sell('Pork Adobo', 2);
    await recordWaste(a.id!, 1, 'Dropped');
    const expected = await onHand(a.id!);
    await countAll({ [a.id!]: expected - 3 }); // 3 portions gone with no sale
    const c = await lossCheck(await today());
    expect(c.missing).toHaveLength(1);
    expect(c.missing[0]).toMatchObject({ name: 'Pork Adobo', portions: 3, value: 3 * a.price });
    expect(c.waste).toBe(1);
    expect(c.level).toBe('check'); // 3 × ₱85 = ₱255, over ₱200
  });

  it('counts voids per person', async () => {
    const s = await sell('Pork Adobo', 1);
    await voidSale(s.id!, 'Wrong order');
    const c = await lossCheck(await today());
    expect(c.voids).toBe(1);
    expect(c.people.reduce((n, p) => n + p.voids, 0)).toBe(1);
  });
});
