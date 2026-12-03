import { describe, expect, it } from 'vitest';
import type { RosterDay, User } from './db';
import { moveTo, shiftStart, sortStaff } from './staffOrder';

const u = (name: string, extra: Partial<User> = {}): User => ({ uid: name, name, role: 'cashier', pinHash: '', active: true, ...extra } as User);
const day = (userUid: string, start: string): RosterDay => ({ uid: `roster:${userUid}:${start}`, day: '2026-12-01', userUid, kind: 'work', blocks: [{ start, end: '12:00' }] } as RosterDay);

describe('roster order', () => {
  const people = [u('Carla', { empId: 'E10' }), u('Ana', { empId: 'E2', role: 'supervisor' }), u('Ben'), u('Dina', { empId: 'E1', order: 1 })];
  it('sorts by name, by ID (natural, blanks last) and by group', () => {
    expect(sortStaff(people, 'name').map((x) => x.name)).toEqual(['Ana', 'Ben', 'Carla', 'Dina']);
    expect(sortStaff(people, 'id').map((x) => x.name)).toEqual(['Dina', 'Ana', 'Carla', 'Ben']);
    expect(sortStaff(people, 'group')[3].name).toBe('Ana');
  });
  it('keeps the dragged order, with new people after by name', () => {
    expect(sortStaff(people, 'custom').map((x) => x.name)).toEqual(['Dina', 'Ana', 'Ben', 'Carla']);
    expect(moveTo(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    expect(moveTo(['a', 'b', 'c', 'd'], 0, 3)).toEqual(['b', 'c', 'd', 'a']);
  });
  it('sorts by shift start from the business day start', () => {
    const plans = [day('Ana', '04:00'), day('Ben', '19:00'), day('Ben', '19:00'), day('Ben', '04:00'), day('Carla', '11:00')];
    expect(shiftStart(plans, 'Ben', 19)).toBe(0);
    expect(sortStaff(people, 'shift', plans, 19).map((x) => x.name)).toEqual(['Ben', 'Ana', 'Carla', 'Dina']);
  });
});
