// Storage for the sync service: one SQLite file. Every record a tablet sends is kept as JSON,
// keyed by outlet, table and uid. The newest edit wins (by updatedAt). Each write gets a new
// sequence number, so a tablet can ask for "everything after N".
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { openOrders } from './orders-store.mjs';

// Loaded with require: Vite (used by the tests) does not know node:sqlite yet and fails on a static import.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

export const TABLES = ['settings', 'users', 'items', 'shifts', 'menus', 'sales', 'moves', 'attendance', 'roster', 'fixes'];

export function openStore(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS docs (
      outlet TEXT NOT NULL, tbl TEXT NOT NULL, uid TEXT NOT NULL,
      updated_at INTEGER NOT NULL, device TEXT, body TEXT NOT NULL, seq INTEGER NOT NULL,
      PRIMARY KEY (outlet, tbl, uid)
    );
    CREATE INDEX IF NOT EXISTS docs_seq ON docs (outlet, seq);
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
    INSERT OR IGNORE INTO meta (k, v) VALUES ('seq', 0);
  `);
  const nextSeq = db.prepare(`UPDATE meta SET v = v + 1 WHERE k = 'seq' RETURNING v`);
  const current = db.prepare(`SELECT updated_at FROM docs WHERE outlet = ? AND tbl = ? AND uid = ?`);
  const upsert = db.prepare(`
    INSERT INTO docs (outlet, tbl, uid, updated_at, device, body, seq) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (outlet, tbl, uid) DO UPDATE SET updated_at = excluded.updated_at, device = excluded.device, body = excluded.body, seq = excluded.seq`);
  const since = db.prepare(`SELECT tbl, uid, updated_at, device, body, seq FROM docs WHERE outlet = ? AND seq > ? ORDER BY seq LIMIT ?`);
  const counts = db.prepare(`SELECT tbl, COUNT(*) n FROM docs WHERE outlet = ? GROUP BY tbl`);

  /** Saves changes from one tablet. Older edits than what is stored are ignored. Returns how many were stored. */
  function push(outlet, device, changes) {
    let stored = 0;
    db.exec('BEGIN');
    try {
      for (const c of changes) {
        if (!TABLES.includes(c.table) || typeof c.uid !== 'string' || !c.uid || !Number.isFinite(c.updatedAt)) throw new Error('Bad change: ' + JSON.stringify(c).slice(0, 120));
        const cur = current.get(outlet, c.table, c.uid);
        if (cur && cur.updated_at >= c.updatedAt) continue;
        const seq = nextSeq.get().v;
        upsert.run(outlet, c.table, c.uid, c.updatedAt, device ?? null, JSON.stringify(c.body ?? {}), seq);
        stored++;
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return stored;
  }

  /** Everything this outlet stored after the given sequence number, oldest first. */
  function pull(outlet, after = 0, limit = 1000) {
    const rows = since.all(outlet, after, limit + 1);
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    return {
      changes: page.map((r) => ({ table: r.tbl, uid: r.uid, updatedAt: r.updated_at, device: r.device, body: JSON.parse(r.body) })),
      cursor: page.length ? page[page.length - 1].seq : after,
      more,
    };
  }

  const stats = (outlet) => Object.fromEntries(counts.all(outlet).map((r) => [r.tbl, r.n]));

  /** Writes a consistent copy of the database and keeps the newest `keep` copies. */
  function backup(dir, keep = 14) {
    mkdirSync(dir, { recursive: true });
    const name = `smart-pos-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`;
    db.exec(`VACUUM INTO '${join(dir, name).replace(/'/g, "''")}'`);
    const old = readdirSync(dir).filter((f) => f.startsWith('smart-pos-') && f.endsWith('.sqlite')).sort().slice(0, -keep);
    for (const f of old) rmSync(join(dir, f));
    return name;
  }

  return { push, pull, stats, backup, orders: openOrders(db), close: () => db.close() };
}
