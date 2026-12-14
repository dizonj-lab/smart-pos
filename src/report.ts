/**
 * The daily report iQOR asks each store for: gross sales, the menu plan, refills (warm meals
 * refreshed or cooked during the night) and inventory. Built from the business day's data on
 * this tablet, which with sync on includes the other tablets of the outlet.
 */
import { addDays, db, DEVICE, getSettings, saleNo, type Item, type PayMethod } from './db';
import { peso } from './money';

export interface InventoryRow { name: string; category: string; unit: string; opening: number; added: number; sold: number; waste: number; adjusted: number; closing: number }
export interface Drawer {
  label: string; mine: boolean; openedAt: number; closedAt?: number; float: number;
  cashSales: number; expected: number; counted?: number; variance?: number; note?: string; openedBy?: string; closedBy?: string;
  count1By?: string; count2By?: string; count1?: number; count2?: number; recounted?: boolean; blind?: boolean;
}
/** Cash in the drawers against tonight's cash sales. */
export interface CashCheck {
  drawers: Drawer[];
  cashSales: number; // all cash kept from tonight's sales (after change)
  outsideShift: number; // cash sales with no shift, so in no drawer's count
  expected: number; // floats + cash sales, closed drawers only
  counted: number; // counted cash, closed drawers only
  variance: number; // counted - expected, closed drawers only
  openDrawers: number;
}

export interface DailyReport {
  cash: CashCheck;
  outlet: string;
  day: string;
  sales: {
    count: number; gross: number; vat: number; vatExempt: number;
    discounts: { senior: number; pwd: number; amount: number };
    byMethod: Record<PayMethod, number>;
    voids: { count: number; amount: number };
    stubs: { color: string; serial: string; amount: number; saleNo: string }[];
    byHour: { hour: number; count: number; amount: number }[];
    top: { name: string; qty: number; amount: number }[];
  };
  menu: { name: string; price: number; warm: boolean; carried?: number }[];
  nextMenu: { name: string; price: number; warm: boolean }[];
  refills: { at: number; name: string; qty: number; note?: string }[];
  carriedOver: { name: string; qty: number }[];
  inventory: InventoryRow[];
}

export const METHOD_NAMES: Record<PayMethod, string> = { cash: 'Cash', gcash_qr: 'GCash QR', gcash_tap: 'GCash tap', stub: 'Meal stubs (bill iQOR)' };

