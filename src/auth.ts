/**
 * Sign-in with a PIN, and what each role may do.
 *  - supervisor: everything, including voids, prices, users and settings.
 *  - cashier: register, menu, sales (voids need a supervisor PIN), shift and the end-of-night count.
 *  - kitchen: menu, and stock in (refills), waste and counts.
 *  - auditor (iQOR): read-only sales, report and inventory.
 */
import type { Tab } from './App';
import { db, setActor, type Role, type User } from './db';
import { sha256Hex } from './sha256';

export const ROLE_NAMES: Record<Role, string> = { supervisor: 'Supervisor', cashier: 'Cashier', kitchen: 'Kitchen', auditor: 'iQOR auditor' };

export const TABS_FOR: Record<Role, Tab[]> = {
  supervisor: ['register', 'menu', 'inventory', 'sales', 'report', 'shift', 'attendance', 'settings'],
  cashier: ['register', 'menu', 'sales', 'shift', 'attendance'],
  kitchen: ['menu', 'inventory', 'attendance'],
  auditor: ['sales', 'report', 'inventory'],
};

export type Perm = 'void' | 'editItems' | 'stock' | 'menu' | 'settings' | 'sell';
const PERMS: Record<Role, Perm[]> = {
  supervisor: ['void', 'editItems', 'stock', 'menu', 'settings', 'sell'],
  cashier: ['menu', 'sell'],
  kitchen: ['stock', 'menu'],
  auditor: [],
};
export const can = (u: User | null | undefined, p: Perm) => !!u && PERMS[u.role].includes(p);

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

export const validPin = (pin: string) => /^\d{4,6}$/.test(pin);

export async function createUser(name: string, role: Role, pin: string): Promise<User> {
  if (!name.trim()) throw new Error('Enter a name');
  if (!validPin(pin)) throw new Error('The PIN must be 4 to 6 digits');
  if (await db.users.filter((u) => u.active && u.name.toLowerCase() === name.trim().toLowerCase()).count()) throw new Error(`${name.trim()} already exists`);
  const uid = newUid();
  const user: User = { uid, name: name.trim(), role, pinHash: await hashPin(uid, pin), active: true };
  user.id = await db.users.add(user);
  return user;
}

export async function setPin(user: User, pin: string) {
  if (!validPin(pin)) throw new Error('The PIN must be 4 to 6 digits');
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

/** Finds the active supervisor whose PIN this is, for approving a void. */
export async function supervisorByPin(pin: string): Promise<User | null> {
  for (const u of await db.users.filter((x) => x.active && x.role === 'supervisor').toArray()) if (await checkPin(u, pin)) return u;
  return null;
}

export function signIn(u: User | null) { setActor(u); }
