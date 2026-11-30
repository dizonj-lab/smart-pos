import { describe, expect, it } from 'vitest';
import { DEFAULT_RECEIPT, receiptOf } from './receipt';
import { DEFAULT_SETTINGS } from './db';

describe('receipt settings', () => {
  it('shows the cashier name by default and keeps the not-an-official-receipt note', () => {
    const r = receiptOf(DEFAULT_SETTINGS);
    expect(r.showCashier).toBe(true);
    expect(r.note).toMatch(/not an official receipt/);
    expect(r.paper).toBe('80');
  });
  it('saved choices override the defaults, missing ones fall back', () => {
    const r = receiptOf({ ...DEFAULT_SETTINGS, receipt: { paper: '58', storeName: 'Kusinaku Cafe' } });
    expect(r.paper).toBe('58');
    expect(r.storeName).toBe('Kusinaku Cafe');
    expect(r.thanks).toBe(DEFAULT_RECEIPT.thanks);
  });
});
