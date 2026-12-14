/**
 * A backup file of everything on this tablet, to keep somewhere other than Buddy's (Google Drive, email, a USB
 * stick). Buddy's sync service keeps its own copies every 6 hours, but those sit on the same box: if that box
 * dies, this file is what brings the outlet back.
 *
 * Restoring replaces everything on this tablet with the file, ids included, so links between records stay right.
 * The other tablets then catch up through sync as usual.
 */
import { db as defaultDb, markRemote, type PosDb } from './db';

export const BACKUP_KIND = 'smart-pos-backup';
const LAST_KEY = 'smartpos.lastBackup';

export interface BackupFile { kind: typeof BACKUP_KIND; version: number; at: number; outlet: string; tables: Record<string, any[]> }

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

/** Blobs (Senior/PWD ID photos) become {$blob: dataUrl} so they survive JSON. */
async function pack(v: any): Promise<any> {
  if (v instanceof Blob) return { $blob: await blobToDataUrl(v) };
  if (Array.isArray(v)) return Promise.all(v.map(pack));
  if (v && typeof v === 'object') {
    const out: any = {};
    for (const [k, x] of Object.entries(v)) out[k] = await pack(x);
    return out;
  }
  return v;
}
function unpack(v: any): any {
  if (Array.isArray(v)) return v.map(unpack);
  if (v && typeof v === 'object') {
    if (typeof v.$blob === 'string' && Object.keys(v).length === 1) return dataUrlToBlob(v.$blob);
    const out: any = {};
    for (const [k, x] of Object.entries(v)) out[k] = unpack(x);
    return out;
  }
  return v;
}

export async function makeBackup(d: PosDb = defaultDb): Promise<BackupFile> {
  const tables: Record<string, any[]> = {};
  for (const t of d.tables) tables[t.name] = await pack(await t.toArray());
  const s = tables.settings?.find((r) => r.key === 'main');
  return { kind: BACKUP_KIND, version: d.verno, at: Date.now(), outlet: s?.outlet ?? '', tables };
}

export function readBackup(text: string): BackupFile {
  let f: any;
  try { f = JSON.parse(text); } catch { throw new Error('That file is not a Smart-PoS backup'); }
  if (f?.kind !== BACKUP_KIND || !f.tables) throw new Error('That file is not a Smart-PoS backup');
  return f;
}

/** Counts people care about, shown before a restore. */
export function backupSummary(f: BackupFile) {
  const n = (t: string) => f.tables[t]?.length ?? 0;
  return { at: f.at, outlet: f.outlet, sales: n('sales'), items: n('items'), staff: n('users') };
}

/** Replaces everything on this tablet with the file. */
export async function restoreBackup(f: BackupFile, d: PosDb = defaultDb) {
  if (f.version > d.verno) throw new Error('This backup is from a newer version of the app. Update this tablet first.');
  const tables = d.tables.filter((t) => f.tables[t.name]);
  await d.transaction('rw', tables, async (tx) => {
    markRemote(tx); // keep each record's own updatedAt and who-did-it
    for (const t of tables) {
      await t.clear();
      await t.bulkAdd(unpack(f.tables[t.name]));
    }
  });
}

export const backupFileName = (f: BackupFile) => {
  const d = new Date(f.at);
  const p = (x: number) => String(x).padStart(2, '0');
  const slug = (f.outlet || 'outlet').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `smart-pos-${slug}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
};

/** Shares the file (Android: Drive, Gmail…) where the browser can; otherwise downloads it. */
export async function saveBackupFile(d: PosDb = defaultDb): Promise<'shared' | 'downloaded'> {
  const f = await makeBackup(d);
  const file = new File([JSON.stringify(f)], backupFileName(f), { type: 'application/json' });
  let how: 'shared' | 'downloaded' = 'downloaded';
  const nav = navigator as any;
  if (nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title: file.name }); how = 'shared'; }
    catch (e) { if ((e as Error).name === 'AbortError') throw new Error('Backup not saved'); how = download(file); }
  } else how = download(file);
  try { localStorage.setItem(LAST_KEY, String(f.at)); } catch { /* ignore */ }
  return how;
}
function download(file: File): 'downloaded' {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
export const lastBackupAt = (): number | null => { try { const v = localStorage.getItem(LAST_KEY); return v ? +v : null; } catch { return null; } };
