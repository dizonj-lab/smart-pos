import { createUser, roleName } from './auth';
import { db, getSettings, type Role } from './db';
import { tidy } from './importUtak';
import { applyUtakInventory, type InventoryImportResult } from './inventoryImport';
import { applyUtakSales, parseCsv, type SalesImportResult } from './salesImport';

/**
 * Settings > Data migration: one place to bring in CSV files from utak (or a spreadsheet).
 * Several files can be chosen at once; each is recognised by its columns and loaded in an order that
 * lets later files link to earlier ones: items first, then staff, then sales.
 */

export type CsvKind = 'items' | 'staff' | 'sales-details' | 'sales' | 'unknown';
export const KIND_LABEL: Record<CsvKind, string> = {
  items: 'utak items and inventory',
  staff: 'Staff list',
  'sales-details': 'utak sales, with items (Transactions Details)',
  sales: 'utak sales, totals only (Transactions)',
  unknown: 'Not recognised',
};

const headOf = (text: string) => (parseCsv(text.slice(0, 4000))[0] ?? []).map((h) => h.trim().toLowerCase());

/** Which kind of file this is, from its header row. */
export function detectCsv(text: string): CsvKind {
  const h = headOf(text);
  const has = (n: string) => h.includes(n);
  if (has('transaction id') && has('item')) return 'sales-details';
  if (has('transaction id') && has('total')) return 'sales';
  if (has('category') && has('item') && has('price')) return 'items';
  if (STAFF_NAME.some(has) || (has('first name') && has('last name'))) return 'staff';
  return 'unknown';
}

const STAFF_NAME = ['name', 'full name', 'employee', 'employee name', 'staff', 'staff name', 'cashier'];
const STAFF_ROLE = ['role', 'position', 'job', 'job title', 'group', 'designation', 'access'];
const STAFF_PIN = ['pin', 'passcode', 'pin code'];
const STAFF_ACTIVE = ['active', 'status'];

/** A spreadsheet job title -> one of our groups. Custom groups match by name. */
export function roleFrom(text: string, groups: { id: string; name: string }[] = []): Role {
  const t = text.trim().toLowerCase();
  const g = groups.find((x) => x.name.trim().toLowerCase() === t);
  if (g) return g.id;
  if (/supervis|manager|admin|owner|lead|head/.test(t)) return 'supervisor';
  if (/chef|cook|kitchen|prep|commissary/.test(t)) return 'kitchen';
  if (/audit|iqor/.test(t)) return 'auditor';
  return 'cashier';
}

export interface StaffImportResult {
  added: { name: string; role: string; pinSet: boolean }[];
  existing: string[]; // already in Settings (same name): left as they are
  inactive: string[]; // marked inactive or resigned in the file: not added
  skipped: number; // rows without a name
  defaultPin: string; // PIN given to people the file has no PIN for
}

/**
 * Adds staff from a CSV with a name column and, optionally, role/position, PIN and active/status columns.
 * People already in Settings are left alone, so loading the file again adds nobody twice.
 */
export async function importStaff(csv: string, defaultPin = '123456'): Promise<StaffImportResult> {
  const rows = parseCsv(csv);
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const find = (names: string[]) => names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;
  const iName = find(STAFF_NAME), iFirst = head.indexOf('first name'), iLast = head.indexOf('last name');
  const iRole = find(STAFF_ROLE), iPin = find(STAFF_PIN), iActive = find(STAFF_ACTIVE);
  if (iName < 0 && iFirst < 0) throw new Error('A staff file needs a Name column (or First name and Last name)');
  const s = await getSettings();
  const res: StaffImportResult = { added: [], existing: [], inactive: [], skipped: 0, defaultPin };
  const have = new Set((await db.users.toArray()).filter((u) => u.active).map((u) => u.name.trim().toLowerCase()));
  for (const c of rows.slice(1)) {
    const name = tidy(iName >= 0 ? c[iName] ?? '' : `${c[iFirst] ?? ''} ${iLast >= 0 ? c[iLast] ?? '' : ''}`);
    if (!name) { res.skipped++; continue; }
    if (have.has(name.toLowerCase())) { res.existing.push(name); continue; }
    const active = iActive >= 0 ? (c[iActive] ?? '').trim().toLowerCase() : '';
    if (/^(false|no|0|inactive|resigned|terminated|separated|disabled)$/.test(active)) { res.inactive.push(name); continue; }
    const role = roleFrom(iRole >= 0 ? c[iRole] ?? '' : '', s.groups ?? []);
    const pin = iPin >= 0 ? (c[iPin] ?? '').trim() : '';
    const pinSet = /^\d{6}$/.test(pin);
    await createUser(name, role, pinSet ? pin : defaultPin);
    have.add(name.toLowerCase());
    res.added.push({ name, role: roleName(role), pinSet });
  }
  return res;
}

export const STAFF_TEMPLATE = 'Name,Role,PIN\nJuan Dela Cruz,Cashier,\nMaria Santos,Supervisor,\nPedro Reyes,Chef,\n';

export interface MigrationFile { name: string; text: string }
export interface MigrationResult {
  files: { name: string; kind: CsvKind; error?: string }[];
  items?: InventoryImportResult;
  staff?: StaffImportResult;
  sales?: SalesImportResult;
}

/** Loads every recognised file: items, then staff, then all sales files together. */
export async function runMigration(files: MigrationFile[], onProgress?: (text: string) => void): Promise<MigrationResult> {
  const tagged = files.map((f) => ({ ...f, kind: detectCsv(f.text) }));
  const res: MigrationResult = { files: tagged.map(({ name, kind }) => ({ name, kind })) };
  const fail = (name: string, e: unknown) => { const f = res.files.find((x) => x.name === name); if (f) f.error = (e as Error).message; };
  for (const f of tagged.filter((x) => x.kind === 'items')) {
    onProgress?.(`Loading items from ${f.name}…`);
    try {
      const r = await applyUtakInventory(f.text);
      const p = res.items;
      res.items = p ? { added: p.added + r.added, updated: p.updated + r.updated, counted: p.counted + r.counted, zeroed: p.zeroed + r.zeroed, skipped: p.skipped + r.skipped } : r;
    } catch (e) { fail(f.name, e); }
  }
  for (const f of tagged.filter((x) => x.kind === 'staff')) {
    onProgress?.(`Adding staff from ${f.name}…`);
    try {
      const r = await importStaff(f.text);
      const p = res.staff;
      res.staff = p ? { ...p, added: [...p.added, ...r.added], existing: [...p.existing, ...r.existing], inactive: [...p.inactive, ...r.inactive], skipped: p.skipped + r.skipped } : r;
    } catch (e) { fail(f.name, e); }
  }
  const sales = tagged.filter((x) => x.kind === 'sales' || x.kind === 'sales-details');
  if (sales.length) {
    onProgress?.('Reading sales…');
    try {
      res.sales = await applyUtakSales(sales.map((f) => f.text), (done, total) => onProgress?.(`Saving sales: ${done.toLocaleString()} of ${total.toLocaleString()}…`));
    } catch (e) { for (const f of sales) fail(f.name, e); }
  }
  return res;
}
