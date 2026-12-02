import { describe, expect, it } from 'vitest';
import { groupOptions, splitOption, withOption } from './options';
import type { Item } from './db';

const it_ = (id: number, name: string, category = 'Pork'): Item => ({ id, name, category, price: 100, cost: 0, unit: 'pc', warm: true, trackStock: true, active: true });

describe('Ala Carte and Combo options', () => {
  it('splits and sets the option in a name', () => {
    expect(splitOption('Pork Adobo · Combo')).toEqual({ base: 'Pork Adobo', option: 'Combo' });
    expect(splitOption('Pork Adobo · Ala Carte')).toEqual({ base: 'Pork Adobo', option: 'Ala Carte' });
    expect(splitOption('Cobra · Regular')).toEqual({ base: 'Cobra · Regular', option: null });
    expect(withOption('Pork Adobo · Combo', 'Ala Carte')).toBe('Pork Adobo · Ala Carte');
    expect(withOption('Pork Adobo · Combo', null)).toBe('Pork Adobo');
    expect(withOption('Lumpia', 'Combo')).toBe('Lumpia · Combo');
  });
  it('groups the two ways a dish is sold into one card, Ala Carte first', () => {
    const g = groupOptions([it_(1, 'Pork Adobo · Combo'), it_(2, 'Coke', 'Beverage'), it_(3, 'Pork Adobo · Ala Carte'), it_(4, 'Menudo · Combo')]);
    expect(g.map((x) => x.base)).toEqual(['Pork Adobo', 'Coke', 'Menudo']);
    expect(g[0].items.map((i) => i.id)).toEqual([3, 1]);
    expect(g[2].items).toHaveLength(1);
  });
});
