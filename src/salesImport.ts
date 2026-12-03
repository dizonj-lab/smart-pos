import { db, getSettings, type Item, type PayMethod, type Sale } from './db';
import { cents, tidy } from './importUtak';
import { businessDayOf, vatRateOf, type Line } from './money';
import { businessHours, DEFAULT_SHIFTS } from './shifts';

/**
 * utak.io sales history. Two exports are understood:
 *  - "Transactions Details": one row per item sold (Item, Option, Quantity, Gross and Discounted Price, Cashier ...).
 *  - "Transactions": one row per sale (Total, Cashier, Payment Type), with no items. Used only for sales that
 *    have no details, such as the days after the last details export.
 * Each utak transaction becomes one sale here, keyed by its transaction id, so loading a file twice adds nothing.
 * Imported sales do not touch stock: the counts were set from utak's inventory, and old sales would push them below zero.
 */

/** Parses a whole CSV text, honouring quotes, including line breaks inside quoted notes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur);
  if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
/** "31 Jul 2026" + "11:55pm" -> epoch ms on this tablet's clock (the outlet's local time). */
export function utakTime(date: string, time: string): number {
  const d = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/.exec(date.trim());
  const t = /^(\d{1,2}):(\d{2})\s*(am|pm)$/i.exec(time.trim());
  if (!d || !t || MONTHS[d[2].toLowerCase()] === undefined) return NaN;
  let h = +t[1] % 12;
  if (t[3].toLowerCase() === 'pm') h += 12;
  return new Date(+d[3], MONTHS[d[2].toLowerCase()], +d[1], h, +t[2]).getTime();
}

/** Same naming as the utak Items import: "Pork Adobo · Combo"; the spellings of Ala Carte become one. */
export function utakItemName(item: string, option: string): string {
  const base = tidy(item);
  const opt = tidy(option).replace(/^(ala\s*car(te?)?|alarte)$/i, 'Ala Carte');
  return opt && opt.toLowerCase() !== base.toLowerCase() ? `${base} · ${opt}` : base;
}

export interface UtakLine { name: string; category: string; qty: number; unit: number; gross: number; net: number; vat: number; cost: number; refunded: boolean; reason?: string }
export interface UtakTx {
  tx: string; receipt: string; at: number; cashier: string; payment: string;
  total: number; cost: number; note?: string;
  lines?: UtakLine[]; // missing for a "Transactions" (header only) export
}

/** Reads one utak export (details or header) into transactions. Throws when the file is neither. */
export function parseUtakSales(csv: string): { kind: 'details' | 'header'; txs: UtakTx[]; badRows: number } {
  const rows = parseCsv(csv);
  if (!rows.length) throw new Error('The file is empty');
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (n: string) => head.indexOf(n);
  const iTx = col('transaction id'), iDate = col('date'), iTime = col('time'), iRec = col('receipt no.'), iCash = col('cashier'), iPay = col('payment type'), iTotal = col('total');
  if (iTx < 0 || iDate < 0 || iTime < 0 || iTotal < 0) throw new Error('This does not look like a utak Transactions export (needs Date, Time, Transaction ID and Total)');
  const iItem = col('item');
  const kind = iItem >= 0 ? 'details' : 'header';
  const iOpt = col('option'), iCat = col('category'), iQty = col('quantity'), iUnit = col('price per unit'), iGross = col('gross price'), iNet = col('discounted price'),
    iVat = col('inclusive vat'), iCost = col('cost'), iTCost = kind === 'details' ? col('total cost') : col('cost'), iRef = col('refunded'), iRefWhy = col('refund reason'),
    iNote = col('note') >= 0 ? col('note') : col('notes');
  const byTx = new Map<string, UtakTx>();
  let badRows = 0;
  for (const c of rows.slice(1)) {
    const id = (c[iTx] ?? '').trim();
    const at = utakTime(c[iDate] ?? '', c[iTime] ?? '');
    if (!id || !Number.isFinite(at)) { badRows++; continue; }
    let t = byTx.get(id);
    if (!t) {
      t = { tx: id, receipt: (c[iRec] ?? '').trim(), at, cashier: tidy(c[iCash] ?? ''), payment: tidy(c[iPay] ?? ''), total: 0, cost: 0 };
      if (kind === 'details') t.lines = [];
      byTx.set(id, t);
    }
    // In the details export the sale's Total and Total Cost are only on its first row.
    if ((c[iTotal] ?? '') !== '') t.total = cents(c[iTotal]);
    if (iTCost >= 0 && (c[iTCost] ?? '') !== '') t.cost = cents(c[iTCost]);
    const note = iNote >= 0 ? tidy(c[iNote] ?? '') : '';
    if (note && !t.note) t.note = note;
    if (kind === 'details') {
      const gross = cents(c[iGross] ?? '');
      const net = iNet >= 0 && (c[iNet] ?? '') !== '' ? cents(c[iNet]) : gross;
      t.lines!.push({
        name: utakItemName(c[iItem] ?? '', iOpt >= 0 ? c[iOpt] ?? '' : ''),
        category: tidy(c[iCat] ?? '').replace(/^\d+\s+/, '') || 'Other',
        qty: parseFloat(c[iQty] ?? '') || 0, unit: cents(c[iUnit] ?? ''), gross, net,
        vat: iVat >= 0 ? cents(c[iVat] ?? '') : 0, cost: iCost >= 0 ? cents(c[iCost] ?? '') : 0,
        refunded: (c[iRef] ?? '').trim().toLowerCase() === 'true', reason: iRefWhy >= 0 ? tidy(c[iRefWhy] ?? '') || undefined : undefined,
      });
    }
  }
  return { kind, txs: [...byTx.values()], badRows };
}

