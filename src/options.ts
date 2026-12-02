import type { Item } from './db';

/**
 * Dishes sold two ways come from utak as two items, e.g. "Pork Adobo · Combo" and "Pork Adobo · Ala Carte".
 * These helpers treat them as one dish with options, for the register card and the inventory list.
 */
export const OPTION_NAMES = ['Ala Carte', 'Combo'] as const;
export type DishOption = (typeof OPTION_NAMES)[number];
const RE = / · (Combo|Ala Carte)$/i;

export function splitOption(name: string): { base: string; option: DishOption | null } {
  const m = name.match(RE);
  if (!m) return { base: name, option: null };
  return { base: name.slice(0, m.index), option: (m[1].toLowerCase() === 'combo' ? 'Combo' : 'Ala Carte') };
}

/** Gives an item name the chosen option (or none), replacing the one it had. */
export const withOption = (name: string, option: DishOption | null) => {
  const { base } = splitOption(name);
  return option ? `${base} · ${option}` : base;
};

export interface DishGroup { base: string; items: Item[] }

/** Groups items by dish, keeping list order; Ala Carte comes before Combo inside a group. */
export function groupOptions(items: Item[]): DishGroup[] {
  const out: DishGroup[] = [];
  const at = new Map<string, DishGroup>();
  for (const it of items) {
    const { base, option } = splitOption(it.name);
    const key = option ? `${it.category}|${base}`.toLowerCase() : `#${it.id ?? it.name}`;
    const g = at.get(key);
    if (g) g.items.push(it);
    else { const n = { base: option ? base : it.name, items: [it] }; at.set(key, n); out.push(n); }
  }
  for (const g of out) g.items.sort((a, b) => OPTION_NAMES.indexOf(splitOption(a.name).option ?? 'Ala Carte') - OPTION_NAMES.indexOf(splitOption(b.name).option ?? 'Ala Carte'));
  return out;
}
