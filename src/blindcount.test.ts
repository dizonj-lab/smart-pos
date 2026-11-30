import { beforeEach, describe, expect, it } from 'vitest';
import { closeShift, db, openShift, recordSale, resetAll, seedIfEmpty, today } from './db';
import { computeTotals, type Line } from './money';
import { buildReport, toCsv, toText } from './report';

async function cashSale() {
  const it = (await db.items.filter((i) => i.name === 'Pork Adobo').first())!;
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: it.price, qty: 2 }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  return recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
}

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });

describe('blind count by a second person', () => {
  it('keeps both counts and who did them, and shows them in the iQOR report', async () => {
    const day = await today();
    await openShift(100000);
    await cashSale(); // ₱170
    await closeShift(117000, '', { count1: 117000, count1By: 'Ana', count2: 117000, count2By: 'Ben', blind: true });
    const sh = (await db.shifts.toArray())[0];
    expect(sh).toMatchObject({ counted: 117000, expected: 117000, count1By: 'Ana', count2By: 'Ben', blind: true });
    const r = await buildReport(day);
    expect(r.cash.drawers[0]).toMatchObject({ count1By: 'Ana', count2By: 'Ben', variance: 0 });
    expect(toText(r)).toContain('by Ana, checked by Ben (blind count)');
    expect(toCsv(r)).toContain('Checked by');
  });

  it('records a recount when the two counts differ', async () => {
    const day = await today();
    await openShift(100000);
    await cashSale();
    await expect(closeShift(117000, '', { count1: 117000, count1By: 'Ana', count2: 116000, count2By: 'Ben' })).rejects.toThrow(/Count again together/);
    await closeShift(116500, 'Short ₱5', { count1: 117000, count1By: 'Ana', count2: 116000, count2By: 'Ben', recounted: true, blind: true });
    const r = await buildReport(day);
    expect(r.cash.drawers[0]).toMatchObject({ counted: 116500, variance: -500, recounted: true });
    expect(toText(r)).toContain('First counts differed: ₱1,170.00 and ₱1,160.00');
  });

  it('needs a different person for the second count', async () => {
    await openShift(0);
    await expect(closeShift(0, '', { count1: 0, count1By: 'Ana', count2: 0, count2By: 'Ana' })).rejects.toThrow(/different person/);
  });
});
