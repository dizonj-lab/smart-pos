import Dexie, { type Table } from 'dexie';
import utakCsv from './data/utak-items.csv?raw';
import { parseUtakItems } from './importUtak';
import type { Tab } from './App';
import type { Perm } from './auth';
import { businessHours, DEFAULT_SHIFTS, type ShiftTemplate } from './shifts';
import { businessDayOf, portions, type DiscountKind, type Line, type Totals, type VatMode } from './money';
import { tillOf } from './terminal';

/** Fields every synced record carries. uid is the same on every tablet; updatedAt decides which edit wins. */
export interface Synced { uid?: string; updatedAt?: number }

export interface Item extends Synced {
  id?: number;
  name: string;
  category: string;
  price: number; // centavos
  cost: number; // centavos
  unit: string; // plate, glass, pack...
  warm: boolean; // warm meal: refresh rules apply
  trackStock: boolean;
  active: boolean;
  servingSize?: number; // grams or millilitres in one serving
  servingUnit?: 'g' | 'ml';
  pieces?: number; // pieces per serving, e.g. 6 lumpia
  halfPrice?: number; // centavos; set means a half serving can be sold
  photo?: string; // square JPEG data URL of the dish
  servingPhoto?: string; // square JPEG data URL of one plated serving
}

export type MoveType = 'count' | 'in' | 'sale' | 'waste' | 'void';
export interface StockMove extends Synced {
  id?: number;
  itemId: number;
  type: MoveType;
  qty: number; // signed
  at: number; // epoch ms
  day: string; // business day
  note?: string;
  by?: string;
  batch?: import('./batches').BatchInfo; // a delivery from the kitchen: weight, cooked time, who brought it
  leftover?: import('./batches').LeftoverInfo; // the end-of-day leftover log: state and what was done with it
}

export type PayMethod = 'cash' | 'gcash_qr' | 'gcash_tap' | 'stub';
export interface Payment {
  method: PayMethod;
  amount: number; // centavos applied to the sale
  tendered?: number; // cash handed over, for change
  reference?: string; // GCash reference number
  stub?: { color: string; serial: string };
}
export interface Sale extends Synced {
  id?: number;
  no: number;
  till?: string; // the counter tablet's receipt letter (A, B…); numbers count up per letter
  at: number;
  day: string;
  mode: 'Dine-in' | 'Take-out';
  lines: Line[];
  totals: Totals;
  discount: DiscountKind;
  discountInfo?: { name: string; idNo: string; photo?: Blob };
  payments: Payment[];
  status: 'ok' | 'void';
  voidReason?: string;
  voidAt?: number;
  shiftId?: number;
  by?: string; // who rang it up
  voidBy?: string; // supervisor who approved the void
  voidAskedBy?: string; // who was signed in when the void was made
  servedAt?: number; // when the kitchen marked the order done
  source?: 'utak'; // brought in from utak.io's sales history (no stock moves, not a sale rung here)
  utak?: { tx: string; receipt: string; cost?: number }; // utak's transaction id, receipt number and cost (centavos)
}

export interface Shift extends Synced {
  id?: number;
  device?: string; // the tablet whose drawer this is
  openedBy?: string;
  closedBy?: string;
  day: string;
  openedAt: number;
  float: number; // starting cash in the drawer
  closedAt?: number;
  counted?: number; // cash counted at close
  expected?: number; // float plus cash sales at close
  note?: string;
  shiftName?: string; // which shift this drawer is for, e.g. PM shift
  shiftTemplate?: string;
  // Blind close: the cashier counts without seeing what the drawer should hold, then a second person counts too.
  count1?: number; count1By?: string;
  count2?: number; count2By?: string;
  recounted?: boolean; // the two counts differed, so both counted again together and `counted` is that agreed count
  blind?: boolean; // the expected cash was hidden while counting
  noSales?: NoSale[]; // times the drawer was opened without a sale
}

