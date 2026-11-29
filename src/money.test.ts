import { describe, expect, it } from 'vitest';
import { businessDayOf, computeTotals, type Line } from './money';

const lines: Line[] = [
  { itemId: 1, name: 'Pork Adobo', price: 8500, qty: 2 },
  { itemId: 2, name: 'Iced tea', price: 2500, qty: 1 },
]; // gross 195.00

describe('totals', () => {
  it('12% VAT is included in the price', () => {
    const t = computeTotals(lines, 'vat12', 0, 'none');
    expect(t.gross).toBe(19500);
    expect(t.due).toBe(19500);
    expect(t.vatableSales).toBe(17411); // 195 / 1.12
    expect(t.vat).toBe(2089);
  });
  it('zero-rated (Ecozone) outlets charge no VAT', () => {
    const t = computeTotals(lines, 'zero', 0, 'none');
    expect(t.vat).toBe(0);
    expect(t.due).toBe(19500);
  });
  it('custom rate', () => {
    const t = computeTotals(lines, 'custom', 5, 'none');
    expect(t.vatableSales).toBe(18571);
    expect(t.vat).toBe(929);
  });
  it('Senior/PWD: VAT removed, then 20% off', () => {
    const t = computeTotals(lines, 'vat12', 0, 'senior');
    expect(t.vat).toBe(0);
    expect(t.vatExemptSales).toBe(17411);
    expect(t.due).toBe(13929); // 174.11 - 34.82
    expect(t.discount).toBe(19500 - 13929);
  });
  it('Senior/PWD in a zero-rated outlet is a straight 20% off', () => {
    expect(computeTotals(lines, 'zero', 0, 'pwd').due).toBe(15600);
  });
});

describe('business day (7 PM to 1 PM)', () => {
  it('after 7 PM belongs to that date', () => expect(businessDayOf(new Date(2026, 10, 28, 22, 0))).toBe('2026-11-28'));
  it('after midnight belongs to the day before', () => expect(businessDayOf(new Date(2026, 10, 29, 3, 0))).toBe('2026-11-28'));
  it('12:59 PM still belongs to the day before', () => expect(businessDayOf(new Date(2026, 10, 29, 12, 59))).toBe('2026-11-28'));
  it('afternoon belongs to the day that opens that evening', () => expect(businessDayOf(new Date(2026, 10, 29, 15, 0))).toBe('2026-11-29'));
});
