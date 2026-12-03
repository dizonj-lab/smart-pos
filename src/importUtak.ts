import type { Item } from './db';

/** Splits one CSV line, honouring double quotes ("" inside quotes is a literal quote). */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// Categories whose items are cooked and kept warm (refresh rules apply).
const WARM = /^(beef|pork|chicken|vegetables|noodles|rice|fish|seafood|silog|canon)$/i;
// Made to order, services or supplies: sold without stock counts.
const UNTRACKED = /^(service fees|rice|coffee|events|utensils)$/i;

export const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
export const cents = (s: string) => {
  const n = parseFloat(s);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

export interface UtakImport {
  items: Omit<Item, 'id'>[];
  skipped: { row: number; name: string; reason: string }[];
  negativeMorningCounts: number; // utak rows whose morning inventory was below zero
  positiveCounts: Record<string, number>; // item name -> utak morning count, only where above zero
  morning: Record<string, number>; // item name -> utak morning count as a starting count: negatives and blanks become 0
}

/**
 * Reads a utak.io Items export (Category, Item, Option, Price, Cost, ...).
 * Each item and option pair becomes one item, e.g. "Pork Adobo · Combo".
 * utak's Morning Inventory is only kept where it is above zero: most of it is negative, so those
 * items start at zero and are set with a real count.
 */
export function parseUtakItems(csv: string): UtakImport {
  const lines = csv.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  const head = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const col = (name: string) => head.indexOf(name);
  const iCat = col('category'), iItem = col('item'), iOpt = col('option'), iPrice = col('price'), iCost = col('cost'), iMorning = col('morning inventory'), iOff = col('unavailable online store');
  if (iCat < 0 || iItem < 0 || iPrice < 0) throw new Error('This does not look like a utak Items export (needs Category, Item and Price columns)');

  const items: Omit<Item, 'id'>[] = [];
  const skipped: UtakImport['skipped'] = [];
  let negativeMorningCounts = 0;
  const positiveCounts: Record<string, number> = {};
  const morningOut: Record<string, number> = {};
  const seen = new Set<string>();
  lines.slice(1).forEach((line, idx) => {
    const c = splitCsvLine(line);
    const category = tidy(c[iCat] ?? '').replace(/^\d+\s+/, '') || 'Other';
    const base = tidy(c[iItem] ?? '');
    // utak has several spellings of Ala Carte (Alacarte, Alacart, Alarte); treat them as one.
    const option = tidy(c[iOpt] ?? '').replace(/^(ala\s*car(te?)?|alarte)$/i, 'Ala Carte');
    const name = option && option.toLowerCase() !== base.toLowerCase() ? `${base} · ${option}` : base;
    const price = cents(c[iPrice] ?? '');
    const morning = iMorning >= 0 ? parseFloat(c[iMorning]) : NaN;
    if (morning < 0) negativeMorningCounts++;
    if (!base) return skipped.push({ row: idx + 2, name: '(blank)', reason: 'No item name' });
    if (price <= 0) return skipped.push({ row: idx + 2, name, reason: 'Price is zero' });
    const key = (category + '|' + name).toLowerCase();
    if (seen.has(key)) return skipped.push({ row: idx + 2, name, reason: 'Duplicate' });
    seen.add(key);
    if (morning > 0 && Number.isInteger(morning)) positiveCounts[name] = morning;
    morningOut[name] = morning > 0 ? Math.floor(morning) : 0;
    items.push({
      name, category, price, cost: cents(c[iCost] ?? ''),
      unit: /combo/i.test(option) ? 'combo' : option === 'Ala Carte' ? 'ala carte' : 'pc',
      warm: WARM.test(category), trackStock: !UNTRACKED.test(category),
      active: iOff < 0 || (c[iOff] ?? '').trim().toLowerCase() !== 'true',
    });
  });
  return { items, skipped, negativeMorningCounts, positiveCounts, morning: morningOut };
}