/** An order a customer placed from their phone. The sync service holds it; each tablet keeps a copy. */
export interface WebOrder {
  id: number; code: string; status: 'new' | 'accepted' | 'ready' | 'done' | 'rejected';
  name: string; phone?: string; pay: 'gcash' | 'pickup'; note?: string;
  lines: { uid: string; name: string; price: number; qty: number; half?: boolean }[];
  total: number; createdAt: number; updatedAt: number; reason?: string; saleNo?: number | string; readyAt?: number; by?: string;
}

/** The drawer opened without a sale, e.g. to give change for a big bill. */
export interface NoSale { at: number; by?: string; reason: string }

/** How the drawer was counted at close. */
export interface CloseCounts { count1: number; count1By?: string; count2?: number; count2By?: string; recounted?: boolean; blind?: boolean }

export interface DayMenu extends Synced {
  day: string;
  itemIds: number[];
  carried: Record<number, number>; // itemId -> portions carried from the day before
  chefUids?: string[]; // the chefs who planned this day's menu, shown on the Menu page
  portions?: Record<number, number>; // itemId -> portions the kitchen plans to cook for the day
}

/** One dish in a delivery the kitchen sent; the cashier accepts it (into stock) or turns it away. */
export interface DispatchLine {
  itemUid: string; name: string; portions: number; grams?: number;
  state: 'pending' | 'accepted' | 'denied';
  reason?: string; // why it was turned away
  comment?: string; // optional note when accepted
  decidedBy?: string; decidedAt?: number;
}
/** A delivery the kitchen sent to the counter. Synced, so the register tablet sees it coming. */
export interface Dispatch extends Synced {
  id?: number;
  at: number; day: string;
  from: string; // who brings it (a staff member)
  sentBy?: string; // who pressed Send
  cookedAt?: number; tempC?: number;
  lines: DispatchLine[];
  status: 'open' | 'closed';
}

/** The four built-in groups, plus any a supervisor adds in Settings (their id is stored as the role). */
export type BuiltinRole = 'supervisor' | 'cashier' | 'kitchen' | 'auditor';
export type Role = BuiltinRole | (string & {});
export interface User extends Synced {
  id?: number;
  name: string;
  role: Role;
  pinHash: string; // SHA-256 of uid + PIN, never the PIN itself
  active: boolean;
  photo?: string; // small JPEG data URL taken at registration, shown on sign-in and attendance
  pay?: PayRate; // salary rate, seen and set by supervisors in Staff > People and pay
  empId?: string; // employee ID, e.g. KUS-014
  order?: number; // place in the roster when it is in 'My order' (set by dragging rows)
}
/** A daily rate, or a monthly rate (converted to a daily rate for each day's pay). restDay: 0 Sunday to 6 Saturday. */
export interface PayRate { type: 'daily' | 'monthly'; rate: number /* centavos */; restDay?: number }

/** One time-in to time-out for one person. */
export interface Attendance extends Synced {
  id?: number;
  userUid: string;
  name: string;
  in: number; // epoch ms
  out?: number;
  day: string; // business day of the time-in
  device?: string;
  fixedBy?: string; // supervisor who set or corrected a time
}

/** One person's plan for one business day: work blocks (one, or several for a split shift), rest or leave. */
export interface RosterDay extends Synced {
  id?: number;
  day: string; // business day
  userUid: string;
  kind: 'work' | 'rest' | 'leave';
  blocks: { start: string; end: string; shift?: string }[]; // 'HH:MM'; a block can run past midnight
}

/** A staff member asks for a time to be corrected; a supervisor approves or declines. */
export interface TimeFix extends Synced {
  id?: number;
  userUid: string;
  name: string;
  day: string;
  attendanceUid?: string; // the record to correct; none when the whole punch was missed
  wantIn?: number;
  wantOut?: number;
  reason: string;
  status: 'pending' | 'approved' | 'declined';
  decidedBy?: string;
  decidedAt?: number;
  createdAt: number;
}

export interface AttendanceRules {
  graceMin: number; // late up to this many minutes is not charged (10)
  lateStepMin: number; // after the grace, lateness is charged in steps of this many minutes (15)
  breakMinPer4h: number; // unpaid break per 4 scheduled hours (30: 1 hour for 8 hours, 30 min for 5 hours)
}
export const DEFAULT_RULES: AttendanceRules = { graceMin: 10, lateStepMin: 15, breakMinPer4h: 30 };

