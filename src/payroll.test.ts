import { beforeEach, describe, expect, it } from 'vitest';
import { createUser } from './auth';
import { setRosterDay } from './attendance';
import { db, resetAll, seedIfEmpty } from './db';
import { dailyRate, multiplier, payslip } from './payroll';
import { timePlus } from './timecalc';

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });
const at = (day: string, hh: number, mm = 0, next = 0) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d + next, hh, mm).getTime(); };

describe('pay rates (Labor Code)', () => {
  it('multipliers', () => {
    expect(multiplier('regular', false, false, false)).toBe(1);
    expect(multiplier('regular', false, true, false)).toBe(1.25);
    expect(multiplier('regular', false, false, true)).toBeCloseTo(1.1);
    expect(multiplier('regular', false, true, true)).toBeCloseTo(1.375);
    expect(multiplier('regular', true, false, false)).toBe(1.3);
    expect(multiplier('regular', true, true, false)).toBeCloseTo(1.69);
    expect(multiplier('special-holiday', false, false, false)).toBe(1.3);
    expect(multiplier('special-holiday', false, true, false)).toBeCloseTo(1.69);
    expect(multiplier('special-holiday', true, false, false)).toBe(1.5);
    expect(multiplier('special-holiday', true, true, false)).toBeCloseTo(1.95);
    expect(multiplier('regular-holiday', false, false, false)).toBe(2);
    expect(multiplier('regular-holiday', false, true, false)).toBeCloseTo(2.6);
    expect(multiplier('regular-holiday', true, false, false)).toBe(2.6);
    expect(multiplier('regular-holiday', true, true, false)).toBeCloseTo(3.38);
    expect(multiplier('regular-holiday', false, false, true)).toBeCloseTo(2.2);
  });
  it('a monthly rate becomes a daily rate over 313 days', () => {
    expect(dailyRate({ type: 'monthly', rate: 1_565_000 })).toBe(60_000); // ₱15,650 a month → ₱600 a day
    expect(dailyRate({ type: 'daily', rate: 64_500 })).toBe(64_500);
  });
  it('shows the next day as +1', () => {
    expect(timePlus(at('2026-12-07', 4, 0, 1), at('2026-12-07', 19))).toMatch(/4:00.*AM \+1$/);
    expect(timePlus(at('2026-12-07', 23), at('2026-12-07', 19))).not.toMatch(/\+/);
  });
});

describe('payslip', () => {
  it('prices an ordinary night shift with OT, a Christmas shift, and an unworked Rizal Day', async () => {
    const u = await createUser('Ana', 'cashier', '258014');
    await db.users.update(u.id!, { pay: { type: 'daily', rate: 64_000 } }); // ₱640 a day, ₱80 an hour
    const ana = (await db.users.get(u.id!))!;
    // Dec 22: 7 PM to 6 AM worked in full (paid 10 h: 8 regular + 2 OT).
    await setRosterDay('2026-12-22', u.uid!, 'work', [{ start: '19:00', end: '06:00' }]);
    await db.attendance.add({ userUid: u.uid!, name: 'Ana', day: '2026-12-22', in: at('2026-12-22', 19), out: at('2026-12-22', 6, 0, 1) });
    // Dec 25 (regular holiday): 8 AM to 5 PM (paid 8 h).
    await setRosterDay('2026-12-25', u.uid!, 'work', [{ start: '08:00', end: '17:00' }]);
    await db.attendance.add({ userUid: u.uid!, name: 'Ana', day: '2026-12-25', in: at('2026-12-25', 8), out: at('2026-12-25', 17) });
    const p = await payslip(ana, { from: '2026-12-16', to: '2026-12-31' }, at('2027-01-02', 12));
    const line = (kind: string, cat: string) => p.lines.find((l) => l.kind === kind && l.category === cat);
    expect(p.hourly).toBe(8_000);
    // Dec 22: 164 regular min, 316 night, 120 night OT (as in the hours split).
    expect(line('regular', 'regular')).toMatchObject({ minutes: 164, pct: 1, amount: Math.round(164 / 60 * 8000) });
    expect(line('regular', 'night')!.minutes).toBe(316);
    expect(line('regular', 'nightOt')).toMatchObject({ minutes: 120, amount: Math.round(2 * 8000 * 1.375) });
    // Christmas: 8 h at 200%.
    expect(line('regular-holiday', 'regular')).toMatchObject({ minutes: 480, pct: 2, amount: 128_000 });
    // Dec 24 and 31 are special days not worked: unpaid. Rizal Day (Dec 30) not worked: 8 h at 100%.
    expect(line('regular-holiday', 'holidayNotWorked')).toMatchObject({ minutes: 480, amount: 64_000 });
    expect(p.gross).toBe(p.lines.reduce((a, l) => a + l.amount, 0));
    expect(p.daysWorked).toBe(2);
  });
  it('a rostered shift on the rest day earns rest-day rates', async () => {
    const u = await createUser('Ben', 'cashier', '258015');
    await db.users.update(u.id!, { pay: { type: 'daily', rate: 64_000, restDay: 0 } }); // Sunday off
    await setRosterDay('2026-12-06', u.uid!, 'work', [{ start: '08:00', end: '17:00' }]); // a Sunday
    await db.attendance.add({ userUid: u.uid!, name: 'Ben', day: '2026-12-06', in: at('2026-12-06', 8), out: at('2026-12-06', 17) });
    const p = await payslip((await db.users.get(u.id!))!, { from: '2026-12-01', to: '2026-12-15' }, at('2026-12-16', 12));
    expect(p.lines).toEqual([expect.objectContaining({ kind: 'regular', rest: true, category: 'regular', minutes: 480, pct: 1.3, amount: 83_200 })]);
  });
});
