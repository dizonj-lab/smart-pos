import { describe, expect, it } from 'vitest';
import { ascii, afterSale, INIT, KICK, kickBytes, lr, rawbtLink, receiptBytes } from './escpos';
import { SAMPLE_SALE } from './receipt';
import { DEFAULT_SETTINGS, type Sale } from './db';

const text = (b: Uint8Array) => Array.from(b).map((c) => String.fromCharCode(c)).join('');
const has = (b: Uint8Array, seq: number[]) => text(b).includes(seq.map((c) => String.fromCharCode(c)).join(''));
const sale = { ...SAMPLE_SALE, till: 'A', no: 12, at: Date.UTC(2026, 11, 16, 12) } as Sale;

describe('ESC/POS receipt', () => {
  it('prints the sale with its counter number, total and change, and cuts', () => {
    const b = receiptBytes(sale, DEFAULT_SETTINGS);
    const t = text(b);
    expect(has(b, INIT)).toBe(true);
    expect(t).toContain('Sale #A-12');
    expect(t).toMatch(/TOTAL +530\.00/);
    expect(t).toMatch(/Change +70\.00/);
    expect(t).toContain('2 Chicken Adobo Meal');
    expect(has(b, KICK)).toBe(false);
  });
  it('opens the drawer only when asked', () => {
    expect(has(receiptBytes(sale, DEFAULT_SETTINGS, { kick: true }), KICK)).toBe(true);
    expect(Array.from(kickBytes())).toEqual([...INIT, ...KICK]);
  });
  it('keeps every line inside the paper width', () => {
    const long = { ...sale, lines: [{ itemId: 0, name: 'Extra Special Beef Kaldereta With Garlic Rice And Egg', price: 12500, qty: 10 }] } as Sale;
    for (const [paper, w] of [['80', 48], ['58', 32]] as const) {
      const t = text(receiptBytes(long, { ...DEFAULT_SETTINGS, receipt: { paper } as any }));
      for (const line of t.split('\n')) expect(line.replace(/[\x00-\x1f]./g, '').replace(/[^\x20-\x7e]/g, '').length).toBeLessThanOrEqual(w + 3);
    }
    expect(lr('Extra Special Beef Kaldereta With Garlic Rice And Egg', '1250.00', 32).every((l) => l.length <= 32)).toBe(true);
  });
  it('turns the peso sign and accents into plain letters', () => {
    expect(ascii('₱85 Niño')).toBe('P85 Nino');
  });
  it('hands bytes to the RawBT app with an Android link', () => {
    expect(rawbtLink(Uint8Array.from([27, 64]))).toBe('intent:base64,G0A=#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;');
  });
  it('after a sale on the print dialog: prints only when the outlet prints every sale', () => {
    let n = 0;
    afterSale(sale, DEFAULT_SETTINGS, { printer: 'browser' }, undefined, () => n++);
    expect(n).toBe(0);
    afterSale(sale, { ...DEFAULT_SETTINGS, receipt: { autoPrint: true } as any }, { printer: 'browser' }, undefined, () => n++);
    expect(n).toBe(1);
  });
});