/** utak payment type -> ours. utak's "gcash" covers both the QR and the tap device; it is kept as GCash QR. */
export function utakPayMethod(p: string): PayMethod {
  return /gcash/i.test(p) ? 'gcash_qr' : 'cash';
}

export interface SalesImportResult {
  added: number; // sales written
  already: number; // transactions loaded before (same utak transaction id)
  withoutItems: number; // sales from a header-only export: total and payment, no items
  refunded: number; // sales whose items were all refunded in utak: kept as void
  from?: string; to?: string; // business days covered by the files
  gross: number; // centavos, sales that are not void
  cashiers: { name: string; staff?: string; sales: number }[]; // utak cashier -> the staff member here it was linked to
  newItems: { name: string; lines: number }[]; // utak items with no match in inventory, added as hidden items
  badRows: number;
  relinked: number; // sales loaded earlier under a utak name, now linked to a staff member added since
}

/** Links a utak cashier name to staff here: same name, or same first name when only one person has it. */
export function matchStaff(name: string, staff: { name: string }[]): string | undefined {
  const n = name.trim().toLowerCase();
  if (!n) return undefined;
  const exact = staff.filter((s) => s.name.trim().toLowerCase() === n);
  if (exact.length === 1) return exact[0].name;
  const first = staff.filter((s) => s.name.trim().toLowerCase().split(/\s+/)[0] === n);
  return first.length === 1 ? first[0].name : undefined;
}

/**
 * Loads utak sales exports into the sales table. Pass every file at once: details are used where they exist,
 * and a header-only file fills in the sales it alone has.
 */
