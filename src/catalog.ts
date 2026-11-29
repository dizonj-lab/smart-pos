import type { Item } from './db';

/** Minimal CSV parser: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

export interface CatalogRow { item: Omit<Item, 'id'>; startCount: number }
export interface CatalogImport { rows: CatalogRow[]; skipped: { line: number; reason: string }[] }

const MEALS = new Set(['Beef', 'Pork', 'Chicken', 'Vegetables', 'Noodles', 'Fish', 'Seafood', 'Silog', 'Canon']);
// Made to order or not physical stock: always sellable.
const UNTRACKED = new Set(['Service Fees', 'Events', 'Coffee', 'Rice']);
const UNITS: Record<string, string> = { Rice: 'cup', Coffee: 'cup', Beverage: 'bottle', 'Service Fees': 'order', Events: 'order' };

const tidy = (v: string) => v.replace(/\s+/g, ' ').trim();
/** "03 Chicken" -> "Chicken", "CHIPS" -> "Chips". */
function category(raw: string) {
  const c = tidy(raw).replace(/^\d+\s+/, '');
  return c === c.toUpperCase() ? c.charAt(0) + c.slice(1).toLowerCase() : c;
}
/** Utak spells the same option several ways ("Alacarte", "Alarte", "Ala carte "). */
function option(raw: string) {
  const o = tidy(raw);
  return /^(ala ?ca?rt?e?|alarte)$/i.test(o) ? 'Ala Carte' : o;
}
const centavos = (v: string) => (v.trim() === '' ? 0 : Math.round(Number(v) * 100));

/**
 * Converts a Utak "Items" CSV export into catalog items.
 * Each item + option pair becomes one item, e.g. "Pork Adobo (Combo)".
 * Utak's "Morning Inventory" counts down with every sale even when nobody counted, so most
 * values are negative. Only positive values are used as starting counts; the rest start at 0.
 */
export function fromUtakCsv(text: string): CatalogImport {
  const [head, ...body] = parseCsv(text);
  const col = (name: string) => {
    const i = head.findIndex((h) => tidy(h).toLowerCase() === name.toLowerCase());
    if (i < 0) throw new Error(`Column "${name}" not found in the CSV`);
    return i;
  };
  const C = { cat: col('Category'), item: col('Item'), opt: col('Option'), price: col('Price'), cost: col('Cost'), inv: col('Morning Inventory') };
  const rows: CatalogRow[] = [], skipped: CatalogImport['skipped'] = [];
  const seen = new Set<string>();
  body.forEach((r, n) => {
    const line = n + 2;
    const base = tidy(r[C.item] ?? ''), opt = option(r[C.opt] ?? ''), cat = category(r[C.cat] ?? '');
    const price = centavos(r[C.price] ?? ''), cost = centavos(r[C.cost] ?? '');
    if (!base) return skipped.push({ line, reason: 'no item name' });
    if (!(price > 0)) return skipped.push({ line, reason: `${base}: price is 0 or missing` });
    if (isNaN(cost)) return skipped.push({ line, reason: `${base}: cost is not a number` });
    const name = opt && opt.toLowerCase() !== base.toLowerCase() ? `${base} (${opt})` : base;
    if (seen.has(name.toLowerCase())) return skipped.push({ line, reason: `${name}: duplicate` });
    seen.add(name.toLowerCase());
    const inv = Number(r[C.inv]);
    rows.push({
      item: {
        name, category: cat || 'Other', price, cost,
        unit: UNITS[cat] ?? (MEALS.has(cat) ? 'plate' : 'pc'),
        warm: MEALS.has(cat), trackStock: !UNTRACKED.has(cat), active: true,
      },
      startCount: Number.isInteger(inv) && inv > 0 ? inv : 0,
    });
  });
  return { rows, skipped };
}
