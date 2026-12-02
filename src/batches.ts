/**
 * Deliveries from the central kitchen, and what is left at the end of the business day.
 *
 * Every delivery is a batch: a stock-in move that also carries its weight, when it was cooked and who brought it.
 * Batches come at any time (7 PM, 11 PM, a 1:30 AM top-up), and availability is simply all of them added up,
 * minus sales and waste. Sales take the oldest food first, so what is left is the newest batches; that tells
 * each tray's age for the 4-hour refresh rule.
 *
 * At the end of Day shift (12 PM) the cashier logs the leftovers: portions, weight, state and what happens to them.
 * A count lower than expected shows up in the Loss check. Fresh food carried over stays in stock for tonight.
 */
import { db, getActor, getSettings, onHand, today, type Dispatch, type Item, type StockMove } from './db';
import { businessDayOf } from './money';
import { businessHours, DEFAULT_SHIFTS } from './shifts';

export const REFRESH_MS = 4 * 3_600_000; // warm meals: refresh after 4 hours on display
export const DEFAULT_LEAD_MIN = 60; // how long the kitchen needs to cook and send the next batch

export interface BatchInfo { grams?: number; cookedAt?: number; from?: string; tempC?: number }
export type LeftoverState = 'fresh' | 'spoiled' | 'expired' | 'damaged';
export type LeftoverAction = 'carry' | 'staff' | 'donate' | 'discard';
export interface LeftoverInfo { grams?: number; state: LeftoverState; action: LeftoverAction; reason?: string; expected: number; photo?: string }

export const STATES: [LeftoverState, string][] = [['fresh', 'Fresh'], ['spoiled', 'Spoiled'], ['expired', 'Too old'], ['damaged', 'Damaged']];
export const ACTIONS: [LeftoverAction, string][] = [['carry', 'Chill, sell tonight'], ['staff', 'Staff meal'], ['donate', 'Donate'], ['discard', 'Throw away']];

/** Checks the portions against the weight and the dish's standard serving. More than 10% off is flagged. */
export function weightCheck(portions: number, grams: number | undefined, servingSize: number | undefined): { expected: number; note: string } | null {
  if (!grams || !servingSize || portions <= 0) return null;
  const expected = grams / servingSize;
  const off = (portions - expected) / expected;
  if (Math.abs(off) <= 0.1) return null;
  const e = Math.floor(expected);
  return { expected: e, note: off > 0 ? `Portions look small: ${(grams / 1000).toFixed(1)} kg makes about ${e} portions of ${servingSize} g, not ${portions}.` : `Portions look big: ${(grams / 1000).toFixed(1)} kg should make about ${e} portions of ${servingSize} g, not ${portions}.` };
}

/** Records a delivery. Returns the weight warning, if any; the batch is saved either way. */
export async function recordDelivery(item: Item, d: { portions: number; grams?: number; cookedAt?: number; from?: string; tempC?: number; comment?: string }) {
  if (!Number.isInteger(d.portions) || d.portions <= 0) throw new Error('Portions must be a whole number above zero');
  if (d.grams !== undefined && (!(d.grams > 0) || d.grams > 200_000)) throw new Error('Check the weight');
  const now = Date.now();
  if (d.cookedAt && d.cookedAt > now + 5 * 60_000) throw new Error('The cooked time is in the future');
  const batch: BatchInfo = {};
  if (d.grams) batch.grams = Math.round(d.grams);
  if (d.cookedAt) batch.cookedAt = d.cookedAt;
  if (d.from?.trim()) batch.from = d.from.trim();
  if (d.tempC !== undefined && Number.isFinite(d.tempC)) batch.tempC = d.tempC;
  const warn = weightCheck(d.portions, d.grams, item.servingSize);
  await db.moves.add({ itemId: item.id!, type: 'in', qty: d.portions, at: now, day: await today(), note: 'Delivery' + (warn ? ' · ' + warn.note : '') + (d.comment?.trim() ? ' · Note: ' + d.comment.trim() : ''), batch });
  return warn;
}

export const isDelivery = (m: StockMove) => m.type === 'in' && !!m.batch;

