import { roleName } from './auth';
import { db, type RosterDay, type User } from './db';
import { toMin } from './shifts';

/** How the roster lists people: the order a supervisor dragged them into, or sorted by a column. */
export type StaffSort = 'custom' | 'name' | 'id' | 'group' | 'shift';
export const SORT_LABEL: Record<StaffSort, string> = { custom: 'My order (drag to move)', name: 'Name', id: 'Employee ID', group: 'Group', shift: 'Shift start' };

const byName = (a: User, b: User) => a.name.localeCompare(b.name);
/** Natural order for IDs, so E2 comes before E10. People without an ID go last. */
const byId = (a: User, b: User) => (a.empId ? (b.empId ? a.empId.localeCompare(b.empId, undefined, { numeric: true }) : -1) : b.empId ? 1 : 0) || byName(a, b);

/**
 * The usual start of someone's shifts in the given roster days (the most common start time), in minutes after
 * the business day starts, so a 7 PM shift comes before a 4 AM one when the day starts at 7 PM.
 */
export function shiftStart(plans: RosterDay[], userUid: string, dayStartHour = 0): number | undefined {
  const count = new Map<string, number>();
  for (const p of plans) if (p.userUid === userUid && p.kind === 'work' && p.blocks[0]) count.set(p.blocks[0].start, (count.get(p.blocks[0].start) ?? 0) + 1);
  const best = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  return best === undefined ? undefined : (toMin(best) - dayStartHour * 60 + 1440) % 1440;
}

export function sortStaff(users: User[], sort: StaffSort, plans: RosterDay[] = [], dayStartHour = 0): User[] {
  const list = [...users];
  if (sort === 'name') return list.sort(byName);
  if (sort === 'id') return list.sort(byId);
  if (sort === 'group') return list.sort((a, b) => roleName(a.role).localeCompare(roleName(b.role)) || byName(a, b));
  if (sort === 'shift') {
    const at = new Map(list.map((u) => [u.uid, shiftStart(plans, u.uid!, dayStartHour)]));
    return list.sort((a, b) => (at.get(a.uid) ?? 9999) - (at.get(b.uid) ?? 9999) || byName(a, b));
  }
  // My order: people placed by a supervisor first, in that order; anyone new goes after them by name.
  return list.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || byName(a, b));
}

/** Moves one person to a new place in a list and saves everyone's place as 'My order'. */
export function moveTo<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, x);
  return next;
}

/** Saves the list as the roster's own order (only changed people are written, so sync stays small). */
export async function saveOrder(users: User[]) {
  await db.transaction('rw', db.users, async () => {
    for (const [i, u] of users.entries()) if (u.order !== i + 1) await db.users.update(u.id!, { order: i + 1 });
  });
}
