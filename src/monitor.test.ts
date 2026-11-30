import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, addToMenu, closeShift, currentShift, db, openShift, recordSale, resetAll, seedIfEmpty, today } from './db';
import { buildMonitor, inWindow, kpis, preset, previous, weekOf } from './monitor';
import { computeTotals, type Line } from './money';
import { DEFAULT_SHIFTS } from './shifts';

const item = async (name: string) => (await db.items.filter((i) => i.name === name).first())!;
async function sellAt(name: string, qty: number, day: string, hour: number, half = false) {
  const it = await item(name);
  const price = half ? Math.round(it.price / 2) : it.price;
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price, qty, ...(half ? { half: true } : {}) }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  const s = await recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
  const at = new Date(day + 'T00:00:00'); if (hour < 12) at.setDate(at.getDate() + 1); at.setHours(hour, 15);
  await db.sales.update(s.id!, { day, at: at.getTime() });
  return totals.due;
}

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); await db.sales.clear(); await openShift(0); });

describe('sales monitor', () => {
  it('ranges and the period before', () => {
    expect(preset('7d', '2026-11-30')).toEqual({ from: '2026-11-24', to: '2026-11-30' });
    expect(previous({ from: '2026-11-24', to: '2026-11-30' })).toEqual({ from: '2026-11-17', to: '2026-11-23' });
    expect(weekOf('2026-11-29')).toBe('2026-11-23'); // Sunday -> Monday before
    expect(preset('6m', '2026-11-30').from).toBe('2026-06-01');
  });

  it('time window runs through midnight from opening', () => {
    const r = { from: 'x', to: 'x', fromHour: 22, toHour: 2 };
    expect(inWindow(23, r, 19)).toBe(true);
    expect(inWindow(1, r, 19)).toBe(true);
    expect(inWindow(20, r, 19)).toBe(false);
    expect(inWindow(3, r, 19)).toBe(false);
  });

  it('totals, busiest hour, bars by hour in opening order, and tonight\'s dishes', async () => {
    const night = await today();
    const adobo = await item('Pork Adobo');
    await addToMenu(night, [adobo.id!]);
    const a = await sellAt('Pork Adobo', 2, night, 21);
    const b = await sellAt('Pork Adobo', 1, night, 1, true);
    const c = await sellAt('Pork Adobo', 1, addDays(night, -1), 21);
    // Pretend the night is over, so the result does not depend on what time the tests run.
    const m = await buildMonitor(preset('tonight', night), 'hour', night, new Date(addDays(night, 1) + 'T12:00:00').getTime());
    expect(m.kpi).toEqual({ gross: a + b, orders: 2, avg: Math.round((a + b) / 2), busiestHour: 21 });
    expect(m.prev.gross).toBe(c);
    expect(m.bars[0].label).toBe('7 PM');
    expect(m.bars.find((x) => x.key === '21')).toMatchObject({ value: a, prev: c });
    expect(m.bars.findIndex((x) => x.key === '1')).toBeGreaterThan(m.bars.findIndex((x) => x.key === '23'));
    const row = m.menu.find((r) => r.itemId === adobo.id)!;
    expect(row.sold).toBe(2.5);
    expect(row.sales).toBe(a + b);
  });

  it('filters by time and groups by day', async () => {
    const night = await today();
    await sellAt('Pork Adobo', 1, night, 20);
    const late = await sellAt('Pork Adobo', 2, night, 2);
    const y = await sellAt('Pork Adobo', 1, addDays(night, -1), 2);
    const m = await buildMonitor({ ...preset('7d', night), fromHour: 0, toHour: 5 }, 'day', night);
    expect(m.kpi.gross).toBe(late + y);
    expect(m.bars).toHaveLength(7);
    expect(m.bars[6].value).toBe(late);
    expect(m.bars[5].value).toBe(y);
    expect(kpis([]).busiestHour).toBeNull();
  });

  it('filters by shift', async () => {
    const night = await today();
    const pm = await sellAt('Pork Adobo', 1, night, 21); // drawer opened with no shift picked
    const open = await currentShift();
    await db.shifts.update(open!.id!, { shiftTemplate: 'pm', shiftName: 'PM shift' });
    await closeShift(0);
    await openShift(0, DEFAULT_SHIFTS[1]);
    const day = await sellAt('Pork Adobo', 2, night, 5);
    const all = await buildMonitor(preset('tonight', night), 'hour', night);
    expect(all.kpi.gross).toBe(pm + day);
    expect((await buildMonitor({ ...preset('tonight', night), shift: 'day' }, 'hour', night)).kpi.gross).toBe(day);
    expect((await buildMonitor({ ...preset('tonight', night), shift: 'pm' }, 'hour', night)).kpi.gross).toBe(pm);
  });
});
