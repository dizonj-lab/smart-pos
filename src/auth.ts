/**
 * Sign-in with a PIN, and what each role may do.
 *  - supervisor: everything, including voids, prices, users and settings.
 *  - cashier: register, menu, sales (voids need a supervisor PIN), shift and the end-of-night count.
 *  - kitchen: menu, and stock in (refills), waste and counts.
 *  - auditor (iQOR): read-only sales, report and inventory.
 */
import type { Tab } from './App';
import { db, setActor, type BuiltinRole, type Role, type Settings, type User } from './db';
import { sha256Hex } from './sha256';

/** Built-in groups. Supervisors can add more in Settings › Staff and access; see allRoles(). */
export const ROLES: BuiltinRole[] = ['supervisor', 'cashier', 'kitchen', 'auditor'];
export const DEFAULT_ROLE_NAMES: Record<BuiltinRole, string> = { supervisor: 'Supervisor', cashier: 'Cashier', kitchen: 'Kitchen', auditor: 'iQOR auditor' };
const isBuiltin = (r: Role): r is BuiltinRole => (ROLES as string[]).includes(r);

/** The pages each role opens unless a supervisor changes it in Settings. */
export const DEFAULT_TABS: Record<BuiltinRole, Tab[]> = {
  supervisor: ['register', 'kitchen', 'menu', 'inventory', 'sales', 'monitor', 'ask', 'report', 'shift', 'attendance', 'roster', 'settings'],
  cashier: ['register', 'menu', 'sales', 'shift', 'attendance'],
  kitchen: ['kitchen', 'menu', 'inventory', 'attendance'],
  auditor: ['sales', 'monitor', 'report', 'inventory'],
};

export type Perm = 'void' | 'editItems' | 'stock' | 'menu' | 'settings' | 'sell' | 'team';
export const DEFAULT_PERMS: Record<BuiltinRole, Perm[]> = {
  supervisor: ['void', 'editItems', 'stock', 'menu', 'settings', 'sell', 'team'],
  cashier: ['menu', 'sell'],
  kitchen: ['stock', 'menu'],
  auditor: [],
};

/**
 * What a supervisor set in Settings. It lives in the synced settings record, so every tablet follows it.
 * App calls setAccess whenever settings change. The supervisor role always keeps everything,
 * so nobody can lock the outlet out of Settings.
 */
let access: Settings['access'] = undefined;
let names: Settings['roleNames'] = undefined;
let groups: NonNullable<Settings['groups']> = [];
export function setAccess(s: Partial<Pick<Settings, 'access' | 'roleNames' | 'groups'>>) { access = s.access; names = s.roleNames; groups = s.groups ?? []; }

/** Every group: the built-in ones first, then the ones a supervisor added. */
export const allRoles = (): Role[] => [...ROLES, ...groups.map((g) => g.id)];
/** A new group starts with Attendance only; the supervisor ticks what else it may open. */
export const NEW_GROUP_TABS: Tab[] = ['attendance'];

export const roleName = (r: Role) => names?.[r]?.trim() || (isBuiltin(r) ? DEFAULT_ROLE_NAMES[r] : groups.find((g) => g.id === r)?.name ?? 'Removed group');
/** Live view of the role names, so `ROLE_NAMES[role]` keeps working after a rename. */
export const ROLE_NAMES = new Proxy({} as Record<Role, string>, {
  get: (_t, r) => roleName(r as Role),
  ownKeys: () => allRoles(),
  getOwnPropertyDescriptor: (_t, r) => ({ value: roleName(r as Role), enumerable: true, configurable: true }),
});

// A group that was deleted (or never synced here) gets Attendance only, so nobody gains access by accident.
export const tabsFor = (r: Role): Tab[] => (r === 'supervisor' ? DEFAULT_TABS.supervisor : access?.[r]?.tabs ?? (isBuiltin(r) ? DEFAULT_TABS[r] : NEW_GROUP_TABS));
export const permsFor = (r: Role): Perm[] => (r === 'supervisor' ? DEFAULT_PERMS.supervisor : access?.[r]?.perms ?? (isBuiltin(r) ? DEFAULT_PERMS[r] : []));
export const can = (u: User | null | undefined, p: Perm) => !!u && permsFor(u.role).includes(p);

// Plain JS, not crypto.subtle: that only exists on HTTPS, and tablets also use plain http on port 8092.
export async function hashPin(uid: string, pin: string): Promise<string> {
  return sha256Hex(`${uid}:${pin}`);
}

// randomUUID is also HTTPS-only.
const newUid = () => globalThis.crypto?.randomUUID?.() ?? 'u-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);

/** After 5 wrong PINs for a name, that name waits 60 seconds. Kept in memory on this tablet. */
const misses = new Map<string, { n: number; until: number }>();
export function lockedFor(uid: string): number {
  const m = misses.get(uid);
  return m && m.until > Date.now() ? Math.ceil((m.until - Date.now()) / 1000) : 0;
}

export const PIN_LENGTH = 6;
/** New and changed PINs are exactly 6 digits. Older 4 or 5 digit PINs still sign in once, then must be changed. */
export const validPin = (pin: string) => /^\d{6}$/.test(pin);

export async function createUser(name: string, role: Role, pin: string): Promise<User> {
  if (!name.trim()) throw new Error('Enter a name');
  if (!validPin(pin)) throw new Error('The PIN must be 6 digits');
  if (await db.users.filter((u) => u.active && u.name.toLowerCase() === name.trim().toLowerCase()).count()) throw new Error(`${name.trim()} already exists`);
  const uid = newUid();
  const user: User = { uid, name: name.trim(), role, pinHash: await hashPin(uid, pin), active: true };
  user.id = await db.users.add(user);
  return user;
}

export async function setPin(user: User, pin: string) {
  if (!validPin(pin)) throw new Error('The PIN must be 6 digits');
  await db.users.update(user.id!, { pinHash: await hashPin(user.uid!, pin) });
}

export async function checkPin(user: User, pin: string) {
  if (!user.active || lockedFor(user.uid!)) return false;
  const ok = (await hashPin(user.uid!, pin)) === user.pinHash;
  const m = misses.get(user.uid!) ?? { n: 0, until: 0 };
  if (ok) misses.delete(user.uid!);
  else { m.n++; if (m.n >= 5) { m.until = Date.now() + 60_000; m.n = 0; } misses.set(user.uid!, m); }
  return ok;
}

/** Finds an active person who may void and whose PIN this is, for approving a void. */
export async function supervisorByPin(pin: string): Promise<User | null> {
  for (const u of await db.users.filter((x) => x.active && can(x, 'void')).toArray()) if (await checkPin(u, pin)) return u;
  return null;
}

export function signIn(u: User | null) { setActor(u); }
