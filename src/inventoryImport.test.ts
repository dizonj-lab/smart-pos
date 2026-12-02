import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { db, onHand, seedIfEmpty, setCount } from './db';
import { applyUtakInventory } from './inventoryImport';

const csv = readFileSync(new URL('./data/utak-beverages-2026-12-02.csv', import.meta.url), 'utf8');

describe('loading a utak inventory export', () => {
  it('sets every drink to its utak count, with negatives and blanks at zero', async () => {
    await seedIfEmpty('utak');
    const coke = (await db.items.filter((i) => i.name === 'Coke Mismo').first())!;
    await setCount(coke.id!, 30); // stock on this tablet before the import
    const r = await applyUtakInventory(csv);
    expect(r.zeroed).toBe(23);
    expect(r.counted).toBe(0);
    expect(r.added).toBe(0);
    expect(await onHand(coke.id!)).toBe(0);
    const water = (await db.items.filter((i) => i.name === 'Bottled Water').first())!;
    expect(await onHand(water.id!)).toBe(0);
    // A second load changes nothing.
    const before = await db.moves.count();
    await applyUtakInventory(csv);
    expect(await db.moves.count()).toBe(before);
  });
  it('adds a new item and keeps a positive count', async () => {
    const extra = csv.trim() + '\n"24","05 Beverage","Kopiko 78","","35","20","","12","false","","false","false"\n';
    const r = await applyUtakInventory(extra);
    expect(r.added).toBe(1);
    const k = (await db.items.filter((i) => i.name === 'Kopiko 78').first())!;
    expect(k.category).toBe('Beverage');
    expect(await onHand(k.id!)).toBe(12);
  });
});