export interface Settings extends Synced {
  key: 'main';
  outlet: string;
  vatMode: VatMode;
  customPct: number;
  stubColors: string[];
  dayStartHour: number;
  dayCloseHour: number;
  iqorEmail?: string; // where the daily report goes (before principals; still read as iQOR's email)
  principals?: import('./principals').PrincipalLink[]; // the companies this store serves, with consent
  lockMinutes?: number; // lock the tablet after this many idle minutes
  blindCount?: boolean; // hide the expected cash while counting at close (default on)
  secondCount?: boolean; // a second person counts the drawer too (default on)
  /** Pages and actions per role, set by a supervisor. Missing roles use the defaults in auth.ts. */
  access?: Partial<Record<Role, { tabs: Tab[]; perms: Perm[] }>>;
  roleNames?: Partial<Record<Role, string>>;
  groups?: { id: string; name: string }[];
  holidays?: import('./holidays').Holiday[];
  daysPerYear?: number; // monthly rate × 12 ÷ this = daily rate (313: 6-day week; 261: 5-day week; 365: paid every day)
  rosterSort?: import('./staffOrder').StaffSort; // how roster rows are ordered (default 'custom')
  attRules?: Partial<AttendanceRules>;
  punchPlace?: { on: boolean; lat: number; lon: number; radiusM: number; label?: string }; // time in only near the outlet
  punchDevices?: { on: boolean; allowed: { id: string; name: string }[] }; // time in only on these tablets // user groups a supervisor added; their pages and actions are in `access`
  shifts?: ShiftTemplate[]; // named shifts with start and end times (default: PM shift 7 PM to 6 AM, Day shift 4 AM to 12 PM)
  dayStartsWith?: string; // id of the shift that starts the business day
  receipt?: Partial<import('./receipt').ReceiptConfig>; // receipt header, footer and what shows on it
  billButtons?: boolean; // checkout shows +₱20 … +₱1,000 buttons that add up the cash handed over (default on)
  webOrderBase?: string; // address customers' phones open, e.g. http://192.168.1.93:8092 (default: this tablet's address)
  webOrders?: boolean; // customers can order from their phones through the outlet's link (default off)
  qrImage?: string; // the store's GCash for Business QR, as a small data URL (synced to every tablet)
  qrHeading?: string; // shown above the QR at checkout
  qrNote?: string; // shown under the QR
  deliveryLeadMin?: number; // minutes the kitchen needs to cook and send the next batch (default 60)
}

