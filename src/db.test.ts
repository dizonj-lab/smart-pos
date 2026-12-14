import { beforeEach, describe, expect, it } from 'vitest';
import { db, onHand, recordSale, recordWaste, resetAll, saleNo, seedIfEmpty, setCount, stockIn, StockError } from './db';
import { computeTotals } from './money';

async function item(name: string) {
  return (await db.items.filter((i) => i.name === name).first())!;
}
function sale(it: { id?: number; name: string; price: number }, qty: number) {
  const lines = [{ itemId: it.id!, name: it.name, price: it.price, qty }];
  return { mode: 'Dine-in' as const, lines, totals: computeTotals(lines, 'vat12', 0, 'none'), discount: 'none' as const, payments: [{ method: 'cash' as const, amount: computeTotals(lines, 'vat12', 0, 'none').due, tendered: 100000 }] };
}

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });

describe('stock', () => {
  it('sample starting counts are loaded', async () => {
    expect(await onHand((await item('Pork Adobo')).id!)).toBe(12);
  });
  it('a sale takes stock out', async () => {
    const a = await item('Pork Adobo');
    const s = await recordSale(sale(a, 3));
    expect(s.no).toBe(1);
    expect(await onHand(a.id!)).toBe(9);
  });
  it('blocks a sale that would go below zero, and saves nothing', async () => {
    const p = await item('Pinakbet'); // 6 on hand
    await expect(recordSale(sale(p, 7))).rejects.toBeInstanceOf(StockError);
    expect(await onHand(p.id!)).toBe(6);
    expect(await db.sales.count()).toBe(0);
  });
  it('selling the last one is allowed', async () => {
    const p = await item('Pinakbet');
    await recordSale(sale(p, 6));
    expect(await onHand(p.id!)).toBe(0);
    await expect(recordSale(sale(p, 1))).rejects.toThrow(/Not enough stock/);
  });
  it('items without stock tracking always sell', async () => {
    const r = await item('Steamed rice');
    await recordSale(sale(r, 50));
    expect(await db.sales.count()).toBe(1);
  });
  it('a count sets on-hand exactly, stock-in adds, waste removes', async () => {
    const a = await item('Pork Adobo');
    await setCount(a.id!, 20);
    expect(await onHand(a.id!)).toBe(20);
    await stockIn(a.id!, 5);
    expect(await onHand(a.id!)).toBe(25);
    await recordWaste(a.id!, 2);
    expect(await onHand(a.id!)).toBe(23);
    await expect(recordWaste(a.id!, 99)).rejects.toThrow(/Only 23/);
    await expect(setCount(a.id!, -1)).rejects.toThrow();
  });
  it('sale numbers go up', async () => {
    const a = await item('Pork Adobo');
    await recordSale(sale(a, 1));
    const s2 = await recordSale(sale(a, 1));
    expect(s2.no).toBe(2);
  });
});

describe('sale numbers per counter letter', () => {
  it('two counters number their own sales and never repeat a number', async () => {
    const r = await item('Steamed rice');
    const a1 = await recordSale(sale(r, 1), 'A');
    const b1 = await recordSale(sale(r, 1), 'B');
    const a2 = await recordSale(sale(r, 1), 'A');
    const b2 = await recordSale(sale(r, 1), 'B');
    expect([saleNo(a1), saleNo(a2)]).toEqual(['A-1', 'A-2']);
    expect([saleNo(b1), saleNo(b2)]).toEqual(['B-2', 'B-3']);
    expect(new Set([a1, a2, b1, b2].map(saleNo)).size).toBe(4);
  });
  it('a tablet without a letter keeps plain numbers after older (utak) sales', async () => {
    const r = await item('Steamed rice');
    await db.sales.add({ ...sale(r, 1), no: 154247, at: 1, day: '2026-12-01', status: 'ok' } as any);
    const s = await recordSale(sale(r, 1), '');
    expect(saleNo(s)).toBe('154248');
    expect(s.till).toBeUndefined();
    expect(saleNo(await recordSale(sale(r, 1), 'A'))).toBe('A-154249');
  });
});
