import Dexie, { type Table } from 'dexie';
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

export type MoveType = 'count' | 'in' | 'sale' | 'waste';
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
  method: PayMethod;
  tendered?: number;
  reference?: string; // GCash reference number
  stub?: { color: string; serial: string };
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
  constructor(name = 'smart-pos') {
    super(name);
    this.version(1).stores({
      items: '++id, category, active',
      moves: '++id, itemId, day, type',
      sales: '++id, no, day',
      settings: 'key',
    });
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
export async function recordSale(sale: Omit<Sale, 'id' | 'no' | 'at' | 'day'>): Promise<Sale> {
  return db.transaction('rw', db.items, db.moves, db.sales, db.settings, async () => {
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
    const day = await today();
    const last = await db.sales.orderBy('no').last();
    const full: Sale = { ...sale, no: (last?.no ?? 0) + 1, at: Date.now(), day };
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
export async function seedIfEmpty() {
  if ((await db.items.count()) > 0) return;
  const counts = [12, 10, 8, 10, 6, 0, 10, 0, 24, 30, 0];
  const day = await today();
  await db.transaction('rw', db.items, db.moves, db.settings, async () => {
    await db.settings.put(DEFAULT_SETTINGS);
    for (let i = 0; i < SAMPLE.length; i++) {
      const id = await db.items.add(SAMPLE[i]);
      if (SAMPLE[i].trackStock && counts[i] > 0) await db.moves.add({ itemId: id, type: 'count', qty: counts[i], at: Date.now(), day, note: 'Starting count (sample)' });
    }
  });
}

export async function resetAll() {
  await db.delete();
  await db.open();
}