export class PosDb extends Dexie {
  items!: Table<Item, number>;
  moves!: Table<StockMove, number>;
  sales!: Table<Sale, number>;
  settings!: Table<Settings, string>;
  shifts!: Table<Shift, number>;
  menus!: Table<DayMenu, string>;
  meta!: Table<{ key: string; value: unknown }, string>;
  users!: Table<User, number>;
  attendance!: Table<Attendance, number>;
  weborders!: Table<WebOrder, number>;
  roster!: Table<RosterDay, number>;
  fixes!: Table<TimeFix, number>;
  dispatches!: Table<Dispatch, number>;
  constructor(name = 'smart-pos') {
    super(name);
    this.version(1).stores({
      items: '++id, category, active',
      moves: '++id, itemId, day, type',
      sales: '++id, no, day',
      settings: 'key',
    });
    // v2: several payments per sale, voids, shifts and daily menus.
    this.version(2)
      .stores({ sales: '++id, no, day, shiftId', shifts: '++id, day, closedAt', menus: 'day' })
      .upgrade((tx) =>
        tx.table('sales').toCollection().modify((s: any) => {
          if (!s.payments) s.payments = [{ method: s.method, amount: s.totals.due, tendered: s.tendered, reference: s.reference, stub: s.stub }];
          s.status = s.status ?? 'ok';
          delete s.method; delete s.tendered; delete s.reference; delete s.stub;
        })
      );
    // v3: sync. Every record gets a uid shared across tablets and an updatedAt; meta holds sync state.
    this.version(3)
      .stores({
        items: '++id, category, active, &uid, updatedAt',
        moves: '++id, itemId, day, type, &uid, updatedAt',
        sales: '++id, no, day, shiftId, &uid, updatedAt',
        shifts: '++id, day, closedAt, &uid, updatedAt',
        menus: 'day, &uid, updatedAt',
        settings: 'key, &uid, updatedAt',
        meta: 'key',
      })
      .upgrade(async (tx) => {
        const now = 1; // older than any real edit, so whatever the server already holds wins
        for (const t of ['settings', 'items', 'shifts', 'menus', 'sales', 'moves'] as const) {
          await tx.table(t).toCollection().modify((r: any) => {
            r.uid = r.uid ?? uidFor(t, r);
            r.updatedAt = r.updatedAt ?? now;
            if (t === 'shifts') r.device = r.device ?? DEVICE;
          });
        }
      });
    // v4: users with PINs and roles.
    this.version(4).stores({ users: '++id, &uid, updatedAt, name' });
    // v5: staff attendance.
    this.version(5).stores({ attendance: '++id, &uid, updatedAt, userUid, day, in' });
    // v6: web orders, a local copy of what the sync service holds (not synced tablet to tablet).
    this.version(6).stores({ weborders: 'id, status, createdAt' });
    // v7: monthly roster and time-fix requests.
    this.version(7).stores({ roster: '++id, &uid, updatedAt, day, userUid', fixes: '++id, &uid, updatedAt, userUid, status, day' });
    // v8: deliveries the kitchen sends, for the counter to accept or turn away.
    this.version(8).stores({ dispatches: '++id, &uid, updatedAt, day, status' });
    for (const t of SYNCED) {
      const table = this.table(t);
      table.hook('creating', (_pk, obj: any, tx: any) => {
        obj.uid = obj.uid ?? uidFor(t, obj);
        // An explicit updatedAt is kept: pulled records carry the other tablet's, and seeded records use 1
        // ("older than any real edit"), so a fresh tablet never overwrites the outlet's catalog with defaults.
        if (obj.updatedAt === undefined) obj.updatedAt = Date.now();
        if ((t === 'shifts' || t === 'attendance') && !obj.device) obj.device = DEVICE;
        // Who did it: whoever is signed in on this tablet.
        if (!isRemote(tx) && actor) {
          if ((t === 'sales' || t === 'moves') && obj.by === undefined) obj.by = actor.name;
          if (t === 'shifts' && obj.openedBy === undefined) obj.openedBy = actor.name;
        }
      });
      table.hook('updating', (mods: any, _pk, old: any, tx: any) => {
        if (isRemote(tx)) return undefined;
        // put() replaces the whole record, so keep its uid.
        return { updatedAt: Date.now(), ...('uid' in mods && !mods.uid ? { uid: old.uid ?? uidFor(t, old) } : {}) };
      });
    }
  }
}

export const SYNCED = ['settings', 'users', 'items', 'shifts', 'menus', 'sales', 'moves', 'attendance', 'roster', 'fixes', 'dispatches'] as const;
export type SyncedTable = (typeof SYNCED)[number];

const rid = () => (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36));
/** This tablet's id, kept in the browser so it survives a data reset. */
export const DEVICE: string = (() => {
  try {
    const k = 'smartpos.device';
    const v = localStorage.getItem(k) || rid();
    localStorage.setItem(k, v);
    return v;
  } catch { return rid(); }
})();

/** Records that every tablet creates the same way get the same uid, so they merge instead of doubling. */
function uidFor(t: SyncedTable, r: any): string {
  if (t === 'settings') return 'settings:' + r.key;
  if (t === 'menus') return 'menu:' + r.day;
  if (t === 'items') return 'item:' + r.name;
  if (t === 'roster') return `roster:${r.day}:${r.userUid}`; // one plan per person per day, merged across tablets
  return rid();
}