export async function buildReport(day: string): Promise<DailyReport> {
  const s = await getSettings();
  const items = new Map<number, Item>((await db.items.toArray()).map((i) => [i.id!, i]));
  const name = (id: number) => items.get(id)?.name ?? `Item ${id}`;

  const sales = await db.sales.where('day').equals(day).toArray();
  const ok = sales.filter((x) => x.status !== 'void');
  const voided = sales.filter((x) => x.status === 'void');
  const byMethod: Record<PayMethod, number> = { cash: 0, gcash_qr: 0, gcash_tap: 0, stub: 0 };
  const stubs: DailyReport['sales']['stubs'] = [];
  const hours = new Map<number, { count: number; amount: number }>();
  const top = new Map<string, { qty: number; amount: number }>();
  for (const x of ok) {
    for (const p of x.payments) {
      byMethod[p.method] += p.amount;
      if (p.stub) stubs.push({ color: p.stub.color, serial: p.stub.serial, amount: p.amount, saleNo: saleNo(x) });
    }
    const h = new Date(x.at).getHours();
    const cur = hours.get(h) ?? { count: 0, amount: 0 };
    hours.set(h, { count: cur.count + 1, amount: cur.amount + x.totals.due });
    for (const l of x.lines) {
      const t = top.get(l.name) ?? { qty: 0, amount: 0 };
      top.set(l.name, { qty: t.qty + l.qty, amount: t.amount + l.qty * l.price });
    }
  }
  // Night business day: 7 PM first, then past midnight.
  const order = (h: number) => (h - s.dayStartHour + 24) % 24;

  const menuOf = async (d: string) => (await db.menus.get(d)) ?? { day: d, itemIds: [], carried: {} as Record<number, number> };
  const menu = await menuOf(day);
  const next = await menuOf(addDays(day, 1));

  const moves = await db.moves.toArray();
  const inv = new Map<number, InventoryRow>();
  const row = (id: number) => {
    let r = inv.get(id);
    if (!r) { const it = items.get(id); r = { name: name(id), category: it?.category ?? '', unit: it?.unit ?? '', opening: 0, added: 0, sold: 0, waste: 0, adjusted: 0, closing: 0 }; inv.set(id, r); }
    return r;
  };
  const refills: DailyReport['refills'] = [];
  for (const m of moves) {
    if (m.day > day) continue;
    const r = row(m.itemId);
    if (m.day < day) { r.opening += m.qty; continue; }
    if (m.type === 'in') { r.added += m.qty; if (items.get(m.itemId)?.warm) refills.push({ at: m.at, name: r.name, qty: m.qty, note: m.note }); }
    else if (m.type === 'sale' || m.type === 'void') r.sold -= m.qty;
    else if (m.type === 'waste') r.waste -= m.qty;
    else r.adjusted += m.qty;
  }
  for (const id of menu.itemIds) if (items.get(id)?.trackStock) row(id);
  const inventory = [...inv.entries()]
    .filter(([id]) => items.get(id)?.trackStock !== false)
    .map(([, r]) => ({ ...r, closing: r.opening + r.added - r.sold - r.waste + r.adjusted }))
    .filter((r) => r.opening || r.added || r.sold || r.waste || r.adjusted || r.closing || menu.itemIds.some((id) => name(id) === r.name))
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  // ---- Cash drawers ----
  const shiftIds = new Set(sales.map((x) => x.shiftId).filter((x): x is number => x !== undefined));
  const shifts = (await db.shifts.toArray()).filter((sh) => sh.day === day || shiftIds.has(sh.id!)).sort((a, b) => a.openedAt - b.openedAt);
  const cashOf = (list: typeof ok) => list.reduce((a, x) => a + x.payments.filter((p) => p.method === 'cash').reduce((b, p) => b + p.amount, 0), 0);
  const drawers: Drawer[] = shifts.map((sh, i) => {
    const cashSales = cashOf(ok.filter((x) => x.shiftId === sh.id));
    const expected = sh.float + cashSales;
    return {
      label: `Drawer ${i + 1}${sh.device === DEVICE ? ' (this tablet)' : ''}`, mine: sh.device === DEVICE,
      openedAt: sh.openedAt, closedAt: sh.closedAt, float: sh.float, cashSales, expected,
      openedBy: sh.openedBy, closedBy: sh.closedBy, counted: sh.closedAt ? sh.counted : undefined, variance: sh.closedAt && sh.counted !== undefined ? sh.counted - expected : undefined, note: sh.note,
      count1: sh.count1, count1By: sh.count1By, count2: sh.count2, count2By: sh.count2By, recounted: sh.recounted, blind: sh.blind,
    };
  });
  const closed = drawers.filter((d) => d.counted !== undefined);
  const cash: CashCheck = {
    drawers,
    cashSales: cashOf(ok),
    outsideShift: cashOf(ok.filter((x) => x.shiftId === undefined || !shifts.some((sh) => sh.id === x.shiftId))),
    expected: closed.reduce((a, d) => a + d.expected, 0),
    counted: closed.reduce((a, d) => a + d.counted!, 0),
    variance: closed.reduce((a, d) => a + d.variance!, 0),
    openDrawers: drawers.length - closed.length,
  };

  return {
    cash,
    outlet: s.outlet,
    day,
    sales: {
      count: ok.length,
      gross: ok.reduce((a, x) => a + x.totals.due, 0),
      vat: ok.reduce((a, x) => a + x.totals.vat, 0),
      vatExempt: ok.reduce((a, x) => a + x.totals.vatExemptSales, 0),
      discounts: { senior: ok.filter((x) => x.discount === 'senior').length, pwd: ok.filter((x) => x.discount === 'pwd').length, amount: ok.reduce((a, x) => a + x.totals.discount, 0) },
      byMethod,
      voids: { count: voided.length, amount: voided.reduce((a, x) => a + x.totals.due, 0) },
      stubs,
      byHour: [...hours.entries()].sort((a, b) => order(a[0]) - order(b[0])).map(([hour, v]) => ({ hour, ...v })),
      top: [...top.entries()].map(([n, v]) => ({ name: n, ...v })).sort((a, b) => b.qty - a.qty).slice(0, 10),
    },
    menu: menu.itemIds.filter((id) => items.has(id)).map((id) => ({ name: name(id), price: items.get(id)!.price, warm: items.get(id)!.warm, carried: menu.carried[id] })),
    nextMenu: next.itemIds.filter((id) => items.has(id)).map((id) => ({ name: name(id), price: items.get(id)!.price, warm: items.get(id)!.warm })),
    refills: refills.sort((a, b) => a.at - b.at),
    carriedOver: Object.entries(menu.carried).filter(([id]) => items.get(+id)?.warm).map(([id, qty]) => ({ name: name(+id), qty })),
    inventory,
  };
}

