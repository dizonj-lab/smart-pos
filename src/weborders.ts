/**
 * Web ordering, tablet side. Customers order at <app address>/?order=<outlet code>. Every sync tick a tablet:
 *   1. publishes the "shop": tonight's menu with prices, photos and what's left, and whether orders are open;
 *   2. fetches new and changed web orders into its local copy (db.weborders).
 * Staff then accept, ring up, mark ready and hand over each order from the Register.
 */
import { db as defaultDb, getMenu, getSettings, onHandAll, today, type PosDb, type WebOrder } from './db';
import { servingText } from './photo';
import { getSyncConfig } from './sync';

export interface ShopItem { uid: string; name: string; category: string; price: number; halfPrice?: number; photo?: string; serving?: string; left: number | null }
export interface Shop { outlet: string; open: boolean; gcash: boolean; qrImage?: string; qrHeading?: string; qrNote?: string; hours?: string; items: ShopItem[] }

/** What customers see. Orders are open only when web orders are on and a drawer is open. */
export async function buildShop(d: PosDb = defaultDb): Promise<Shop> {
  const s = await getSettings();
  const day = await today();
  const menu = await getMenu(day);
  const stock = await onHandAll();
  const all = await d.items.filter((i) => i.active).toArray();
  const items = all.filter((i) => !menu || menu.itemIds.includes(i.id!)).map((i): ShopItem => {
    const left = i.trackStock ? Math.max(0, stock.get(i.id!) ?? 0) : null;
    return { uid: i.uid!, name: i.name, category: i.category, price: i.price, ...(i.halfPrice ? { halfPrice: i.halfPrice } : {}), ...(i.photo ? { photo: i.photo } : {}), ...(servingText(i) ? { serving: servingText(i) } : {}), left };
  }).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const drawerOpen = (await d.shifts.filter((x) => !x.closedAt).count()) > 0;
  return { outlet: s.outlet, open: !!s.webOrders && drawerOpen, gcash: !!s.qrImage, qrImage: s.qrImage, qrHeading: s.qrHeading, qrNote: s.qrNote, items };
}

/** The customers' link for this outlet. */
export const orderLink = (outlet: string, origin = location.origin) => `${origin}/?order=${encodeURIComponent(outlet)}`;

let lastShop = '', lastShopAt = 0;

/** Publishes the shop (when it changed, or every 5 minutes so it stays "open") and pulls orders. */
export async function ordersTick(d: PosDb = defaultDb, fetchImpl: typeof fetch = (...a) => fetch(...a)) {
  const cfg = await getSyncConfig(d);
  const s = await getSettings();
  const base = cfg.url.replace(/\/$/, '');
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}) };
  const shop = await buildShop(d);
  const json = cfg.outlet + '\n' + JSON.stringify(shop); // a new outlet code publishes right away
  // Publish while orders are on, and once more after they're turned off so the link shows "closed".
  if ((s.webOrders || lastShop) && (json !== lastShop || Date.now() - lastShopAt > 5 * 60_000)) {
    const r = await fetchImpl(`${base}/shop`, { method: 'POST', headers, body: JSON.stringify({ outlet: cfg.outlet, shop }) });
    if (r.ok) { lastShop = s.webOrders ? json : ''; lastShopAt = Date.now(); }
  }
  const key = `orders.cursor.${cfg.outlet}`;
  const after = ((await d.meta.get(key))?.value as number) ?? 0;
  const r = await fetchImpl(`${base}/orders?outlet=${encodeURIComponent(cfg.outlet)}&after=${after}`, { headers });
  if (!r.ok) return 0;
  const { orders, cursor } = (await r.json()) as { orders: WebOrder[]; cursor: number };
  if (orders.length) await d.weborders.bulkPut(orders);
  await d.meta.put({ key, value: cursor });
  return orders.length;
}

/** Moves an order along on the server, then in the local copy. */
export async function updateOrder(id: number, patch: { status: WebOrder['status']; reason?: string; saleNo?: number | string; by?: string }, d: PosDb = defaultDb, fetchImpl: typeof fetch = (...a) => fetch(...a)) {
  const cfg = await getSyncConfig(d);
  const r = await fetchImpl(`${cfg.url.replace(/\/$/, '')}/orders/update`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}) },
    body: JSON.stringify({ outlet: cfg.outlet, id, ...patch }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || 'Could not reach the server. Check the Wi-Fi.');
  await d.weborders.put(body as WebOrder);
  return body as WebOrder;
}

/** Orders still needing staff, oldest first. */
export const activeOrders = (d: PosDb = defaultDb) => d.weborders.where('status').anyOf('new', 'accepted', 'ready').sortBy('createdAt');

/** A short chime for a new order. */
export function chime() {
  try {
    const ctx = new AudioContext();
    [880, 1175].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.start(t); o.stop(t + 0.4);
    });
  } catch { /* no sound on this device */ }
}

/** After the cashier rings up a web order: records the sale number, and accepts the order if it was still new. */
export async function linkSale(o: WebOrder, saleNo: number | string, by?: string, d: PosDb = defaultDb, fetchImpl?: typeof fetch) {
  return updateOrder(o.id, { status: o.status === 'new' ? 'accepted' : o.status, saleNo, by }, d, fetchImpl);
}
