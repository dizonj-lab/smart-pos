import Dexie, { type Table } from 'dexie';
import utakCsv from './data/utak-items.csv?raw';
import { parseUtakItems } from './importUtak';
import { businessDayOf, type DiscountKind, type Line, type Totals, type VatMode } from './money';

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
}

export interface Shift extends Synced {
  id?: number;
  device?: string; // the tablet whose drawer this is
  day: string;
  openedAt: number;
  float: number; // starting cash in the drawer
  closedAt?: number;
  counted?: number; // cash counted at close
  expected?: number; // float plus cash sales at close
  note?: string;
}

export interface DayMenu extends Synced {
  day: string;
  itemIds: number[];
  carried: Record<number, number>; // itemId -> portions carried from the day before
}

export interface Settings extends Synced {
  key: 'main';
  outlet: string;
  vatMode: VatMode;
  customPct: number;
  stubColors: string[];
  dayStartHour: number;
  dayCloseHour: number;
}

export class PosDb extends Dexie {
  items!: Table<Item, number>;
  moves!: Table<StockMove, number>;
  sales!: Table<Sale, number>;
  settings!: Table<Settings, string>;
  shifts!: Table<Shift, number>;
  menus!: Table<DayMenu, string>;
  meta!: Table<{ key: string; value: unknown }, string>;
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
        for (const t of SYNCED) {
          await tx.table(t).toCollection().modify((r: any) => {
            r.uid = r.uid ?? uidFor(t, r);
            r.updatedAt = r.updatedAt ?? now;
            if (t === 'shifts') r.device = r.device ?? DEVICE;
          });
        }
      });
    for (const t of SYNCED) {
      const table = this.table(t);
      table.hook('creating', (_pk, obj: any, tx: any) => {
        obj.uid = obj.uid ?? uidFor(t, obj);
        // An explicit updatedAt is kept: pulled records carry the other tablet's, and seeded records use 1
        // ("older than any real edit"), so a fresh tablet never overwrites the outlet's catalog with defaults.
        if (obj.updatedAt === undefined) obj.updatedAt = Date.now();
        if (t === 'shifts' && !obj.device) obj.device = DEVICE;
      });
      table.hook('updating', (mods: any, _pk, old: any, tx: any) => {
        if (isRemote(tx)) return undefined;
        // put() replaces the whole record, so keep its uid.
        return { updatedAt: Date.now(), ...('uid' in mods && !mods.uid ? { uid: old.uid ?? uidFor(t, old) } : {}) };
      });
    }
  }
}

