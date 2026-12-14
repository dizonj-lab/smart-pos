/**
 * Backup and sync. Each tablet keeps working offline on its own IndexedDB, and every so often:
 *   1. push: sends records changed since the last push to the sync service on Buddy's;
 *   2. pull: fetches what other tablets of the same outlet changed, and merges it in.
 * Records match across tablets by uid. When both sides changed a record, the newer edit wins.
 * Local ids (item 12, shift 3) differ per tablet, so references travel as uids.
 */
import Dexie from 'dexie';
import { db as defaultDb, DEVICE, markRemote, SYNCED, type PosDb, type SyncedTable } from './db';

export interface SyncConfig { enabled: boolean; url: string; outlet: string; key: string }
export interface SyncStatus { at: number; ok: boolean; pushed: number; pulled: number; error?: string }
export interface Change { table: SyncedTable; uid: string; updatedAt: number; body: any }

export const DEFAULT_SYNC: SyncConfig = { enabled: true, url: '/api', outlet: 'kusinaku-1', key: '' };

const getMeta = async <T,>(d: PosDb, key: string, fallback: T): Promise<T> => ((await d.meta.get(key))?.value as T) ?? fallback;
const setMeta = (d: PosDb, key: string, value: unknown) => d.meta.put({ key, value });

export const getSyncConfig = (d: PosDb = defaultDb) => getMeta(d, 'sync.config', DEFAULT_SYNC).then((c) => ({ ...DEFAULT_SYNC, ...c }));
export const setSyncConfig = async (c: Partial<SyncConfig>, d: PosDb = defaultDb) => setMeta(d, 'sync.config', { ...(await getSyncConfig(d)), ...c });
export const getSyncStatus = (d: PosDb = defaultDb) => getMeta<SyncStatus | null>(d, 'sync.status', null);

