import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseUtakItems } from './importUtak';

const csv = readFileSync(new URL('./data/utak-items.csv', import.meta.url), 'utf8');

describe('utak items import', () => {
  const r = parseUtakItems(csv);
  it('reads every priced row', () => {
    expect(r.items.length + r.skipped.length).toBe(501);
    expect(r.items.length).toBeGreaterThan(480);
  });
  it('joins item and option, strips the category number', () => {
    const a = r.items.find((i) => i.name === 'Pork Adobo · Combo')!;
    expect(a.category).toBe('Pork');
    expect(a.price).toBe(8500);
    expect(a.warm).toBe(true);
    expect(a.trackStock).toBe(true);
  });
  it('keeps decimals in cost and treats blank cost as zero', () => {
    expect(r.items.find((i) => i.name === 'Menudo · Combo')!.cost).toBe(3620);
    expect(r.items.find((i) => i.name === 'Breaded Pork · Combo')!.cost).toBe(0);
  });
  it('rice and utensils sell without stock counts', () => {
    expect(r.items.find((i) => i.name === 'Steamed Rice · Regular')!.trackStock).toBe(false);
    expect(r.items.find((i) => i.name === 'Spoon')!.trackStock).toBe(false);
    expect(r.items.find((i) => i.name === 'Piattos')!.trackStock).toBe(true);
  });
  it('skips zero-price rows and notes negative utak counts', () => {
    expect(r.skipped.some((s) => s.reason === 'Price is zero')).toBe(true);
    expect(r.negativeMorningCounts).toBeGreaterThan(400);
  });
  it('merges the Ala Carte spellings', () => {
    expect(r.items.find((i) => i.name === 'Beef Tapa · Ala Carte')).toBeTruthy();
    expect(r.items.find((i) => i.name === 'Kinamatisan Baboy · Ala Carte')).toBeTruthy();
    expect(r.items.some((i) => /alacart|alarte/i.test(i.name))).toBe(false);
  });
  it('keeps only the positive utak counts', () => {
    expect(r.positiveCounts['Choco Mani']).toBe(9);
    expect(r.positiveCounts['Pork Adobo · Combo']).toBeUndefined();
  });
  it('handles quoted commas', () => {
    const t = parseUtakItems('"","Category","Item","Option","Price","Cost"\n"1","Snacks","Ham, Cheese","","45","20"');
    expect(t.items[0].name).toBe('Ham, Cheese');
  });
});