export const SYNCED = ['settings', 'items', 'shifts', 'menus', 'sales', 'moves'] as const;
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
  return rid();
}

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
  return businessDayOf(new Date(), s.dayStartHour, s.dayCloseHour);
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
export async function recordSale(sale: Omit<Sale, 'id' | 'no' | 'at' | 'day' | 'status' | 'shiftId'>): Promise<Sale> {
  const paid = sale.payments.reduce((a, p) => a + p.amount, 0);
  if (paid !== sale.totals.due) throw new Error(`Payments (${paid}) do not match the amount due (${sale.totals.due})`);
  const day = await today();
  return db.transaction('rw', [db.items, db.moves, db.sales, db.shifts], async () => {
    const shortages: { name: string; have: number; want: number }[] = [];
    const want = new Map<number, number>();
    for (const l of sale.lines) want.set(l.itemId, (want.get(l.itemId) ?? 0) + l.qty);
    for (const [itemId, qty] of want) {
      const item = await db.items.get(itemId);
      if (!item) throw new Error('Unknown item ' + itemId);
      if (!item.trackStock) continue;
      const have = await onHand(itemId);
      if (have - qty < 0) shortages.push({ name: item.name, have, want: qty });
    }
    if (shortages.length) throw new StockError(shortages);
    const last = await db.sales.orderBy('no').last();
    const shift = await openShiftIn();
    const full: Sale = { ...sale, status: 'ok', shiftId: shift?.id, no: (last?.no ?? 0) + 1, at: Date.now(), day };
    full.id = await db.sales.add(full);
    for (const [itemId, qty] of want) {
      const item = await db.items.get(itemId);
      if (item?.trackStock) await db.moves.add({ itemId, type: 'sale', qty: -qty, at: full.at, day, note: 'Sale #' + full.no });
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
export async function voidSale(id: number, reason: string) {
  if (!reason.trim()) throw new Error('A reason is required');
  const day = await today();
  await db.transaction('rw', db.items, db.moves, db.sales, async () => {
    const s = await db.sales.get(id);
    if (!s) throw new Error('Sale not found');
    if (s.status === 'void') throw new Error(`Sale #${s.no} is already void`);
    await db.sales.update(id, { status: 'void', voidReason: reason.trim(), voidAt: Date.now() });
    for (const l of s.lines) {
      const item = await db.items.get(l.itemId);
      if (item?.trackStock) await db.moves.add({ itemId: l.itemId, type: 'void', qty: l.qty, at: Date.now(), day, note: `Void #${s.no}: ${reason.trim()}` });
    }
  });
}

// ---- Shifts and the cash drawer ----

async function openShiftIn() {
  // Other tablets' shifts arrive by sync; each tablet only works its own drawer.
  return (await db.shifts.toArray()).find((x) => !x.closedAt && (!x.device || x.device === DEVICE));
}
export const currentShift = () => openShiftIn();

export async function openShift(float: number) {
  if (!Number.isInteger(float) || float < 0) throw new Error('Float must be zero or more');
  if (await currentShift()) throw new Error('A shift is already open');
  return db.shifts.add({ day: await today(), openedAt: Date.now(), float });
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

export async function closeShift(counted: number, note = '') {
  if (!Number.isInteger(counted) || counted < 0) throw new Error('Counted cash must be zero or more');
  const shift = await currentShift();
  if (!shift) throw new Error('No shift is open');
  const sum = await summarizeShift(shift);
  await db.shifts.update(shift.id!, { closedAt: Date.now(), counted, expected: sum.expected, note });
  return { ...sum, variance: counted - sum.expected };
}

export interface DrawerLine {
  shift: Shift;
  mine: boolean; // this tablet's drawer
  cashIn: number; // cash kept from tonight's sales in this drawer
  expected: number; // float + cashIn
  counted?: number; // only once the shift is closed
  variance?: number; // counted - expected
}
export interface CashCheck {
  day: string;
  cashSales: number; // all cash taken tonight, from Sales tonight
  inDrawers: number; // the part of it that belongs to a drawer (shift)
  outside: { count: number; amount: number; nos: number[] }; // cash sales made with no shift open
  drawers: DrawerLine[];
  floats: number;
  expected: number; // all drawers: floats + cash in drawers
  shouldHave: number; // floats + every cash sale tonight (= expected + outside cash)
  counted: number; // all closed drawers
  allClosed: boolean;
  variance?: number; // counted - shouldHave, once every drawer is closed
}

/**
 * Compares the cash in the drawers with tonight's sales, for every tablet (shifts arrive by sync).
 * Cash sales tonight = cash in drawers + cash taken while no shift was open, so the two always add up,
 * and anything that does not belong to a drawer is listed instead of silently missing.
 */
export async function cashCheck(day: string): Promise<CashCheck> {
  const sales = (await db.sales.where('day').equals(day).toArray()).filter((s) => s.status === 'ok');
  const cashOf = (s: Sale) => s.payments.filter((p) => p.method === 'cash').reduce((a, p) => a + p.amount, 0);
  const shiftIds = new Set<number>();
  for (const s of sales) if (s.shiftId !== undefined) shiftIds.add(s.shiftId);
  const shifts = (await db.shifts.toArray()).filter((x) => x.day === day || shiftIds.has(x.id!));
  const known = new Set(shifts.map((x) => x.id!));
  const drawers: DrawerLine[] = shifts
    .sort((a, b) => a.openedAt - b.openedAt)
    .map((shift) => {
      const cashIn = sales.filter((s) => s.shiftId === shift.id).reduce((a, s) => a + cashOf(s), 0);
      const expected = shift.float + cashIn;
      const closed = shift.closedAt !== undefined && shift.counted !== undefined;
      return { shift, mine: !shift.device || shift.device === DEVICE, cashIn, expected, counted: closed ? shift.counted : undefined, variance: closed ? shift.counted! - expected : undefined };
    });
  const loose = sales.filter((s) => cashOf(s) > 0 && (s.shiftId === undefined || !known.has(s.shiftId)));
  const cashSales = sales.reduce((a, s) => a + cashOf(s), 0);
  const allClosed = drawers.length > 0 && drawers.every((d) => d.counted !== undefined);
  const expected = drawers.reduce((a, d) => a + d.expected, 0);
  const counted = drawers.reduce((a, d) => a + (d.counted ?? 0), 0);
  const outsideAmount = loose.reduce((a, s) => a + cashOf(s), 0);
  const shouldHave = expected + outsideAmount;
  return {
    day, cashSales, inDrawers: drawers.reduce((a, d) => a + d.cashIn, 0),
    outside: { count: loose.length, amount: outsideAmount, nos: loose.map((s) => s.no).sort((a, b) => a - b) },
    drawers, floats: drawers.reduce((a, d) => a + d.shift.float, 0), expected, shouldHave, counted, allClosed,
    variance: allClosed ? counted - shouldHave : undefined,
  };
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
    await db.menus.put({ day, itemIds: ids, carried });
  });
}

export async function removeFromMenu(day: string, itemId: number) {
  const cur = await db.menus.get(day);
  if (!cur) return;
  const carried = { ...cur.carried };
  delete carried[itemId];
  await db.menus.put({ day, itemIds: cur.itemIds.filter((i) => i !== itemId), carried });
}

export async function resetAll() {
  await db.delete();
  await db.open();
}
