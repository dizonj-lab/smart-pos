import { beforeEach, describe, expect, it } from 'vitest';
import { addToMenu, db, onHand, recordSale, resetAll, seedIfEmpty, setCount, today, openShift, type StockMove } from './db';
import { freshness, recordDelivery, recordLeftovers, REFRESH_MS, traysOf, weightCheck } from './batches';
import { kitchenView } from './kitchen';
import { lossCheck } from './leak';
import { computeTotals, type Line } from './money';

const item = async (name: string) => (await db.items.filter((i) => i.name === name).first())!;
async function sell(name: string, qty: number) {
  const it = await item(name);
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: it.price, qty }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  return recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
}
const mv = (at: number, qty: number, cookedAt?: number): StockMove => ({ itemId: 1, type: 'in', qty, at, day: 'd', batch: { cookedAt } });

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });

describe('weight check', () => {
  it('flags portions more than 10% off the standard weight', () => {
    expect(weightCheck(12, 4200, 350)).toBeNull();
    expect(weightCheck(14, 4200, 350)!.note).toMatch(/small.*about 12 portions/);
    expect(weightCheck(9, 4200, 350)!.note).toMatch(/big/);
    expect(weightCheck(14, undefined, 350)).toBeNull();
    expect(weightCheck(14, 4200, undefined)).toBeNull();
  });
});

describe('trays', () => {
  it('sells the oldest food first, so what is left is the newest batch', () => {
    const t = traysOf([mv(2000, 10), mv(1000, 20)], 15);
    expect(t.map((x) => [x.at, x.left])).toEqual([[1000, 5], [2000, 10]]);
  });
  it('shows stock from before tonight as an earlier tray that needs reheating', () => {
    const t = traysOf([mv(1000, 10)], 13);
    expect(t[0]).toMatchObject({ carried: true, left: 3 });
    expect(freshness(t[0], 1000)).toBe('due');
  });
  it('refresh is due 4 hours after cooking, and soon in the last 45 minutes', () => {
    const [t] = traysOf([mv(5000, 10, 1000)], 10);
    expect(t.refreshBy).toBe(1000 + REFRESH_MS);
    expect(freshness(t, 1000 + REFRESH_MS - 50 * 60_000)).toBe('ok');
    expect(freshness(t, 1000 + REFRESH_MS - 30 * 60_000)).toBe('soon');
    expect(freshness(t, 1000 + REFRESH_MS)).toBe('due');
  });
});

describe('deliveries and the kitchen', () => {
  it('adds up batches at any time and tells the kitchen when to send more', async () => {
    const day = await today();
    const adobo = await item('Pork Adobo');
    await db.items.update(adobo.id!, { servingSize: 350 });
    await addToMenu(day, [adobo.id!]);
    await setCount(adobo.id!, 0);
    await openShift(0);
    expect(await recordDelivery({ ...adobo, servingSize: 350 }, { portions: 12, grams: 4200, from: 'Rey' })).toBeNull();
    const warn = await recordDelivery({ ...adobo, servingSize: 350 }, { portions: 14, grams: 4200 });
    expect(warn?.note).toMatch(/small/);
    expect(await onHand(adobo.id!)).toBe(26);
    await sell('Pork Adobo', 20);
    const d = (await kitchenView()).dishes.find((x) => x.itemId === adobo.id)!;
    expect(d.delivered).toBe(26);
    expect(d.left).toBe(6);
    expect(d.trays.reduce((a, t) => a + t.left, 0)).toBe(6);
    expect(d.sendMore).toBe(true); // 20 sold in the first quarter hour: 6 left lasts minutes, under the 60-minute lead
    const m = (await db.moves.toArray()).find((x) => x.batch?.from === 'Rey')!;
    expect(m.batch).toMatchObject({ grams: 4200, from: 'Rey' });
  });
  it('refuses bad portions', async () => {
    const adobo = await item('Pork Adobo');
    await expect(recordDelivery(adobo, { portions: 0 })).rejects.toThrow(/Portions/);
    await expect(recordDelivery(adobo, { portions: 2.5 })).rejects.toThrow(/Portions/);
  });
});

describe('leftover log', () => {
  it('carries fresh food over, writes off the rest, and a shortfall shows in the Loss check', async () => {
    const day = await today();
    const adobo = await item('Pork Adobo');
    const bicol = await item('Bicol Express');
    await setCount(adobo.id!, 10); await setCount(bicol.id!, 8);
    const res = await recordLeftovers([
      { itemId: adobo.id!, counted: 7, grams: 2450, state: 'fresh', action: 'carry' },
      { itemId: bicol.id!, counted: 8, state: 'spoiled', action: 'discard', reason: 'sour smell' },
    ], day);
    expect(res.find((r) => r.itemId === adobo.id)!.gap).toBe(-3);
    expect(await onHand(adobo.id!)).toBe(7); // carried over to tonight
    expect(await onHand(bicol.id!)).toBe(0); // thrown away
    const waste = (await db.moves.toArray()).find((m) => m.type === 'waste' && m.itemId === bicol.id)!;
    expect(waste.note).toMatch(/Spoiled: sour smell/);
    expect(waste.leftover).toMatchObject({ state: 'spoiled', action: 'discard' });
    const c = await lossCheck(day);
    expect(c.missing.find((x) => x.itemId === adobo.id)!.portions).toBe(3);
    expect(c.missing.find((x) => x.itemId === bicol.id)).toBeUndefined();
  });
  it('fresh food given away leaves stock as waste with what was done', async () => {
    const day = await today();
    const adobo = await item('Pork Adobo');
    await setCount(adobo.id!, 4);
    await recordLeftovers([{ itemId: adobo.id!, counted: 4, state: 'fresh', action: 'staff' }], day);
    expect(await onHand(adobo.id!)).toBe(0);
    expect((await db.moves.toArray()).some((m) => m.type === 'waste' && /Staff meal/.test(m.note ?? ''))).toBe(true);
  });
  it('spoiled food can only be thrown away, and needs a reason', async () => {
    const adobo = await item('Pork Adobo');
    await setCount(adobo.id!, 4);
    await expect(recordLeftovers([{ itemId: adobo.id!, counted: 4, state: 'spoiled', action: 'carry', reason: 'x' }])).rejects.toThrow(/thrown away/);
    await expect(recordLeftovers([{ itemId: adobo.id!, counted: 4, state: 'expired', action: 'discard' }])).rejects.toThrow(/wrong/);
    expect(await onHand(adobo.id!)).toBe(4);
  });
});