/** The person signed in on this tablet, stamped on sales, stock moves and shifts. */
let actor: { name: string; role: Role } | null = null;
export const setActor = (u: { name: string; role: Role } | null) => { actor = u ? { name: u.name, role: u.role } : null; };
export const getActor = () => actor;

/** Pulled records are written in a transaction marked remote, so they keep the other tablet's updatedAt. */
const REMOTE = Symbol('remote');
const isRemote = (tx: any) => { for (let t = tx; t; t = t.parent) if (t[REMOTE]) return true; return false; };
export function markRemote(tx: unknown) { (tx as any)[REMOTE] = true; }

export const db = new PosDb();

export const DEFAULT_SETTINGS: Settings = {
  key: 'main',
  outlet: '[Outlet 1]',
  vatMode: 'vat12',
  customPct: 5,
  stubColors: ['Yellow', 'Blue', 'Green', 'Pink'],
  dayStartHour: 19,
  dayCloseHour: 13,
};

export async function getSettings(): Promise<Settings> {
  return (await db.settings.get('main')) ?? DEFAULT_SETTINGS;
}

export async function today(): Promise<string> {
  const s = await getSettings();
  const { startHour, closeHour } = businessHours(s.shifts ?? DEFAULT_SHIFTS, s.dayStartsWith);
  return businessDayOf(new Date(), startHour, closeHour);
}

export async function onHand(itemId: number): Promise<number> {
  const moves = await db.moves.where('itemId').equals(itemId).toArray();
  return moves.reduce((s, m) => s + m.qty, 0);
}

export async function onHandAll(): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  for (const m of await db.moves.toArray()) map.set(m.itemId, (map.get(m.itemId) ?? 0) + m.qty);
  return map;
}

/** Sets the counted quantity. Stored as an adjustment so history stays intact. */
export async function setCount(itemId: number, counted: number, note = 'Starting count') {
  if (!Number.isInteger(counted) || counted < 0) throw new Error('Count must be a whole number, zero or more');
  const day = await today();
  await db.transaction('rw', db.moves, async () => {
    const cur = await onHand(itemId);
    await db.moves.add({ itemId, type: 'count', qty: counted - cur, at: Date.now(), day, note });
  });
}

export async function stockIn(itemId: number, qty: number, note = 'Stock in') {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('Quantity must be a whole number above zero');
  await db.moves.add({ itemId, type: 'in', qty, at: Date.now(), day: await today(), note });
}

export async function recordWaste(itemId: number, qty: number, note = 'Waste') {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('Quantity must be a whole number above zero');
  const day = await today();
  await db.transaction('rw', db.moves, async () => {
    const cur = await onHand(itemId);
    if (qty > cur) throw new Error(`Only ${cur} on hand`);
    await db.moves.add({ itemId, type: 'waste', qty: -qty, at: Date.now(), day, note });
  });
}

export class StockError extends Error {
  constructor(public shortages: { name: string; have: number; want: number }[]) {
    super('Not enough stock: ' + shortages.map((s) => `${s.name} (${s.have} left, ${s.want} ordered)`).join(', '));
  }
}

/** Saves a sale and takes the stock out in one step. Refuses if any tracked item would go below zero. */
/** The sale number as people see it: "A-1042" on a lettered counter, "1042" otherwise. */
export const saleNo = (s: { no: number; till?: string }) => (s.till ? s.till + '-' : '') + s.no;

/** Next number for this counter letter: one after its own last sale. A new letter starts after the highest number so far. */
export async function nextSaleNo(till: string | undefined, d: PosDb = db): Promise<number> {
  const mine = await d.sales.orderBy('no').reverse().filter((s) => (s.till ?? '') === (till ?? '')).first();
  if (mine) return mine.no + 1;
  return ((await d.sales.orderBy('no').last())?.no ?? 0) + 1;
}

