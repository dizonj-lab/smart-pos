import { beforeEach, describe, expect, it } from 'vitest';
import { db, recordSale, resetAll, seedIfEmpty } from './db';
import { backupFileName, backupSummary, makeBackup, readBackup, restoreBackup } from './backup';
import { computeTotals } from './money';

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });

describe('backup file', () => {
  it('saves and restores every record, ID photos included', async () => {
    const it0 = (await db.items.filter((i) => i.name === 'Steamed rice').first())!;
    const lines = [{ itemId: it0.id!, name: it0.name, price: it0.price, qty: 2 }];
    const totals = computeTotals(lines, 'vat12', 0, 'none');
    const photo = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    await recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', discountInfo: { name: 'Lola', idNo: '1', photo }, payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] }, 'A');
    const before = { items: await db.items.count(), moves: await db.moves.count(), sale: (await db.sales.toArray())[0] };

    const text = JSON.stringify(await makeBackup());
    const f = readBackup(text);
    expect(backupSummary(f).sales).toBe(1);
    expect(backupFileName(f)).toMatch(/^smart-pos-.*\.json$/);

    await resetAll();
    await restoreBackup(f);
    expect(await db.items.count()).toBe(before.items);
    expect(await db.moves.count()).toBe(before.moves);
    const s = (await db.sales.toArray())[0];
    expect(s).toMatchObject({ id: before.sale.id, uid: before.sale.uid, updatedAt: before.sale.updatedAt, no: before.sale.no, till: 'A' });
    expect(s.discountInfo!.photo).toBeInstanceOf(Blob);
    expect(new Uint8Array(await s.discountInfo!.photo!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });
  it('turns away a file that is not a backup', () => {
    expect(() => readBackup('{"a":1}')).toThrow(/not a Smart-PoS backup/);
    expect(() => readBackup('nope')).toThrow(/not a Smart-PoS backup/);
  });
});