export async function applyUtakSales(csvs: string[], onProgress?: (done: number, total: number) => void): Promise<SalesImportResult> {
  const details = new Map<string, UtakTx>(), headers = new Map<string, UtakTx>();
  let badRows = 0;
  for (const csv of csvs) {
    const r = parseUtakSales(csv);
    badRows += r.badRows;
    for (const t of r.txs) (r.kind === 'details' ? details : headers).set(t.tx, t);
  }
  const txs = [...details.values(), ...[...headers.values()].filter((t) => !details.has(t.tx))].sort((a, b) => a.at - b.at);

  const s = await getSettings();
  const { startHour, closeHour } = businessHours(s.shifts ?? DEFAULT_SHIFTS, s.dayStartsWith);
  const vatRate = vatRateOf(s.vatMode, s.customPct);
  const staff = (await db.users.toArray()).filter((u) => u.active !== false);
  const res: SalesImportResult = { added: 0, already: 0, withoutItems: 0, refunded: 0, gross: 0, cashiers: [], newItems: [], badRows, relinked: 0 };
  const cashierMap = new Map<string, { name: string; staff?: string; sales: number }>();
  const newItems = new Map<string, { name: string; lines: number }>();

  // Items: match by name; a name inventory doesn't have becomes a hidden item, so the sale still points at something.
  const items = await db.items.toArray();
  const byName = new Map(items.map((i) => [i.name.toLowerCase(), i]));
  const need = new Map<string, UtakLine>();
  for (const t of txs) for (const l of t.lines ?? []) if (!byName.has(l.name.toLowerCase()) && !need.has(l.name.toLowerCase())) need.set(l.name.toLowerCase(), l);
  if (need.size) {
    await db.transaction('rw', db.items, async () => {
      for (const l of need.values()) {
        const it: Omit<Item, 'id'> = {
          name: l.name, category: l.category, price: Math.abs(l.unit), cost: l.qty ? Math.round(Math.abs(l.cost / l.qty)) : 0,
          unit: 'pc', warm: false, trackStock: false, active: false,
        };
        const id = (await db.items.add(it as Item)) as number;
        byName.set(l.name.toLowerCase(), { ...(it as Item), id });
      }
    });
  }

  const existing = new Set<string>();
  await db.sales.where('uid').startsWith('utak:sale:').each((x) => { existing.add(x.uid!); });

  const out: Sale[] = [];
  for (const t of txs) {
    const uid = 'utak:sale:' + t.tx;
    let c = cashierMap.get(t.cashier);
    if (!c) { c = { name: t.cashier || '(none)', staff: matchStaff(t.cashier, staff), sales: 0 }; cashierMap.set(t.cashier, c); }
    c.sales++;
    for (const l of t.lines ?? []) if (need.has(l.name.toLowerCase())) {
      const n = newItems.get(l.name) ?? { name: l.name, lines: 0 }; n.lines++; newItems.set(l.name, n);
    }
    if (existing.has(uid)) { res.already++; continue; }

    // A utak refund is a second, negative row for the same item: net them out.
    const merged = new Map<string, { l: UtakLine; qty: number; gross: number; net: number; vat: number }>();
    const reasons: string[] = [];
    for (const l of t.lines ?? []) {
      if (l.refunded && l.reason && !reasons.includes(l.reason)) reasons.push(l.reason);
      const k = l.name.toLowerCase() + '|' + Math.abs(l.unit);
      const m = merged.get(k) ?? { l, qty: 0, gross: 0, net: 0, vat: 0 };
      m.qty += l.qty; m.gross += l.gross; m.net += l.net; m.vat += l.vat;
      merged.set(k, m);
    }
    const lines: Line[] = [...merged.values()].filter((m) => m.qty > 0).map((m) => ({
      itemId: byName.get(m.l.name.toLowerCase())!.id!, name: m.l.name, price: Math.abs(m.l.unit), qty: m.qty,
    }));
    const kept = [...merged.values()].filter((m) => m.qty > 0);
    const allRefunded = !!t.lines && t.lines.length > 0 && lines.length === 0;
    const gross = t.lines ? kept.reduce((a, m) => a + m.gross, 0) : t.total;
    const due = t.lines ? kept.reduce((a, m) => a + m.net, 0) : t.total;
    const vat = t.lines ? kept.reduce((a, m) => a + m.vat, 0) : Math.round(due - due / (1 + vatRate));
    const sale: Sale = {
      uid, no: parseInt(t.receipt, 10) || 0, at: t.at, day: businessDayOf(new Date(t.at), startHour, closeHour),
      mode: 'Dine-in', lines,
      totals: { gross, vatRate, vatableSales: due - vat, vat, vatExemptSales: 0, discount: Math.max(0, gross - due), due },
      discount: 'none', payments: [{ method: utakPayMethod(t.payment), amount: due }],
      status: allRefunded ? 'void' : 'ok', by: c.staff ?? t.cashier,
      source: 'utak', utak: { tx: t.tx, receipt: t.receipt, cost: t.cost },
    };
    if (allRefunded) { sale.voidReason = 'Refunded in utak' + (reasons.length ? ': ' + reasons.join(', ') : ''); sale.voidAt = t.at; res.refunded++; }
    else res.gross += due;
    if (!t.lines) res.withoutItems++;
    out.push(sale);
  }

  // Written in chunks so a tablet stays responsive with months of sales.
  const CHUNK = 2000;
  for (let i = 0; i < out.length; i += CHUNK) {
    await db.sales.bulkAdd(out.slice(i, i + CHUNK));
    res.added += Math.min(CHUNK, out.length - i);
    onProgress?.(res.added, out.length);
  }
  if (txs.length) {
    res.from = businessDayOf(new Date(txs[0].at), startHour, closeHour);
    res.to = businessDayOf(new Date(txs[txs.length - 1].at), startHour, closeHour);
  }
  // Sales loaded before the cashier was in Settings kept the utak name: link them now.
  const relink = new Map([...cashierMap.entries()].filter(([raw, c]) => raw && c.staff && c.staff !== raw).map(([raw, c]) => [raw, c.staff!]));
  if (relink.size && res.already) {
    res.relinked = await db.sales.where('uid').startsWith('utak:sale:').filter((x) => !!x.by && relink.has(x.by)).modify((x) => { x.by = relink.get(x.by!); });
  }
  res.cashiers = [...cashierMap.values()].sort((a, b) => b.sales - a.sales);
  res.newItems = [...newItems.values()].sort((a, b) => b.lines - a.lines);
  return res;
}
