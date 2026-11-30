// All money is kept in centavos (whole numbers) so totals never drift.

export type VatMode = 'vat12' | 'zero' | 'custom';
export type DiscountKind = 'none' | 'senior' | 'pwd';

export interface Line {
  itemId: number;
  name: string;
  price: number; // centavos, VAT-inclusive for VAT outlets
  qty: number;
  half?: boolean; // a half serving: its own price, and half a portion of stock
}

/** Portions of stock a line uses: a half serving is half a portion. */
export const portions = (l: Pick<Line, 'qty' | 'half'>) => l.qty * (l.half ? 0.5 : 1);

export interface Totals {
  gross: number; // sum of line prices
  vatRate: number; // e.g. 0.12
  vatableSales: number; // net of VAT
  vat: number; // VAT charged on this sale
  vatExemptSales: number; // for Senior/PWD sales
  discount: number;
  due: number;
}

export const peso = (c: number) =>
  '₱' + (c / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function vatRateOf(mode: VatMode, customPct = 0): number {
  if (mode === 'vat12') return 0.12;
  if (mode === 'zero') return 0;
  return Math.max(0, customPct) / 100;
}

/**
 * Philippine rules used here:
 * - Prices are VAT-inclusive.
 * - Senior Citizen and PWD sales are VAT-exempt and get 20% off the VAT-exclusive price.
 *   In this prototype the discount covers the whole order (one diner per order).
 */
export function computeTotals(lines: Line[], mode: VatMode, customPct: number, discount: DiscountKind): Totals {
  const gross = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const vatRate = vatRateOf(mode, customPct);
  const netOfVat = Math.round(gross / (1 + vatRate));
  if (discount === 'none') {
    return { gross, vatRate, vatableSales: netOfVat, vat: gross - netOfVat, vatExemptSales: 0, discount: 0, due: gross };
  }
  const disc = Math.round(netOfVat * 0.2);
  return { gross, vatRate, vatableSales: 0, vat: 0, vatExemptSales: netOfVat, discount: gross - (netOfVat - disc), due: netOfVat - disc };
}

/** Business day starts at startHour (default 7 PM). Times before the close hour belong to the previous day. */
export function businessDayOf(d: Date, startHour = 19, closeHour = 13): string {
  const x = new Date(d);
  if (x.getHours() < closeHour) x.setDate(x.getDate() - 1);
  // Hours between close and start (1 PM to 7 PM) count toward the day that opens that evening.
  void startHour;
  const y = x.getFullYear();
  const m = String(x.getMonth() + 1).padStart(2, '0');
  const day = String(x.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function changeDue(tendered: number, due: number): number {
  return tendered - due;
}
