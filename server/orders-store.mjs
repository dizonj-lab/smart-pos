// Web orders: customers order from their phone, the outlet's tablets pick the orders up.
// The tablets publish a "shop" (tonight's menu with prices and what's left); customers can only
// order what is in it, at its prices. Kept in the same SQLite file as sync.
import { randomBytes } from 'node:crypto';

export const STATUSES = ['new', 'accepted', 'ready', 'done', 'rejected'];
const MAX_LINES = 30, MAX_QTY = 20;

export function openOrders(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS shops (outlet TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, outlet TEXT NOT NULL, code TEXT NOT NULL, token TEXT NOT NULL,
      status TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, seq INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS orders_seq ON orders (outlet, seq);
    INSERT OR IGNORE INTO meta (k, v) VALUES ('oseq', 0);
  `);
  const nextSeq = db.prepare(`UPDATE meta SET v = v + 1 WHERE k = 'oseq' RETURNING v`);
  const putShop = db.prepare(`INSERT INTO shops (outlet, body, updated_at) VALUES (?, ?, ?) ON CONFLICT (outlet) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`);
  const getShopRow = db.prepare(`SELECT body, updated_at FROM shops WHERE outlet = ?`);
  const insert = db.prepare(`INSERT INTO orders (outlet, code, token, status, body, created_at, updated_at, seq) VALUES (?, ?, ?, 'new', ?, ?, ?, ?) RETURNING id`);
  const byId = db.prepare(`SELECT * FROM orders WHERE id = ?`);
  const since = db.prepare(`SELECT * FROM orders WHERE outlet = ? AND seq > ? ORDER BY seq LIMIT 200`);
  const setStatus = db.prepare(`UPDATE orders SET status = ?, body = ?, updated_at = ?, seq = ? WHERE id = ?`);
  const recent = db.prepare(`SELECT COUNT(*) n FROM orders WHERE outlet = ? AND json_extract(body, '$.ip') = ? AND created_at > ?`);

  const row = (r) => r && ({ id: r.id, code: r.code, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at, ...JSON.parse(r.body), ip: undefined });

  function shop(outlet) {
    const r = getShopRow.get(outlet);
    if (!r) return null;
    const s = JSON.parse(r.body);
    // A shop that no tablet has refreshed for 10 minutes is treated as closed (tablets off or offline).
    return { ...s, open: !!s.open && Date.now() - r.updated_at < 10 * 60_000, updatedAt: r.updated_at };
  }

  /** Validates an order against the published shop and stores it. Prices come from the shop, never the phone. */
  function place(outlet, o, ip = '') {
    const s = shop(outlet);
    if (!s) throw new Error('This store does not take online orders');
    if (!s.open) throw new Error('The store is not taking online orders right now');
    const name = String(o.name ?? '').trim().slice(0, 40);
    if (!name) throw new Error('Please enter your name');
    const phone = String(o.phone ?? '').replace(/[^\d+]/g, '').slice(0, 15);
    if (!Array.isArray(o.lines) || !o.lines.length || o.lines.length > MAX_LINES) throw new Error('Your order is empty');
    const pay = o.pay === 'gcash' && s.gcash ? 'gcash' : 'pickup';
    if (ip && recent.get(outlet, ip, Date.now() - 10 * 60_000).n >= 5) throw new Error('Too many orders from this phone. Please wait a few minutes.');
    const byUid = new Map(s.items.map((i) => [i.uid, i]));
    const want = new Map();
    const lines = o.lines.map((l) => {
      const it = byUid.get(l.uid);
      if (!it) throw new Error('Something in your order is no longer on the menu');
      const half = !!l.half && !!it.halfPrice;
      const qty = Math.floor(Number(l.qty));
      if (!(qty >= 1 && qty <= MAX_QTY)) throw new Error('Check the quantities');
      want.set(it.uid, (want.get(it.uid) ?? 0) + qty * (half ? 0.5 : 1));
      return { uid: it.uid, name: half ? `${it.name} · Half` : it.name, price: half ? it.halfPrice : it.price, qty, ...(half ? { half: true } : {}) };
    });
    for (const [uid, n] of want) { const it = byUid.get(uid); if (it.left !== null && it.left !== undefined && n > it.left) throw new Error(`Only ${it.left} ${it.name} left`); }
    const total = lines.reduce((a, l) => a + l.price * l.qty, 0);
    const now = Date.now();
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const token = randomBytes(12).toString('hex');
    const body = { name, phone, pay, note: String(o.note ?? '').trim().slice(0, 140), lines, total, ip };
    const id = insert.get(outlet, code, token, JSON.stringify(body), now, now, nextSeq.get().v).id;
    return { id, code, token, total };
  }

  /** What the customer sees. Needs the token handed out when the order was placed. */
  function status(id, token) {
    const r = byId.get(Number(id));
    if (!r || r.token !== token) return null;
    const o = row(r);
    return { id: o.id, code: o.code, status: o.status, lines: o.lines, total: o.total, pay: o.pay, reason: o.reason, readyAt: o.readyAt, saleNo: o.saleNo, name: o.name };
  }

  const list = (outlet, after = 0) => {
    const rows = since.all(outlet, after);
    return { orders: rows.map(row), cursor: rows.length ? rows[rows.length - 1].seq : after };
  };

  /** A tablet moves an order along: accepted, ready, done or rejected (with a reason). */
  function update(outlet, id, patch) {
    const r = byId.get(Number(id));
    if (!r || r.outlet !== outlet) throw new Error('Order not found');
    if (!STATUSES.includes(patch.status)) throw new Error('Bad status');
    const body = JSON.parse(r.body);
    if (patch.reason) body.reason = String(patch.reason).slice(0, 140);
    if (patch.saleNo !== undefined) body.saleNo = patch.saleNo;
    if (patch.by) body.by = String(patch.by).slice(0, 40);
    if (patch.status === 'ready') body.readyAt = Date.now();
    setStatus.run(patch.status, JSON.stringify(body), Date.now(), nextSeq.get().v, r.id);
    return row(byId.get(r.id));
  }

  return { publish: (outlet, s) => putShop.run(outlet, JSON.stringify(s), Date.now()), shop, place, status, list, update };
}