// ---- Blob <-> data URL, for Senior/PWD ID photos ----
async function blobToDataUrl(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${b.type || 'application/octet-stream'};base64,${btoa(bin)}`;
}
function dataUrlToBlob(u: string): Blob {
  const [head, b64] = u.split(',');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: head.slice(5).split(';')[0] });
}

// ---- local record <-> wire body ----
async function uidMaps(d: PosDb) {
  const items = new Map<number, string>(), shifts = new Map<number, string>();
  await d.items.each((i) => { items.set(i.id!, i.uid!); });
  await d.shifts.each((s) => { shifts.set(s.id!, s.uid!); });
  return { items, shifts };
}

async function toWire(t: SyncedTable, r: any, m: Awaited<ReturnType<typeof uidMaps>>) {
  const { id: _id, uid: _uid, updatedAt: _u, ...b } = r;
  if (t === 'moves') { b.itemUid = m.items.get(b.itemId); delete b.itemId; }
  if (t === 'sales') {
    b.lines = b.lines.map(({ itemId, ...l }: any) => ({ ...l, itemUid: m.items.get(itemId) }));
    b.shiftUid = b.shiftId !== undefined ? m.shifts.get(b.shiftId) : undefined; delete b.shiftId;
    if (b.discountInfo?.photo instanceof Blob) b.discountInfo = { ...b.discountInfo, photo: await blobToDataUrl(b.discountInfo.photo) };
  }
  if (t === 'menus') {
    b.itemUids = b.itemIds.map((i: number) => m.items.get(i)).filter(Boolean); delete b.itemIds;
    b.carried = Object.fromEntries(Object.entries(b.carried ?? {}).map(([k, v]) => [m.items.get(+k), v]).filter(([k]) => k));
  }
  return b;
}

/** Local id of an item by uid. If it hasn't arrived yet, a hidden placeholder stands in until it does. */
async function itemId(d: PosDb, uid: string): Promise<number> {
  const hit = await d.items.where('uid').equals(uid).first();
  if (hit) return hit.id!;
  return d.items.add({ uid, updatedAt: 0, name: uid.replace(/^item:/, ''), category: 'Other', price: 0, cost: 0, unit: 'pc', warm: false, trackStock: false, active: false });
}

async function fromWire(d: PosDb, t: SyncedTable, b: any) {
  const r = { ...b };
  if (t === 'moves') { r.itemId = await itemId(d, b.itemUid); delete r.itemUid; }
  if (t === 'sales') {
    r.lines = await Promise.all(b.lines.map(async ({ itemUid, ...l }: any) => ({ ...l, itemId: await itemId(d, itemUid) })));
    r.shiftId = b.shiftUid ? (await d.shifts.where('uid').equals(b.shiftUid).first())?.id : undefined; delete r.shiftUid;
    if (typeof b.discountInfo?.photo === 'string') r.discountInfo = { ...b.discountInfo, photo: dataUrlToBlob(b.discountInfo.photo) };
  }
  if (t === 'menus') {
    r.itemIds = await Promise.all((b.itemUids ?? []).map((u: string) => itemId(d, u))); delete r.itemUids;
    const carried: Record<number, number> = {};
    for (const [u, v] of Object.entries(b.carried ?? {})) carried[await itemId(d, u)] = v as number;
    r.carried = carried;
  }
  return r;
}

/** Merges pulled changes. A record is only replaced when the pulled edit is newer than ours. */
export async function applyChanges(changes: Change[], d: PosDb = defaultDb) {
  const order = (c: Change) => SYNCED.indexOf(c.table);
  const sorted = [...changes].filter((c) => SYNCED.includes(c.table)).sort((a, b) => order(a) - order(b));
  let applied = 0;
  await d.transaction('rw', SYNCED.map((t) => d.table(t)), async () => {
    markRemote(Dexie.currentTransaction);
    for (const c of sorted) {
      const table = d.table(c.table);
      const local = await table.where('uid').equals(c.uid).first();
      if (local && (local.updatedAt ?? 0) >= c.updatedAt) continue;
      const rec: any = { ...(await fromWire(d, c.table, c.body)), uid: c.uid, updatedAt: c.updatedAt };
      if (local?.id !== undefined) rec.id = local.id;
      await table.put(rec);
      applied++;
    }
  });
  return applied;
}

/** Records changed since the last push, ready to send. */
export async function collectChanges(d: PosDb = defaultDb) {
  const since = await getMeta<Record<string, number>>(d, 'sync.pushedAt', {});
  const m = await uidMaps(d);
  const changes: Change[] = [];
  const marks: Record<string, number> = { ...since };
  for (const t of SYNCED) {
    // aboveOrEqual: a record saved in the same millisecond as the last push is sent again, which is harmless.
    const rows = await d.table(t).where('updatedAt').aboveOrEqual(since[t] ?? 0).toArray();
    for (const r of rows) {
      changes.push({ table: t, uid: r.uid, updatedAt: r.updatedAt, body: await toWire(t, r, m) });
      marks[t] = Math.max(marks[t] ?? 0, r.updatedAt);
    }
  }
  return { changes, marks };
}

let running: Promise<SyncStatus> | null = null;
const PUSH_BATCH = 100;

/** How many sales on this tablet have not reached the server yet. */
export async function unsentSales(d: PosDb = defaultDb): Promise<number> {
  const since = await getMeta<Record<string, number>>(d, 'sync.pushedAt', {});
  return d.sales.where('updatedAt').above(since.sales ?? 0).count();
}

/** Asks the browser not to clear this tablet's data when storage runs low (Android may otherwise). */
export async function keepDataSafe(): Promise<boolean> {
  try { return (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false; } catch { return false; }
}

/** One push and pull. Safe to call often: overlapping calls share the same run. */
export function syncNow(d: PosDb = defaultDb, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<SyncStatus> {
  running ??= (async () => {
    const cfg = await getSyncConfig(d);
    const base = cfg.url.replace(/\/$/, '');
    const headers: Record<string, string> = { 'content-type': 'application/json', ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}) };
    // Weak Wi-Fi: give up on a call after 30 s rather than hang, so the next round can try again.
    const call = async (path: string, init?: RequestInit) => {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
      const timer = ctl && setTimeout(() => ctl.abort(), 30_000);
      const res = await fetchImpl(base + path, { ...init, headers, signal: ctl?.signal })
        .catch((e) => { throw new Error((e as Error).name === 'AbortError' ? 'The Wi-Fi is too slow right now' : 'No connection to the server'); })
        .finally(() => timer && clearTimeout(timer));
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Server answered ${res.status}`);
      return body;
    };
    let status: SyncStatus = { at: Date.now(), ok: false, pushed: 0, pulled: 0 };
    try {
      const { changes, marks } = await collectChanges(d);
      // Small pieces, and each piece that arrives is remembered, so after days offline on weak Wi-Fi
      // the tablet catches up bit by bit instead of starting over every time the connection drops.
      const done: Record<string, number> = await getMeta(d, 'sync.pushedAt', {});
      for (let i = 0; i < changes.length; i += PUSH_BATCH) {
        const part = changes.slice(i, i + PUSH_BATCH);
        const r = await call('/push', { method: 'POST', body: JSON.stringify({ outlet: cfg.outlet, device: DEVICE, changes: part }) });
        status.pushed += r.stored;
        for (const c of part) done[c.table] = Math.max(done[c.table] ?? 0, c.updatedAt);
        await setMeta(d, 'sync.pushedAt', done);
      }
      await setMeta(d, 'sync.pushedAt', marks);
      let cursor = await getMeta(d, `sync.cursor.${cfg.outlet}`, 0);
      for (;;) {
        const r = await call(`/pull?outlet=${encodeURIComponent(cfg.outlet)}&after=${cursor}`);
        status.pulled += await applyChanges(r.changes, d);
        cursor = r.cursor;
        await setMeta(d, `sync.cursor.${cfg.outlet}`, cursor);
        if (!r.more) break;
      }
      status = { ...status, ok: true };
    } catch (e) {
      status = { ...status, error: (e as Error).message };
    }
    await setMeta(d, 'sync.status', status);
    return status;
  })().finally(() => { running = null; });
  return running;
}

/** Syncs every 20 seconds while sync is on, and right away when the Wi-Fi comes back. */
export function startAutoSync(everyMs = 20_000) {
  const tick = async () => {
    if (!(await getSyncConfig()).enabled || navigator.onLine === false) return;
    await syncNow();
    try { await (await import('./weborders')).ordersTick(); } catch { /* the sync status already shows connection problems */ }
  };
  const t = setInterval(tick, everyMs);
  window.addEventListener('online', tick);
  tick();
  return () => { clearInterval(t); window.removeEventListener('online', tick); };
}
