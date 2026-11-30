import { describe, expect, it } from 'vitest';
import { addBill, BILLS } from './cash';

describe('cash bill buttons', () => {
  it('adds up bills: 500 + 100 + 20 = 620', () => {
    let t = '';
    for (const b of [50000, 10000, 2000]) t = addBill(t, b);
    expect(t).toBe('620.00');
  });
  it('adds to an amount already typed, and treats junk as zero', () => {
    expect(addBill('85.50', 2000)).toBe('105.50');
    expect(addBill('abc', 10000)).toBe('100.00');
  });
  it('offers ₱20 to ₱1,000', () => {
    expect(BILLS[0]).toBe(2000);
    expect(BILLS[BILLS.length - 1]).toBe(100000);
  });
});
