/**
 * Receipts for generic 80 mm / 58 mm Bluetooth thermal printers (ESC/POS), sent through the free RawBT app on
 * Android. Chrome can't talk to a classic Bluetooth printer, so the page hands the printer bytes to RawBT with
 * an Android link, and RawBT passes them to the printer it is paired with.
 *
 * The cash drawer is cabled to the printer, so it opens with the ESC/POS "drawer kick" command.
 */
import { receiptOf } from './receipt';
import { saleNo, type PayMethod, type Sale, type Settings } from './db';

const ESC = 0x1b, GS = 0x1d;
export const INIT = [ESC, 0x40];
/** Pulse pin 2 (the usual drawer port) for 50 ms on, 500 ms off. */
export const KICK = [ESC, 0x70, 0x00, 0x19, 0xfa];
const CUT = [GS, 0x56, 0x42, 0x03]; // feed 3 lines and cut; printers without a cutter just feed
const BOLD = (on: boolean) => [ESC, 0x45, on ? 1 : 0];
const ALIGN = (a: 0 | 1 | 2) => [ESC, 0x61, a];
const BIG = (on: boolean) => [GS, 0x21, on ? 0x11 : 0x00];

const METHOD_NAMES: Record<PayMethod, string> = { cash: 'Cash', gcash_qr: 'GCash QR', gcash_tap: 'GCash tap', stub: 'Meal stub' };
const money = (c: number) => (c / 100).toFixed(2);

/** Plain ASCII only: generic printers have no peso sign and mangle accents. */
export const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/₱/g, 'P').replace(/[^\x20-\x7e]/g, '');

/** "left ..... right" in one line of `w` characters; a long left side wraps above. */
export function lr(left: string, right: string, w: number): string[] {
  left = ascii(left); right = ascii(right);
  const room = w - right.length - 1;
  if (left.length <= room) return [left + ' '.repeat(w - left.length - right.length) + right];
  const out: string[] = [];
  let rest = left;
  while (rest.length > room) { const sp = rest.lastIndexOf(' ', room); const cut = sp > 0 ? sp : room; out.push(rest.slice(0, cut).trimEnd()); rest = rest.slice(cut).trimStart(); }
  out.push(rest + ' '.repeat(Math.max(1, w - rest.length - right.length)) + right);
  return out;
}

class Bytes {
  b: number[] = [];
  raw(x: number[]) { this.b.push(...x); return this; }
  line(s = '') { for (const ch of ascii(s)) this.b.push(ch.charCodeAt(0)); this.b.push(0x0a); return this; }
}

export function receiptBytes(sale: Sale, settings: Settings, opts: { kick?: boolean; shiftName?: string } = {}): Uint8Array {
  const r = receiptOf(settings);
  const w = r.paper === '58' ? 32 : 48;
  const hr = '-'.repeat(w);
  const o = new Bytes().raw(INIT);
  if (opts.kick) o.raw(KICK);
  o.raw(ALIGN(1)).raw(BOLD(true)).raw(BIG(true)).line(r.storeName || 'KUSINAKU').raw(BIG(false)).raw(BOLD(false));
  o.line(r.branch || settings.outlet);
  if (r.address) o.line(r.address);
  if (r.tinPhone) o.line(r.tinPhone);
  o.raw(ALIGN(0)).line(hr);
  const when = new Date(sale.at).toLocaleString('en-PH', { dateStyle: 'short', timeStyle: 'short' });
  lr('Sale #' + saleNo(sale), when, w).forEach((l) => o.line(l));
  if (r.showOrderType) o.line(sale.mode);
  if (r.showCashier && sale.by) o.line('Cashier: ' + sale.by);
  if (r.showShift && opts.shiftName) o.line(opts.shiftName);
  o.line(hr);
  for (const l of sale.lines) lr(`${l.qty} ${l.name}`, money(l.qty * l.price), w).forEach((x) => o.line(x));
  o.line(hr);
  if (sale.discount !== 'none') lr(`${sale.discount === 'senior' ? 'Senior' : 'PWD'} disc.`, '-' + money(sale.totals.discount), w).forEach((x) => o.line(x));
  o.raw(BOLD(true)).raw([GS, 0x21, 0x01]); // double height for the total
  lr('TOTAL', money(sale.totals.due), w).forEach((x) => o.line(x));
  o.raw(BIG(false)).raw(BOLD(false));
  if (r.showVat) {
    lr('VATable', money(sale.totals.vatableSales), w).forEach((x) => o.line(x));
    lr('VAT', money(sale.totals.vat), w).forEach((x) => o.line(x));
    lr('VAT-exempt', money(sale.totals.vatExemptSales), w).forEach((x) => o.line(x));
  }
  for (const p of sale.payments) {
    lr(METHOD_NAMES[p.method], money(p.tendered ?? p.amount), w).forEach((x) => o.line(x));
    if (p.reference) o.line('Ref: ' + p.reference);
    if (p.stub) o.line(`Stub: ${p.stub.color} #${p.stub.serial}`);
  }
  const cash = sale.payments.find((p) => p.method === 'cash');
  if (cash?.tendered !== undefined) lr('Change', money(cash.tendered - cash.amount), w).forEach((x) => o.line(x));
  o.line(hr).raw(ALIGN(1));
  if (r.thanks) o.line(r.thanks);
  if (r.note) o.line(r.note);
  o.raw(ALIGN(0)).line().raw(CUT);
  return Uint8Array.from(o.b);
}

/** Only the drawer kick, for a cash sale when the receipt isn't printed. */
export const kickBytes = () => Uint8Array.from([...INIT, ...KICK]);

export function toBase64(b: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** The Android link that hands the bytes to RawBT. Without RawBT, Chrome offers it on the Play Store. */
export const rawbtLink = (b: Uint8Array) => `intent:base64,${toBase64(b)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;

export function sendToRawBT(b: Uint8Array) { window.location.href = rawbtLink(b); }

export const isCash = (s: Sale) => s.payments.some((p) => p.method === 'cash');

/**
 * After a sale: print it if the outlet prints every sale, and open the drawer for cash.
 * `print` is the browser's print dialog (the page already holds the receipt for it).
 */
export function afterSale(sale: Sale, settings: Settings, t: { printer?: 'browser' | 'rawbt'; drawer?: boolean }, shiftName?: string, browserPrint: () => void = () => window.print()) {
  const auto = receiptOf(settings).autoPrint;
  const kick = t.printer === 'rawbt' && t.drawer !== false && isCash(sale);
  if (t.printer === 'rawbt') {
    if (auto) sendToRawBT(receiptBytes(sale, settings, { kick, shiftName }));
    else if (kick) sendToRawBT(kickBytes());
  } else if (auto) browserPrint();
}

/** The Print receipt button: no drawer kick, the drawer already opened at the sale. */
export function printAgain(sale: Sale, settings: Settings, t: { printer?: 'browser' | 'rawbt' }, shiftName?: string, browserPrint: () => void = () => window.print()) {
  if (t.printer === 'rawbt') sendToRawBT(receiptBytes(sale, settings, { shiftName }));
  else browserPrint();
}
