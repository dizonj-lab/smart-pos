import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from './db';
import { blockSpan, chargeLate, computeDay, daysIn, distanceM, nightMinutes, periodOf, previousPeriod, liveState, performanceOf } from './timecalc';

const R = DEFAULT_RULES;
const T = (s: string) => new Date(s).getTime();

describe('attendance rules', () => {
  it('10-minute grace, then charged in 15-minute steps', () => {
    expect(chargeLate(10, R)).toBe(0);
    expect(chargeLate(11, R)).toBe(15);
    expect(chargeLate(16, R)).toBe(30);
  });

  it('blocks are placed on the business day; the PM shift runs past midnight; 4 AM is next morning', () => {
    const pm = blockSpan('2026-12-01', { start: '19:00', end: '06:00' }, 19, 12);
    expect(new Date(pm.start).toString()).toContain('Dec 01 2026 19:00');
    expect(new Date(pm.end).toString()).toContain('Dec 02 2026 06:00');
    const day = blockSpan('2026-12-01', { start: '04:00', end: '12:00' }, 19, 12);
    expect(new Date(day.start).toString()).toContain('Dec 02 2026 04:00');
  });

  it('PM shift on time: 11 h scheduled, 1 h break (30 min per 4 h), 10 h paid = 8 regular + 2 OT, 8 h night less its share of the break', () => {
    const b = blockSpan('2026-12-01', { start: '19:00', end: '06:00' }, 19, 12);
    const d = computeDay([b], [{ in: T('2026-12-01T18:55'), out: T('2026-12-02T06:02') }], R);
    expect(d).toMatchObject({ paidMin: 600, regularMin: 480, otMin: 120, chargedLateMin: 0, undertimeMin: 0 });
    expect(nightMinutes(b)).toBe(480);
    expect(d.nightMin).toBe(Math.round(480 * 600 / 660));
  });

  it('late 11 min is charged 15; leaving 20 min early is 20 min undertime', () => {
    const b = blockSpan('2026-12-01', { start: '19:00', end: '03:00' }, 19, 12); // 8 h → 1 h break
    const d = computeDay([b], [{ in: T('2026-12-01T19:11'), out: T('2026-12-02T02:40') }], R);
    expect(d.blocks[0]).toMatchObject({ lateMin: 11, chargedLateMin: 15, undertimeMin: 20, breakMin: 60 });
    expect(d.paidMin).toBe(480 - 15 - 20 - 60);
  });

  it('split shift 3:00 to 7:30 AM and 11:00 AM to 5:30 PM: breaks per block, overtime over 8 h for the day', () => {
    const b1 = blockSpan('2026-12-01', { start: '03:00', end: '07:30' }, 19, 12); // 4.5 h → 30 min break
    const b2 = blockSpan('2026-12-01', { start: '11:00', end: '17:30' }, 19, 12); // 6.5 h → 30 min break
    const d = computeDay([b1, b2], [{ in: b1.start, out: b1.end }, { in: b2.start, out: b2.end }], R);
    expect(d.blocks.map((x) => x.paidMin)).toEqual([240, 360]);
    expect(d).toMatchObject({ paidMin: 600, otMin: 120 });
    expect(d.blocks[0].nightMin).toBeGreaterThan(0); // 3 to 6 AM is night time
    expect(d.blocks[1].nightMin).toBe(0);
  });

  it('no punch for a past block is absent; punching with no roster is flagged and not paid', () => {
    const b = blockSpan('2026-11-01', { start: '19:00', end: '06:00' }, 19, 12);
    expect(computeDay([b], [], R).absent).toBe(true);
    expect(computeDay([], [{ in: T('2026-11-01T19:00'), out: T('2026-11-02T06:00') }], R)).toMatchObject({ offRoster: true, paidMin: 0 });
  });

  it('pay periods are the 1st to 15th and the 16th to month end', () => {
    expect(periodOf('2026-12-09')).toMatchObject({ from: '2026-12-01', to: '2026-12-15' });
    expect(periodOf('2026-02-20')).toMatchObject({ from: '2026-02-16', to: '2026-02-28' });
    expect(previousPeriod(periodOf('2026-12-03'))).toMatchObject({ from: '2026-11-16', to: '2026-11-30' });
    expect(daysIn(periodOf('2026-12-03'))).toHaveLength(15);
  });

  it('distance for the location lock', () => {
    expect(Math.round(distanceM({ lat: 14.5995, lon: 120.9842 }, { lat: 14.6005, lon: 120.9842 }))).toBe(111);
  });
});

describe('business-day dates', () => {
  it('keeps afternoon blocks between closing and opening on the same date', () => {
    const d = new Date(blockSpan('2026-12-01', { start: '14:00', end: '22:00' }, 19, 12).start);
    expect([d.getDate(), d.getHours()]).toEqual([1, 14]);
    // A daytime block that runs into the gap (a chef cooking 11 AM to 5:30 PM for tonight) is on that date too.
    const m = new Date(blockSpan('2026-12-01', { start: '11:00', end: '17:30' }, 19, 12).start);
    expect([m.getDate(), m.getHours()]).toEqual([1, 11]);
    // The Day shift that ends at closing is still the next morning.
    const ds = new Date(blockSpan('2026-12-01', { start: '04:00', end: '12:00' }, 19, 12).start);
    expect([ds.getDate(), ds.getHours()]).toEqual([2, 4]);
  });
});

describe('live state and performance', () => {
  const R = { graceMin: 10, lateStepMin: 15, breakMinPer4h: 30 };
  const t = (h: number, m = 0) => new Date(2026, 10, 20, h, m).getTime();
  const block = { start: t(11), end: t(17, 30) };
  it('walks through a block', () => {
    expect(liveState('work', [block], [], R, t(10)).kind).toBe('upcoming');
    expect(liveState('work', [block], [], R, t(11, 5))).toMatchObject({ kind: 'due', minLate: 5 });
    expect(liveState('work', [block], [], R, t(11, 20))).toMatchObject({ kind: 'missing', minLate: 20 });
    expect(liveState('work', [block], [{ in: t(11, 12) }], R, t(12))).toMatchObject({ kind: 'in', lateMin: 12 });
    expect(liveState('work', [block], [{ in: t(11), out: t(17) }], R, t(18))).toMatchObject({ kind: 'done', undertimeMin: 30 });
    expect(liveState('work', [block], [], R, t(18)).kind).toBe('absent');
    expect(liveState('rest', [], [], R, t(12))).toEqual({ kind: 'off', why: 'rest' });
    expect(liveState(undefined, [], [{ in: t(12) }], R, t(13)).kind).toBe('unrostered-in');
  });
  it('knows the gap in a split shift', () => {
    const early = { start: t(3), end: t(7, 30) };
    expect(liveState('work', [early, block], [{ in: t(3), out: t(7, 30) }], R, t(9))).toMatchObject({ kind: 'between', next: t(11) });
  });
  it('scores attendance and punctuality, ignoring days still to come', () => {
    const day = (punches: { in: number; out?: number }[], now: number) => ({ result: computeDay([block], punches, R, now) });
    const p = performanceOf([
      day([{ in: t(11), out: t(17, 30) }], t(20)),
      day([{ in: t(11, 25), out: t(17, 30) }], t(20)),
      day([], t(20)),
      day([], t(9)), // tomorrow, say: not counted
    ], R);
    expect(p).toMatchObject({ rostered: 3, present: 2, absent: 1, blocks: 2, onTime: 1, late: 1, lateMin: 25, chargedLateMin: 30, attendancePct: 67, punctualPct: 50 });
  });
});
