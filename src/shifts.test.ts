import { describe, expect, it } from 'vitest';
import { businessHours, DEFAULT_SHIFTS, describeShift, suggestShift, validateShifts } from './shifts';
import { businessDayOf } from './money';

const at = (h: number, m = 0) => new Date(2026, 10, 30, h, m);

describe('shift templates', () => {
  it('describes the default PM and Day shifts', () => {
    expect(describeShift(DEFAULT_SHIFTS[0])).toBe('7:00 PM to 6:00 AM (next day)');
    expect(describeShift(DEFAULT_SHIFTS[1])).toBe('4:00 AM to 12:00 PM');
  });
  it('suggests the shift that is running, the newer one when they overlap', () => {
    expect(suggestShift(DEFAULT_SHIFTS, at(22))!.id).toBe('pm');
    expect(suggestShift(DEFAULT_SHIFTS, at(2))!.id).toBe('pm');
    expect(suggestShift(DEFAULT_SHIFTS, at(5))!.id).toBe('day'); // overlap 4 to 6 AM
    expect(suggestShift(DEFAULT_SHIFTS, at(10))!.id).toBe('day');
    expect(suggestShift(DEFAULT_SHIFTS, at(15))!.id).toBe('pm'); // none running: the next to start
  });
  it('the business day runs from the PM shift start to the end of the Day shift', () => {
    expect(businessHours(DEFAULT_SHIFTS, 'pm')).toEqual({ startHour: 19, closeHour: 12 });
    const { startHour, closeHour } = businessHours(DEFAULT_SHIFTS, 'pm');
    // 11 AM on the 30th still belongs to the night of the 29th; 8 PM on the 30th starts the 30th.
    expect(businessDayOf(at(11), startHour, closeHour)).toBe('2026-11-29');
    expect(businessDayOf(at(20), startHour, closeHour)).toBe('2026-11-30');
  });
  it('a single day-time shift makes a normal calendar day', () => {
    const h = businessHours([{ id: 'a', name: 'Day', start: '08:00', end: '17:30' }]);
    expect(h).toEqual({ startHour: 8, closeHour: 0 });
    expect(businessDayOf(at(10), h.startHour, h.closeHour)).toBe('2026-11-30');
  });
  it('validates the list', () => {
    expect(validateShifts([])).toMatch(/at least one/);
    expect(validateShifts([{ id: 'a', name: 'X', start: '07:00', end: '07:00' }])).toMatch(/same time/);
    expect(validateShifts([...DEFAULT_SHIFTS, { id: 'c', name: 'pm shift', start: '01:00', end: '02:00' }])).toMatch(/same name/);
    expect(validateShifts(DEFAULT_SHIFTS)).toBeNull();
  });
});
