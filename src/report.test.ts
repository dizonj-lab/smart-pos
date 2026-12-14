import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, closeShift, db, openShift, recordSale, resetAll, seedIfEmpty, stockIn, today, voidSale } from './db';
import { computeTotals, type Line } from './money';
import { buildReport, toCsv, toText } from './report';

const item = async (name: string) => (await db.items.filter((i) => i.name === name).first())!;
async function sell(name: string, qty: number, pay: (due: number) => any[]) {
  const it = await item(name);
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: it.price, qty }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  return recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: pay(totals.due) });
}

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });

describe('daily iQOR report', () => {
  it('adds up sales, stubs, voids, refills and inventory, and compares the drawer with cash sales', async () => {
    const day = await today();
    await openShift(100000); // ₱1,000 float
    await sell('Pork Adobo', 2, (due) => [{ method: 'cash', amount: due, tendered: 20000 }]); // ₱170 cash
    await sell('Pork Adobo', 1, (due) => [{ method: 'gcash_qr', amount: due, reference: '1234567' }]); // ₱85 GCash
    await sell('Bicol Express', 1, (due) => [{ method: 'stub', amount: due, stub: { color: 'Yellow', serial: 'Y-0042' } }]); // ₱85 stub
    const v = await sell('Iced tea', 2, (due) => [{ method: 'cash', amount: due, tendered: due }]);
    await voidSale(v.id!, 'Wrong order');
    await stockIn((await item('Pork Adobo')).id!, 5, 'Cooked batch');
    await closeShift(126500, 'Short ₱5, coins'); // should be 1000 + 170 = ₱1,170

    const r = await buildReport(day);
    expect(r.sales.count).toBe(3);
    expect(r.sales.gross).toBe(34000);
    expect(r.sales.byMethod).toMatchObject({ cash: 17000, gcash_qr: 8500, stub: 8500 });
    expect(r.sales.voids).toEqual({ count: 1, amount: 5000 });
    expect(r.sales.stubs).toEqual([{ color: 'Yellow', serial: 'Y-0042', amount: 8500, saleNo: '3' }]);
    expect(r.refills).toHaveLength(1);
    expect(r.refills[0]).toMatchObject({ name: 'Pork Adobo', qty: 5 });

    // Pork Adobo: 12 counted (sample seed, same day) + 5 cooked - 3 sold = 14.
    const adobo = r.inventory.find((i) => i.name === 'Pork Adobo')!;
    expect(adobo.added).toBe(5);
    expect(adobo.sold).toBe(3);
    expect(adobo.closing).toBe(14);
    expect(r.inventory.find((i) => i.name === 'Iced tea')).toBeUndefined(); // not tracked

    expect(r.cash.cashSales).toBe(17000);
    expect(r.cash.drawers).toHaveLength(1);
    expect(r.cash.drawers[0]).toMatchObject({ float: 100000, cashSales: 17000, expected: 117000, counted: 126500 - 0, variance: 126500 - 117000 });
    expect(r.cash.openDrawers).toBe(0);

    const text = toText(r);
    expect(text).toContain('Gross sales: ₱340.00 from 3 transactions');
    expect(text).toContain('Yellow #Y-0042');
    expect(text).toContain('Drawer 1 (this tablet): float ₱1,000.00 + cash sales ₱170.00 = should have ₱1,170.00');
    expect(text).toContain('over by ₱95.00');
    expect(toCsv(r)).toContain('Cash drawers,Drawer,Opened');
  });

  it('shows an open drawer and cash sold outside a shift', async () => {
    const day = await today();
    await openShift(50000);
    await sell('Iced tea', 1, (due) => [{ method: 'cash', amount: due, tendered: due }]);
    const r = await buildReport(day);
    expect(r.cash.openDrawers).toBe(1);
    expect(r.cash.drawers[0].counted).toBeUndefined();
    expect(toText(r)).toContain('Not closed yet');
  });

  it('lists the menu plan for tonight and the next day', async () => {
    const day = await today();
    const r = await buildReport(day);
    expect(r.menu.map((m) => m.name)).toEqual(['Steamed rice', 'Iced tea', 'Bottled water', 'Biscuits']);
    await db.menus.put({ day: addDays(day, 1), itemIds: [(await item('Pinakbet')).id!], carried: {} });
    expect((await buildReport(day)).nextMenu.map((m) => m.name)).toEqual(['Pinakbet']);
  });
});