const hourLabel = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;
const time = (t: number) => new Date(t).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
export const dayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-PH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};

export const varianceText = (v: number) => (v === 0 ? 'matches' : v > 0 ? `over by ${peso(v)}` : `short by ${peso(-v)}`);

export const subject = (r: DailyReport) => `${r.outlet} daily report, ${r.day}: gross sales ${peso(r.sales.gross)}`;

/** Plain-text email body. */
export function toText(r: DailyReport): string {
  const L: string[] = [];
  const S = r.sales;
  L.push(`${r.outlet}: daily report for the business day of ${dayLabel(r.day)} (7 PM to 1 PM the next day)`, '');
  L.push('1. GROSS SALES');
  L.push(`Gross sales: ${peso(S.gross)} from ${S.count} transactions`);
  for (const [k, v] of Object.entries(S.byMethod)) if (v) L.push(`  ${METHOD_NAMES[k as PayMethod]}: ${peso(v)}`);
  L.push(`VAT included: ${peso(S.vat)}. VAT-exempt sales (Senior/PWD): ${peso(S.vatExempt)}`);
  if (S.discounts.senior || S.discounts.pwd) L.push(`Senior/PWD discounts: ${S.discounts.senior} Senior, ${S.discounts.pwd} PWD, ${peso(S.discounts.amount)} total (ID photos kept)`);
  if (S.voids.count) L.push(`Voided: ${S.voids.count} sale(s), ${peso(S.voids.amount)} (not in gross)`);
  if (S.stubs.length) {
    L.push(`Meal stubs collected: ${S.stubs.length}, ${peso(S.byMethod.stub)} to bill iQOR`);
    for (const st of S.stubs) L.push(`  ${st.color} #${st.serial}: ${peso(st.amount)} (sale #${st.saleNo})`);
  }
  L.push('', 'CASH DRAWER CHECK (counted cash vs cash sales)');
  const C = r.cash;
  L.push(`Cash sales tonight: ${peso(C.cashSales)}`);
  for (const d of C.drawers) L.push(`  ${d.label}: float ${peso(d.float)} + cash sales ${peso(d.cashSales)} = should have ${peso(d.expected)}. ` + (d.counted !== undefined ? `Counted ${peso(d.counted)}${countedBy(d)}: ${varianceText(d.variance!)}${d.note ? ` (${d.note})` : ''}` : 'Not closed yet.'));
  if (C.outsideShift) L.push(`  Cash sales outside any shift: ${peso(C.outsideShift)}`);
  if (C.drawers.length) L.push(`All closed drawers: expected ${peso(C.expected)}, counted ${peso(C.counted)}, ${varianceText(C.variance)}${C.openDrawers ? `. ${C.openDrawers} drawer(s) still open` : ''}`);
  else L.push('No shift was opened, so there is no drawer count.');
  L.push('', '2. MENU PLAN');
  L.push(r.menu.length ? `Tonight: ${r.menu.map((m) => m.name).join(', ')}` : 'Tonight: no menu was set.');
  if (r.nextMenu.length) L.push(`Next business day: ${r.nextMenu.map((m) => m.name).join(', ')}`);
  L.push('', '3. REFILLS (warm meals)');
  if (r.carriedOver.length) L.push(`Carried over and reheated: ${r.carriedOver.map((c) => `${c.name} (${c.qty})`).join(', ')}`);
  if (r.refills.length) for (const f of r.refills) L.push(`  ${time(f.at)}  ${f.name}: +${f.qty}${f.note ? ` (${f.note})` : ''}`);
  else L.push('No refills were logged.');
  L.push('', '4. INVENTORY (opening + added - sold - waste +/- count = closing)');
  for (const i of r.inventory) L.push(`  ${i.name}: ${i.opening} + ${i.added} - ${i.sold} - ${i.waste}${i.adjusted ? ` ${i.adjusted > 0 ? '+' : '-'} ${Math.abs(i.adjusted)}` : ''} = ${i.closing} ${i.unit}`);
  if (!r.inventory.length) L.push('No stock activity.');
  if (S.byHour.length) {
    L.push('', 'Sales by hour');
    for (const h of S.byHour) L.push(`  ${hourLabel(h.hour)}: ${h.count} sale(s), ${peso(h.amount)}`);
  }
  L.push('', 'Sent from Kusinaku Smart-PoS. The full detail is in the attached CSV when shared from the tablet.');
  return L.join('\n');
}