export async function recordSale(sale: Omit<Sale, 'id' | 'no' | 'at' | 'day' | 'status' | 'shiftId'>, till: string = tillOf()): Promise<Sale> {
  const paid = sale.payments.reduce((a, p) => a + p.amount, 0);
  if (paid !== sale.totals.due) throw new Error(`Payments (${paid}) do not match the amount due (${sale.totals.due})`);
  const day = await today();
  return db.transaction('rw', [db.items, db.moves, db.sales, db.shifts], async () => {
    const shortages: { name: string; have: number; want: number }[] = [];
    const want = new Map<number, number>();
    for (const l of sale.lines) want.set(l.itemId, (want.get(l.itemId) ?? 0) + portions(l));
    for (const [itemId, qty] of want) {
      const item = await db.items.get(itemId);
      if (!item) throw new Error('Unknown item ' + itemId);
      if (!item.trackStock) continue;
      const have = await onHand(itemId);
      if (have - qty < 0) shortages.push({ name: item.name, have, want: qty });
    }
    if (shortages.length) throw new StockError(shortages);
    const no = await nextSaleNo(till || undefined);
    const shift = await openShiftIn();
    const full: Sale = { ...sale, status: 'ok', shiftId: shift?.id, no, ...(till ? { till } : {}), at: Date.now(), day };
    full.id = await db.sales.add(full);
    for (const [itemId, qty] of want) {
      const item = await db.items.get(itemId);
      if (item?.trackStock) await db.moves.add({ itemId, type: 'sale', qty: -qty, at: full.at, day, note: 'Sale #' + saleNo(full) });
    }
    return full;
  });
}

const SAMPLE: Omit<Item, 'id'>[] = [
  { name: 'Pork Adobo', category: 'Rice meals', price: 8500, cost: 3900, unit: 'plate', warm: true, trackStock: true, active: true },
  { name: 'Bicol Express', category: 'Rice meals', price: 8500, cost: 3700, unit: 'plate', warm: true, trackStock: true, active: true },
  { name: 'Beef Kaldereta', category: 'Rice meals', price: 9500, cost: 4900, unit: 'plate', warm: true, trackStock: true, active: true },
  { name: 'Chicken Tinola', category: 'Rice meals', price: 8500, cost: 3600, unit: 'bowl', warm: true, trackStock: true, active: true },
  { name: 'Pinakbet', category: 'Rice meals', price: 7500, cost: 3000, unit: 'plate', warm: true, trackStock: true, active: true },
  { name: 'Steamed rice', category: 'Sides', price: 1500, cost: 600, unit: 'cup', warm: true, trackStock: false, active: true },
  { name: 'Pancit Canton', category: 'Noodles', price: 6000, cost: 2400, unit: 'plate', warm: true, trackStock: true, active: true },
  { name: 'Iced tea', category: 'Drinks', price: 2500, cost: 600, unit: 'glass', warm: false, trackStock: false, active: true },
  { name: 'Bottled water', category: 'Drinks', price: 2000, cost: 1100, unit: 'bottle', warm: false, trackStock: true, active: true },
  { name: 'Biscuits', category: 'Snacks', price: 1000, cost: 850, unit: 'pack', warm: false, trackStock: true, active: true },
  { name: 'Turon', category: 'Snacks', price: 2000, cost: 700, unit: 'piece', warm: false, trackStock: true, active: true },
];

/** Loads sample items and starting counts on first run only. */
/**
 * Loads the catalog on first run only.
 * 'utak' (default): Kusinaku's utak.io item export. Stock starts at zero, because utak's morning
 * counts are mostly negative; set real counts in Shift > End-of-night stock count or Inventory.
 * 'sample': the small demo menu with counts and menus, used by the tests.
 */
/** updatedAt for seeded records: older than any real edit, so synced data always wins. */
const SEEDED = 1;