export interface Tray { at: number; cookedAt: number; portions: number; left: number; refreshBy: number; from?: string; grams?: number; tempC?: number; carried?: boolean }

/**
 * What is left of each batch, oldest food sold first: the newest batches are the ones still full.
 * Stock that was there before tonight's first delivery shows as one "earlier" tray.
 */
export function traysOf(deliveries: StockMove[], left: number): Tray[] {
  const sorted = [...deliveries].sort((a, b) => a.at - b.at);
  let rest = Math.max(0, left);
  const out: Tray[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const m = sorted[i];
    const take = Math.min(rest, m.qty);
    rest -= take;
    const cookedAt = m.batch?.cookedAt ?? m.at;
    out.unshift({ at: m.at, cookedAt, portions: m.qty, left: take, refreshBy: cookedAt + REFRESH_MS, from: m.batch?.from, grams: m.batch?.grams, tempC: m.batch?.tempC });
  }
  if (rest > 0) {
    const first = sorted[0]?.at ?? Date.now();
    out.unshift({ at: first, cookedAt: first, portions: rest, left: rest, refreshBy: first, carried: true });
  }
  return out;
}

export type Freshness = 'ok' | 'soon' | 'due';
/** Due: past 4 hours. Soon: within 45 minutes of it. Carried-over food must be reheated before it sells. */
export function freshness(t: Tray, now: number): Freshness {
  if (t.left <= 0) return 'ok';
  if (t.carried || now >= t.refreshBy) return 'due';
  return now >= t.refreshBy - 45 * 60_000 ? 'soon' : 'ok';
}

/** Tonight's deliveries per dish, for the Kitchen page. */
export async function deliveriesByItem(day: string) {
  const moves = (await db.moves.where('day').equals(day).toArray()).filter(isDelivery);
  const map = new Map<number, StockMove[]>();
  for (const m of moves) map.set(m.itemId, [...(map.get(m.itemId) ?? []), m]);
  return map;
}

/** The business day a leftover log belongs to: at 12 PM that is the night that just ended, not the coming one. */
export async function leftoverDay(now = Date.now()) {
  const s = await getSettings();
  const { startHour, closeHour } = businessHours(s.shifts ?? DEFAULT_SHIFTS, s.dayStartsWith);
  return businessDayOf(new Date(now - 6 * 3_600_000), startHour, closeHour);
}

export interface LeftoverEntry { itemId: number; counted: number; grams?: number; state: LeftoverState; action: LeftoverAction; reason?: string; photo?: string }

/**
 * Saves the leftover log. For each dish: a count (a shortfall shows in the Loss check), then, unless fresh food
 * is carried over to tonight, the leftovers go out as waste with what was done with them.
 */
export async function recordLeftovers(entries: LeftoverEntry[], day?: string) {
  const d = day ?? (await leftoverDay());
  const out: { itemId: number; expected: number; counted: number; gap: number }[] = [];
  for (const e of entries) {
    if (!Number.isInteger(e.counted) || e.counted < 0) throw new Error('Portions must be a whole number, zero or more');
    if (e.state !== 'fresh' && e.action !== 'discard' && e.counted > 0) throw new Error('Food that is not fresh can only be thrown away');
    if (e.state !== 'fresh' && !e.reason?.trim() && e.counted > 0) throw new Error('Say what is wrong with it');
  }
  await db.transaction('rw', db.moves, async () => {
    for (const e of entries) {
      const expected = Math.max(0, await onHand(e.itemId));
      const info: LeftoverInfo = { state: e.state, action: e.action, expected, ...(e.grams ? { grams: Math.round(e.grams) } : {}), ...(e.reason?.trim() ? { reason: e.reason.trim() } : {}), ...(e.photo ? { photo: e.photo } : {}) };
      const now = Date.now();
      const cur = await onHand(e.itemId);
      await db.moves.add({ itemId: e.itemId, type: 'count', qty: e.counted - cur, at: now, day: d, note: 'Leftover count', leftover: info });
      if (e.counted > 0 && e.action !== 'carry') {
        const label = ACTIONS.find(([k]) => k === e.action)![1];
        const why = e.state === 'fresh' ? label : `${STATES.find(([k]) => k === e.state)![1]}: ${e.reason?.trim()}`;
        await db.moves.add({ itemId: e.itemId, type: 'waste', qty: -e.counted, at: now + 1, day: d, note: `Leftover · ${why}`, leftover: info });
      }
      out.push({ itemId: e.itemId, expected, counted: e.counted, gap: e.counted - expected });
    }
  });
  return out;
}

