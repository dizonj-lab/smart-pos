import { beforeEach, describe, expect, it } from 'vitest';
import { fromUtakCsv, parseCsv } from './catalog';
import { db, onHand, resetAll, seedIfEmpty } from './db';
import csv from './data/kusinaku-items.csv?raw';

describe('CSV parsing', () => {
  it('handles quotes, doubled quotes, commas and a byte-order mark', () => {
    expect(parseCsv('﻿"a","b, c","say ""hi"""\r\n"1","2","3"\n')).toEqual([['a', 'b, c', 'say "hi"'], ['1', '2', '3']]);
  });
});

describe('Utak items import', () => {
  const { rows, skipped } = fromUtakCsv(csv);
  const byName = (n: string) => rows.find((r) => r.item.name === n)!;

  it('turns every item + option into one item, skipping only the zero-price row', () => {
    expect(rows).toHaveLength(500);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].reason).toMatch(/Ginisang Upo: price is 0/);
    expect(new Set(rows.map((r) => r.item.name.toLowerCase())).size).toBe(rows.length);
  });
  it('maps price and cost to centavos and cleans category names', () => {
    const m = byName('Menudo (Combo)').item;
    expect(m).toMatchObject({ category: 'Pork', price: 8500, cost: 3620, unit: 'plate', warm: true, trackStock: true });
    expect(byName('Alibaba').item.category).toBe('Chips');
    expect(byName('Beef Salpicao (Combo)').item.cost).toBe(0); // blank cost
  });
  it('normalizes the many spellings of Ala Carte', () => {
    for (const n of ['Beef Tapa (Ala Carte)', 'Asadong Pata (Ala Carte)', 'Kinamatisan Baboy (Ala Carte)', 'Hamonadong Pata (Ala Carte)']) expect(byName(n)).toBeDefined();
  });
  it('does not repeat an option that equals the item name', () => {
    expect(byName('Kopiko')).toBeDefined();
    expect(byName('Steamed Rice (Half rice)').item.trackStock).toBe(false);
  });
  it('uses positive Morning Inventory as the starting count and treats negatives as 0', () => {
    expect(byName('Choco Mani').startCount).toBe(9);
    expect(byName('Pork Sisig (Combo)').startCount).toBe(0); // -5342 in Utak
  });
});

describe('first run', () => {
  beforeEach(async () => { await resetAll(); });
  it('loads the Kusinaku catalog by default', async () => {
    await seedIfEmpty();
    expect(await db.items.count()).toBe(500);
    const it = (await db.items.filter((i) => i.name === 'Happy Peanuts (Blue)').first())!;
    expect(await onHand(it.id!)).toBe(6);
    await seedIfEmpty(); // second run does nothing
    expect(await db.items.count()).toBe(500);
  });
});