export async function seedIfEmpty(source: 'utak' | 'sample' = 'utak') {
  if ((await db.items.count()) > 0) return;
  const day = await today();
  if (source === 'utak') {
    const { items, positiveCounts } = parseUtakItems(utakCsv);
    await db.transaction('rw', db.items, db.moves, db.settings, async () => {
      await db.settings.put({ ...DEFAULT_SETTINGS, updatedAt: SEEDED });
      const ids = (await db.items.bulkAdd(items.map((it) => ({ ...it, updatedAt: SEEDED })), { allKeys: true })) as number[];
      const moves = items.flatMap((it, i) => (it.trackStock && positiveCounts[it.name] ? [{ uid: 'count:utak:' + it.name, updatedAt: SEEDED, itemId: ids[i], type: 'count' as const, qty: positiveCounts[it.name], at: Date.now(), day, note: 'From utak (morning count)' }] : []));
      if (moves.length) await db.moves.bulkAdd(moves);
    });
    return;
  }
  const counts = [12, 10, 8, 10, 6, 0, 10, 0, 24, 30, 0];
  await db.transaction('rw', [db.items, db.moves, db.settings, db.menus], async () => {
    await db.settings.put(DEFAULT_SETTINGS);
    const ids: number[] = [];
    for (let i = 0; i < SAMPLE.length; i++) {
      const id = await db.items.add(SAMPLE[i]);
      ids.push(id);
      if (SAMPLE[i].trackStock && counts[i] > 0) await db.moves.add({ itemId: id, type: 'count', qty: counts[i], at: Date.now(), day, note: 'Starting count (sample)' });
    }
    // Sample menus: last night had the full menu; tonight starts with the every-day items only.
    await db.menus.put({ day: addDays(day, -1), itemIds: ids.filter((_, i) => i !== 10), carried: {} });
    await db.menus.put({ day, itemIds: [ids[5], ids[7], ids[8], ids[9]], carried: {} });
  });
}

// ---- Voids ----

/** Voids a sale (also used for refunds): stock goes back and the sale drops out of totals. */
export async function voidSale(id: number, reason: string, approvedBy?: string) {
  if (!reason.trim()) throw new Error('A reason is required');
  const day = await today();
  await db.transaction('rw', db.items, db.moves, db.sales, async () => {
    const s = await db.sales.get(id);
    if (!s) throw new Error('Sale not found');
    if (s.status === 'void') throw new Error(`Sale #${saleNo(s)} is already void`);
    await db.sales.update(id, { status: 'void', voidReason: reason.trim(), voidAt: Date.now(), voidBy: approvedBy ?? actor?.name, voidAskedBy: actor?.name });
    for (const l of s.lines) {
      const item = await db.items.get(l.itemId);
      if (item?.trackStock) await db.moves.add({ itemId: l.itemId, type: 'void', qty: portions(l), at: Date.now(), day, note: `Void #${saleNo(s)}: ${reason.trim()}` });
    }
  });
}

// ---- Shifts and the cash drawer ----

async function openShiftIn() {
  // Other tablets' shifts arrive by sync; each tablet only works its own drawer.
  return (await db.shifts.toArray()).find((x) => !x.closedAt && (!x.device || x.device === DEVICE));
}
export const currentShift = () => openShiftIn();

/** Logs opening the drawer without a sale on this tablet's open shift. */
export async function logNoSale(reason: string) {
  if (!reason.trim()) throw new Error('Say why the drawer is opened');
  const sh = await currentShift();
  if (!sh) throw new Error('Open a shift first');
  const entry: NoSale = { at: Date.now(), by: actor?.name, reason: reason.trim() };
  await db.shifts.update(sh.id!, { noSales: [...(sh.noSales ?? []), entry] });
  return entry;
}

export async function openShift(float: number, template?: ShiftTemplate) {
  if (!Number.isInteger(float) || float < 0) throw new Error('Float must be zero or more');
  if (await currentShift()) throw new Error('A shift is already open');
  return db.shifts.add({ day: await today(), openedAt: Date.now(), float, shiftName: template?.name, shiftTemplate: template?.id });
}

export interface ShiftSummary {
  shift: Shift;
  sales: number; // count of valid sales
  voids: number;
  gross: number;
  byMethod: Record<PayMethod, number>;
  cashIn: number; // cash kept from sales (after change)
  expected: number; // float + cashIn
}

