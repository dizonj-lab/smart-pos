import { describe, expect, it } from 'vitest';
import { kindLookup } from './holidays';
import { DEFAULT_RULES } from './db';
import { blockSpan, planSplit } from './timecalc';

const span = (day: string, start: string, end: string) => blockSpan(day, { start, end }, 19, 12);

describe('hours by kind', () => {
  it('a 7 PM to 6 AM shift: 8 paid hours then OT, night from 10 PM, 1 h unpaid break', () => {
    const s = planSplit([span('2026-12-07', '19:00', '06:00')], DEFAULT_RULES);
    expect(s.breakMin).toBe(60);
    expect(s.paidMin).toBe(600);
    expect(s.total).toEqual({ regular: 164, ot: 0, night: 316, nightOt: 120 });
    expect(Object.keys(s.byKind)).toEqual(['regular']);
  });

  it('a 4 AM to 12 PM day shift: 2 night hours, the rest regular', () => {
    const s = planSplit([span('2026-12-07', '04:00', '12:00')], DEFAULT_RULES);
    expect(s).toMatchObject({ breakMin: 60, paidMin: 420 });
    expect(s.total).toEqual({ regular: 315, ot: 0, night: 105, nightOt: 0 });
  });

  it('a split shift counts both blocks toward the 8 hours', () => {
    const s = planSplit([span('2026-12-07', '11:00', '17:00'), span('2026-12-07', '19:00', '23:00')], DEFAULT_RULES);
    expect(s).toMatchObject({ breakMin: 60, paidMin: 540 });
    expect(Math.abs(s.total.ot + s.total.nightOt - 60)).toBeLessThanOrEqual(1); // minutes are rounded per part
  });

  it('hours are tagged by the calendar date they fall on: Christmas Eve night into Christmas Day', () => {
    const s = planSplit([span('2026-12-24', '19:00', '04:00')], DEFAULT_RULES, kindLookup());
    const sum = (b?: { regular: number; ot: number; night: number; nightOt: number }) => (b ? b.regular + b.ot + b.night + b.nightOt : 0);
    expect(sum(s.byKind['special-holiday'])).toBe(267); // 7 PM to midnight, Dec 24
    expect(sum(s.byKind['regular-holiday'])).toBe(213); // midnight to 4 AM, Dec 25
    expect(s.byKind.regular).toBeUndefined();
  });
});
