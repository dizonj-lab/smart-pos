/**
 * Staff, roles and PIN sign-in. Each person has a 4–6 digit PIN, stored only as a salted hash.
 * Users sync across the outlet's tablets, so a PIN set on one tablet works on all of them.
 */
import { db, type User, type Who } from './db';
import { getActor, setActor, type Actor, type Role } from './session';
import { sha256Hex } from './sha256';

export type Perm =
  | 'register' | 'menu' | 'inventory' | 'sales' | 'report' | 'shift' | 'settings'
  | 'void' // void or refund a sale without a supervisor PIN
  | 'staff'; // add people, change roles, reset PINs

export const ROLES: { id: Role; label: string; does: string }[] = [
  { id: 'owner', label: 'Owner', does: 'Everything, including staff and settings' },
  { id: 'supervisor', label: 'Supervisor', does: 'Register, menu, inventory, sales, report and shifts; approves voids' },
  { id: 'cashier', label: 'Cashier', does: 'Register, sales tonight and own shift; voids need a supervisor PIN' },
  { id: 'kitchen', label: 'Kitchen', does: 'Daily menu and inventory (counts, stock in, waste)' },
  { id: 'auditor', label: 'iQOR auditor', does: 'Sales and the daily report, read only' },
];

const PERMS: Record<Role, Perm[]> = {
  owner: ['register', 'menu', 'inventory', 'sales', 'report', 'shift', 'settings', 'void', 'staff'],
  supervisor: ['register', 'menu', 'inventory', 'sales', 'report', 'shift', 'void'],
  cashier: ['register', 'sales', 'shift'],
  kitchen: ['menu', 'inventory'],
  auditor: ['sales', 'report'],
};

export const can = (role: Role | undefined, p: Perm) => !!role && PERMS[role].includes(p);
export const roleLabel = (r: Role) => ROLES.find((x) => x.id === r)?.label ?? r;

const rid = () => (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36));
const hashPin = (salt: string, pin: string) => sha256Hex(`${salt}:${pin}`);

export function checkPinFormat(pin: string) {
  if (!/^\d{4,6}$/.test(pin)) throw new Error('PIN must be 4 to 6 digits');
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) throw new Error('Pick a PIN that is not all one digit or a straight run like 1234');
}

export async function addUser(name: string, role: Role, pin: string) {
  const n = name.trim();
  if (!n) throw new Error('Enter a name');
  checkPinFormat(pin);
  const all = await db.users.toArray();
  if (all.some((u) => u.active && u.name.toLowerCase() === n.toLowerCase())) throw new Error(`${n} already exists`);
  const salt = rid();
  return db.users.add({ name: n, role, salt, pinHash: hashPin(salt, pin), active: true, createdAt: Date.now() });
}

export async function updateUser(id: number, patch: { name?: string; role?: Role; active?: boolean; pin?: string }) {
  const u = await db.users.get(id);
  if (!u) throw new Error('Person not found');
  const next: Partial<User> = {};
  if (patch.name !== undefined) next.name = patch.name.trim() || u.name;
  if (patch.role !== undefined) next.role = patch.role;
  if (patch.active !== undefined) next.active = patch.active;
  if (patch.pin !== undefined) { checkPinFormat(patch.pin); next.salt = rid(); next.pinHash = hashPin(next.salt, patch.pin); }
  // Never leave the outlet without an active owner.
  const losesOwner = u.role === 'owner' && ((next.role && next.role !== 'owner') || next.active === false);
  if (losesOwner && (await db.users.filter((x) => x.active && x.role === 'owner').count()) <= 1) throw new Error('Keep at least one active owner');
  await db.users.update(id, next);
}

export const hasUsers = async () => (await db.users.filter((u) => u.active).count()) > 0;

// Wrong PINs: after 5 in a row on this tablet, wait 30 seconds.
let fails = 0, lockedUntil = 0;
export const pinLockedFor = () => Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
export const resetPinLock = () => { fails = 0; lockedUntil = 0; };

/** Checks a PIN without signing in (used for supervisor approval). */
export async function verifyPin(userId: number, pin: string): Promise<User> {
  const wait = pinLockedFor();
  if (wait) throw new Error(`Too many wrong PINs. Try again in ${wait} s.`);
  const u = await db.users.get(userId);
  if (!u || !u.active) throw new Error('Person not found');
  if (hashPin(u.salt, pin) !== u.pinHash) {
    fails++;
    if (fails >= 5) { fails = 0; lockedUntil = Date.now() + 30_000; throw new Error('Too many wrong PINs. Try again in 30 s.'); }
    throw new Error('Wrong PIN');
  }
  fails = 0;
  return u;
}

const SESSION_KEY = 'smartpos.session';
export const IDLE_LOCK_MS = 10 * 60_000; // lock after 10 minutes with no taps

const toActor = (u: User): Actor => ({ uid: u.uid!, name: u.name, role: u.role });
export const who = (u: User): Who => ({ uid: u.uid!, name: u.name });

export async function signIn(userId: number, pin: string) {
  const u = await verifyPin(userId, pin);
  const a = toActor(u);
  setActor(a);
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ uid: a.uid, at: Date.now() })); } catch { /* private mode */ }
  return a;
}

export function signOut() {
  setActor(null);
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* private mode */ }
}

/** Keeps the session through a page reload (not a closed tab), unless it went idle. */
export async function restoreSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const { uid, at } = JSON.parse(raw);
    if (Date.now() - at > IDLE_LOCK_MS) return null;
    const u = await db.users.where('uid').equals(uid).first();
    if (!u || !u.active) return null;
    setActor(toActor(u));
    return getActor();
  } catch { return null; }
}

export function touchSession() {
  const a = getActor();
  if (!a) return;
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ uid: a.uid, at: Date.now() })); } catch { /* private mode */ }
}

/** Role changes and deactivation made on another tablet take effect here too. */
export async function refreshActor() {
  const a = getActor();
  if (!a) return;
  const u = await db.users.where('uid').equals(a.uid).first();
  if (!u || !u.active) return signOut();
  if (u.role !== a.role || u.name !== a.name) setActor(toActor(u));
}
