import { beforeEach, describe, expect, it } from 'vitest';
import { db, onHand, recordSale, resetAll, seedIfEmpty, stockIn, voidSale } from './db';
import { computeTotals, portions, type Line } from './money';
import { servingText } from './photo';
import { kitchenView } from './kitchen';

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });

describe('half servings', () => {
  it('sells a half at its own price and uses half a portion of stock; a void puts it back', async () => {
    const it = (await db.items.filter((i) => i.name === 'Pork Adobo').first())!;
    await db.items.update(it.id!, { halfPrice: 5000, servingSize: 350, servingUnit: 'g' });
    await stockIn(it.id!, 2, 'Cooked');
    const start = await onHand(it.id!);
    const lines: Line[] = [
      { itemId: it.id!, name: it.name, price: it.price, qty: 1 },
      { itemId: it.id!, name: `${it.name} · Half`, price: 5000, qty: 3, half: true },
    ];
    const totals = computeTotals(lines, 'vat12', 0, 'none');
    expect(totals.due).toBe(it.price + 15000);
    const s = await recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
    expect(await onHand(it.id!)).toBe(start - 2.5);
    expect((await kitchenView()).dishes.find((d) => d.itemId === it.id)!.ordered).toBe(2.5);
    await voidSale(s.id!, 'test');
    expect(await onHand(it.id!)).toBe(start);
  });

  it('blocks a half when not even half a portion is left', async () => {
    const it = (await db.items.filter((i) => i.name === 'Pork Adobo').first())!;
    const have = await onHand(it.id!);
    const lines: Line[] = [{ itemId: it.id!, name: it.name, price: 5000, qty: have * 2 + 1, half: true }];
    const totals = computeTotals(lines, 'vat12', 0, 'none');
    await expect(recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] })).rejects.toThrow();
  });

  it('describes the serving size, halved for a half', () => {
    expect(portions({ qty: 3, half: true })).toBe(1.5);
    expect(servingText({ servingSize: 350, servingUnit: 'g' })).toBe('350 g');
    expect(servingText({ servingSize: 350, servingUnit: 'g' }, true)).toBe('175 g');
    expect(servingText({ servingSize: 150, pieces: 6 })).toBe('150 g · 6 pcs');
    expect(servingText({ servingSize: 473, servingUnit: 'ml' })).toBe('473 ml');
    expect(servingText({})).toBe('');
  });
});
