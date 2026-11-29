import Dexie, { type Table } from 'dexie';
import { fromUtakCsv } from './catalog';
import kusinakuCsv from './data/kusinaku-items.csv?raw';
import { businessDayOf, type DiscountKind, type Line, type Totals, type VatMode } from './money';

export interface Item {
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
export interface StockMove {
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
export interface Sale {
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

export interface Shift {
  id?: number;
  day: string;
  openedAt: number;
  float: number; // starting cash in the drawer
  closedAt?: number;
  counted?: number; // cash counted at close
  expected?: number; // float plus cash sales at close
  note?: string;
}

export interface DayMenu {
  day: string;
  itemIds: number[];
  carried: Record<number, number>; // itemId -> portions carried from the day before
}

export interface Settings {
  key: 'main';
  outlet: string;
  vatMode: VatMode;
  customPct: number;
  stubColors: string[];
  dayStartHour: number;
  dayCloseHour: number;
}

class PosDb extends Dexie {
  items!: Table<Item, number>;
  moves!: Table<StockMove, number>;
  sales!: Table<Sale, number>;
  settings!: Table<Settings, string>;
  shifts!: Table<Shift, number>;
  menus!: Table<DayMenu, string>;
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
  }
}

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

/**
 * Loads the starting catalog on first run only.
 * 'kusinaku' (default) is the Kusinaku item list exported from Utak (src/data/kusinaku-items.csv).
 * 'sample' is the small demo menu the tests use.
 */
export async function seedIfEmpty(dataset: 'kusinaku' | 'sample' = 'kusinaku') {
  if ((await db.items.count()) > 0) return;
  if (dataset === 'kusinaku') return loadCatalog(kusinakuCsv, 'Starting count (Utak import)');
  const counts = [12, 10, 8, 10, 6, 0, 10, 0, 24, 30, 0];
  const day = await today();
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

/** Adds every item from a Utak CSV export, with its starting count. No daily menu is set, so the register shows all items. */
export async function loadCatalog(csv: string, note = 'Starting count (CSV import)') {
  const { rows, skipped } = fromUtakCsv(csv);
  const day = await today();
  await db.transaction('rw', [db.items, db.moves, db.settings], async () => {
    if (!(await db.settings.get('main'))) await db.settings.put(DEFAULT_SETTINGS);
    for (const r of rows) {
      const id = await db.items.add(r.item);
      if (r.item.trackStock && r.startCount > 0) await db.moves.add({ itemId: id, type: 'count', qty: r.startCount, at: Date.now(), day, note });
    }
  });
  return { added: rows.length, skipped };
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
  return (await db.shifts.toArray()).find((x) => !x.closedAt);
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