/** CSV with one section per part of the report, for spreadsheets. */
export function toCsv(r: DailyReport): string {
  const q = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows: unknown[][] = [];
  const pesos = (c: number) => (c / 100).toFixed(2);
  rows.push(['Outlet', r.outlet], ['Business day', r.day], []);
  rows.push(['Gross sales'], ['Transactions', r.sales.count], ['Gross (PHP)', pesos(r.sales.gross)], ['VAT (PHP)', pesos(r.sales.vat)], ['VAT-exempt sales (PHP)', pesos(r.sales.vatExempt)], ['Senior/PWD discounts (PHP)', pesos(r.sales.discounts.amount)], ['Voided sales', r.sales.voids.count], ['Voided amount (PHP)', pesos(r.sales.voids.amount)]);
  for (const [k, v] of Object.entries(r.sales.byMethod)) rows.push([METHOD_NAMES[k as PayMethod] + ' (PHP)', pesos(v)]);
  rows.push([], ['Cash drawers', 'Drawer', 'Opened', 'Closed', 'Float (PHP)', 'Cash sales (PHP)', 'Expected (PHP)', 'Counted (PHP)', 'Over/short (PHP)', 'Note', 'Counted by', 'Checked by', 'First counts (PHP)']);
  for (const d of r.cash.drawers) rows.push(['', d.label, time(d.openedAt), d.closedAt ? time(d.closedAt) : 'open', pesos(d.float), pesos(d.cashSales), pesos(d.expected), d.counted !== undefined ? pesos(d.counted) : '', d.variance !== undefined ? pesos(d.variance) : '', d.note, d.count1By ?? d.closedBy ?? '', d.count2By ?? '', d.recounted ? `${pesos(d.count1 ?? 0)} / ${pesos(d.count2 ?? 0)}` : '']);
  rows.push(['', 'Cash sales outside any shift', '', '', '', pesos(r.cash.outsideShift)]);
  rows.push(['', 'All closed drawers', '', '', '', '', pesos(r.cash.expected), pesos(r.cash.counted), pesos(r.cash.variance)]);
  rows.push([], ['Meal stubs', 'Color', 'Serial', 'Amount (PHP)', 'Sale #']);
  for (const s of r.sales.stubs) rows.push(['', s.color, s.serial, pesos(s.amount), s.saleNo]);
  rows.push([], ['Menu plan', 'Item', 'Price (PHP)', 'Warm meal', 'Carried over']);
  for (const m of r.menu) rows.push(['Tonight', m.name, pesos(m.price), m.warm ? 'yes' : '', m.carried ?? '']);
  for (const m of r.nextMenu) rows.push(['Next day', m.name, pesos(m.price), m.warm ? 'yes' : '', '']);
  rows.push([], ['Refills', 'Time', 'Item', 'Qty', 'Note']);
  for (const f of r.refills) rows.push(['', time(f.at), f.name, f.qty, f.note]);
  rows.push([], ['Inventory', 'Item', 'Category', 'Unit', 'Opening', 'Added', 'Sold', 'Waste', 'Count adjustment', 'Closing']);
  for (const i of r.inventory) rows.push(['', i.name, i.category, i.unit, i.opening, i.added, i.sold, i.waste, i.adjusted, i.closing]);
  rows.push([], ['Sales by hour', 'Hour', 'Sales', 'Amount (PHP)']);
  for (const h of r.sales.byHour) rows.push(['', hourLabel(h.hour), h.count, pesos(h.amount)]);
  return rows.map((r) => r.map(q).join(',')).join('\r\n');
}

/** "by Ana, checked by Ben (blind)", plus a warning when the two counts first disagreed. */
export function countedBy(d: Pick<Drawer, 'closedBy' | 'count1By' | 'count2By' | 'count1' | 'count2' | 'recounted' | 'blind'>): string {
  const who = d.count1By ?? d.closedBy;
  let t = who ? ` by ${who}` : '';
  if (d.count2By) t += `, checked by ${d.count2By}`;
  if (d.blind) t += ' (blind count)';
  if (d.recounted && d.count1 !== undefined && d.count2 !== undefined) t += `. First counts differed: ${peso(d.count1)} and ${peso(d.count2)}, then recounted together`;
  return t;
}