/** The leftover log already saved for a day, newest entry per dish. */
export async function leftoversOf(day: string) {
  const moves = (await db.moves.where('day').equals(day).toArray()).filter((m) => m.type === 'count' && m.leftover);
  const map = new Map<number, StockMove>();
  for (const m of moves.sort((a, b) => a.at - b.at)) map.set(m.itemId, m);
  return [...map.values()];
}

// ---------- Deliveries the kitchen sends ahead ----------
// The chef presses Send with the dishes, portions and weights; the register shows a red badge with the number
// of dishes coming. When it arrives the cashier accepts each dish (it goes into stock as a delivery batch,
// with an optional comment) or turns it away with a reason.

export async function sendDispatch(d: { from: string; cookedAt?: number; tempC?: number; lines: { item: Item; portions: number; grams?: number }[] }) {
  if (!d.from.trim()) throw new Error('Pick who brings it');
  const lines = d.lines.filter((l) => l.portions > 0);
  if (!lines.length) throw new Error('Add at least one dish with its portions');
  for (const l of lines) {
    if (!Number.isInteger(l.portions)) throw new Error(`Portions of ${l.item.name} must be a whole number`);
    if (l.grams !== undefined && (!(l.grams > 0) || l.grams > 200_000)) throw new Error(`Check the weight of ${l.item.name}`);
  }
  const rec: Dispatch = {
    at: Date.now(), day: await today(), from: d.from.trim(), sentBy: getActor()?.name, status: 'open',
    ...(d.cookedAt ? { cookedAt: d.cookedAt } : {}), ...(d.tempC !== undefined && Number.isFinite(d.tempC) ? { tempC: d.tempC } : {}),
    lines: lines.map((l) => ({ itemUid: l.item.uid ?? 'item:' + l.item.name, name: l.item.name, portions: l.portions, ...(l.grams ? { grams: Math.round(l.grams) } : {}), state: 'pending' as const })),
  };
  rec.id = await db.dispatches.add(rec);
  return rec;
}

/** Deliveries with dishes still waiting at the counter, oldest first. */
export async function openDispatches() {
  return (await db.dispatches.where('status').equals('open').toArray()).sort((a, b) => a.at - b.at);
}
export const pendingCount = (list: Dispatch[]) => list.reduce((n, d) => n + d.lines.filter((l) => l.state === 'pending').length, 0);

/** Accepts or turns away one dish. Accepting adds it to stock as a delivery batch. Returns the weight warning, if any. */
export async function decideLine(dispatchId: number, index: number, accept: boolean, text = '') {
  if (!accept && !text.trim()) throw new Error('Type why it is turned away');
  return db.transaction('rw', [db.dispatches, db.items, db.moves, db.settings], async () => {
    const d = await db.dispatches.get(dispatchId);
    const line = d?.lines[index];
    if (!d || !line) throw new Error('Delivery not found');
    if (line.state !== 'pending') throw new Error(`${line.name} was already ${line.state}`);
    let warn: ReturnType<typeof weightCheck> = null;
    if (accept) {
      const item = await db.items.where('uid').equals(line.itemUid).first();
      if (!item) throw new Error(`${line.name} is not in this tablet's items yet. Sync, then try again.`);
      warn = await recordDelivery(item, { portions: line.portions, grams: line.grams, cookedAt: d.cookedAt, from: d.from, tempC: d.tempC, comment: text });
    }
    const lines = d.lines.map((l, i) => (i === index ? { ...l, state: accept ? 'accepted' as const : 'denied' as const, ...(text.trim() ? (accept ? { comment: text.trim() } : { reason: text.trim() }) : {}), decidedBy: getActor()?.name, decidedAt: Date.now() } : l));
    await db.dispatches.update(dispatchId, { lines, status: lines.some((l) => l.state === 'pending') ? 'open' : 'closed' });
    return warn;
  });
}