export async function summarizeShift(shift: Shift): Promise<ShiftSummary> {
  const all = await db.sales.where('shiftId').equals(shift.id!).toArray();
  const ok = all.filter((s) => s.status === 'ok');
  const byMethod: Record<PayMethod, number> = { cash: 0, gcash_qr: 0, gcash_tap: 0, stub: 0 };
  for (const s of ok) for (const p of s.payments) byMethod[p.method] += p.amount;
  return {
    shift, sales: ok.length, voids: all.length - ok.length,
    gross: ok.reduce((a, s) => a + s.totals.due, 0), byMethod,
    cashIn: byMethod.cash, expected: shift.float + byMethod.cash,
  };
}

export async function closeShift(counted: number, note = '', counts?: CloseCounts) {
  if (!Number.isInteger(counted) || counted < 0) throw new Error('Counted cash must be zero or more');
  if (counts) {
    if (counts.count2 !== undefined && counts.count2By && counts.count2By === counts.count1By) throw new Error('The second count must be done by a different person');
    if (counts.count2 !== undefined && counts.count1 !== counts.count2 && !counts.recounted) throw new Error('The two counts differ. Count again together first.');
    if (counts.count2 !== undefined && !counts.recounted && counted !== counts.count1) throw new Error('The closing amount must be the matching count');
  }
  const shift = await currentShift();
  if (!shift) throw new Error('No shift is open');
  const sum = await summarizeShift(shift);
  await db.shifts.update(shift.id!, { closedAt: Date.now(), counted, expected: sum.expected, note, closedBy: actor?.name, ...counts });
  return { ...sum, variance: counted - sum.expected };
}

/** End-of-night count for many items at once. Returns the difference from what the system expected. */
export async function countAll(counts: Record<number, number>, note = 'End-of-night count') {
  const out: { itemId: number; expected: number; counted: number; diff: number }[] = [];
  for (const [k, counted] of Object.entries(counts)) {
    const itemId = Number(k);
    const expected = await onHand(itemId);
    await setCount(itemId, counted, note);
    out.push({ itemId, expected, counted, diff: counted - expected });
  }
  return out;
}

// ---- Daily menu ----

export function addDays(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number);
  const x = new Date(y, m - 1, d + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

export const getMenu = (day: string) => db.menus.get(day);

/** Adds items to a day's menu. Items brought over from the day before keep a note of how many portions came with them. */
export async function addToMenu(day: string, itemIds: number[], fromPrevious: number[] = []) {
  await db.transaction('rw', db.menus, db.moves, db.items, async () => {
    const cur = (await db.menus.get(day)) ?? { day, itemIds: [], carried: {} };
    const ids = [...cur.itemIds];
    const carried = { ...cur.carried };
    for (const id of itemIds) if (!ids.includes(id)) ids.push(id);
    for (const id of fromPrevious) {
      if (!ids.includes(id)) ids.push(id);
      const item = await db.items.get(id);
      if (item?.trackStock) carried[id] = await onHand(id);
    }
    await db.menus.put({ ...cur, day, itemIds: ids, carried });
  });
}

export async function removeFromMenu(day: string, itemId: number) {
  const cur = await db.menus.get(day);
  if (!cur) return;
  const carried = { ...cur.carried };
  delete carried[itemId];
  const portions = { ...cur.portions };
  delete portions[itemId];
  await db.menus.put({ ...cur, itemIds: cur.itemIds.filter((i) => i !== itemId), carried, portions });
}

/** Portions the kitchen plans to cook of one dish on a day's menu (0 or blank clears it). */
export async function setMenuPortions(day: string, itemId: number, n: number) {
  await db.transaction('rw', db.menus, async () => {
    const cur = (await db.menus.get(day)) ?? { day, itemIds: [], carried: {} };
    const portions = { ...cur.portions };
    if (n > 0) portions[itemId] = Math.round(n); else delete portions[itemId];
    await db.menus.put({ ...cur, portions });
  });
}

/** Portions of each dish sent by the kitchen on a business day (still waiting or accepted at the counter). */
export async function sentPortions(day: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const d of await db.dispatches.where('day').equals(day).toArray())
    for (const l of d.lines) if (l.state !== 'denied') out.set(l.itemUid, (out.get(l.itemUid) ?? 0) + l.portions);
  return out;
}

export async function resetAll() {
  await db.delete();
  await db.open();
}
