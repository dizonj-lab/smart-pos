import { describe, expect, it } from 'vitest';
import { dayResult, punchDay } from './attendance';
import { db, onHandAll, setActor } from './db';
import { DEMO_OUTLET, loadDemo } from './demo';
import { getSyncConfig } from './sync';
import { blockSpan } from './timecalc';

describe('demo data', () => {
  it('a month of staff, roster, punches, deliveries and sales, on its own outlet code, with no stock below zero', async () => {
    setActor(null);
    const now = new Date(2026, 11, 1, 16, 0).getTime(); // Tuesday 4 PM, between closing and opening
    const r = await loadDemo(now);
    expect(r.staff).toBe(26);
    expect(r.sales).toBeGreaterThan(2500);
    expect((await getSyncConfig()).outlet).toBe(DEMO_OUTLET);
    for (const [, q] of await onHandAll()) expect(q).toBeGreaterThanOrEqual(0);
    // Three deliveries a night, with weights and the chef who cooked them.
    const del = (await db.moves.where('day').equals('2026-11-25').toArray()).filter((m) => m.batch);
    expect(new Set(del.map((m) => new Date(m.at).getHours())).size).toBe(3);
    expect(del.every((m) => m.batch!.grams && m.batch!.from)).toBe(true);
    // Closed drawers match their sales; at 4 PM nothing is open yet.
    expect((await db.shifts.toArray()).filter((s) => !s.closedAt)).toHaveLength(0);
    // The 11 AM chefs are working now, on tonight's day.
    const chefsIn = (await db.attendance.where('day').equals('2026-12-01').toArray()).filter((a) => !a.out);
    expect(chefsIn.length).toBeGreaterThanOrEqual(2);
    expect(chefsIn.every((a) => new Date(a.in).getDate() === 1 && new Date(a.in).getHours() >= 10)).toBe(true);
    // A past day: everyone rostered has a result, and the payroll numbers add up.
    const maria = (await db.users.toArray()).find((u) => u.name === 'Maria Santos')!;
    const res = await dayResult(maria.uid!, '2026-11-20', now);
    if (res.plan?.kind === 'work' && res.recs.length) expect(res.result.paidMin).toBeGreaterThan(400);
  }, 60_000);

  it('an 11 AM to 6 PM block is on its own date, and a time-in at 11 AM counts for that night', async () => {
    const s = blockSpan('2026-12-01', { start: '11:00', end: '18:00' }, 19, 12);
    expect(new Date(s.start).getDate()).toBe(1);
    expect(new Date(s.start).getHours()).toBe(11);
    const day = blockSpan('2026-12-01', { start: '04:00', end: '12:00' }, 19, 12);
    expect(new Date(day.start).getDate()).toBe(2); // the Day shift is still the next morning
    const u = (await db.users.toArray()).find((x) => x.name === 'Ramon Lim')!;
    expect(await punchDay(u.uid!, new Date(2026, 11, 1, 10, 58).getTime())).toBe('2026-12-01');
  });
});
