import { describe, expect, it } from 'vitest';
import { db, seedIfEmpty } from './db';
import { applyUtakSales, matchStaff, parseCsv, parseUtakSales, utakItemName, utakTime } from './salesImport';

const H = '"Date","Time","Transaction ID","Receipt No.","Total","Total Cost","Payment Type","Category","Item","Option","Modifier","Quantity","Price per Unit","Gross Price","Discounted Price","Inclusive VAT","Cost","Refunded","Refund Reason","Item Note","% Item Discount","Item Discount Amount","% Total Discount","Total Discount Amount","VAT Exemption","Service %","Service Amount","Cashier","Note"';
const row = (a: Record<string, string>) => ['Date', 'Time', 'Transaction ID', 'Receipt No.', 'Total', 'Total Cost', 'Payment Type', 'Category', 'Item', 'Option', 'Modifier', 'Quantity', 'Price per Unit', 'Gross Price', 'Discounted Price', 'Inclusive VAT', 'Cost', 'Refunded', 'Refund Reason', 'Item Note', '% Item Discount', 'Item Discount Amount', '% Total Discount', 'Total Discount Amount', 'VAT Exemption', 'Service %', 'Service Amount', 'Cashier', 'Note']
  .map((k) => '"' + (a[k] ?? '').replace(/"/g, '""') + '"').join(',');
const details = [H,
  // Sale 1: two items, cash, 11:55 PM on 31 Jul (business day 31 Jul).
  row({ Date: '31 Jul 2026', Time: '11:55pm', 'Transaction ID': '1001', 'Receipt No.': '500', Total: '110', 'Total Cost': '60', 'Payment Type': 'Cash', Category: '07 Pork', Item: 'Pork Adobo', Option: 'Alacarte', Quantity: '1', 'Price per Unit': '85', 'Gross Price': '85', 'Discounted Price': '85', Cost: '50', Cashier: 'Emily', Note: 'line one\nline two' }),
  row({ Date: '31 Jul 2026', Time: '11:55pm', 'Transaction ID': '1001', 'Receipt No.': '500', 'Payment Type': 'Cash', Category: 'Rice', Item: 'Plain Rice', Quantity: '1', 'Price per Unit': '25', 'Gross Price': '25', 'Discounted Price': '25', Cost: '10', Cashier: 'Emily' }),
  // Sale 2: GCash at 2:10 AM on 1 Aug, which belongs to business day 31 Jul; one of two items refunded.
  row({ Date: '1 Aug 2026', Time: '2:10am', 'Transaction ID': '1002', 'Receipt No.': '501', Total: '25', 'Payment Type': 'gcash', Category: 'Rice', Item: 'Plain Rice', Quantity: '2', 'Price per Unit': '25', 'Gross Price': '50', 'Discounted Price': '50', Cashier: 'Tere' }),
  row({ Date: '1 Aug 2026', Time: '2:10am', 'Transaction ID': '1002', 'Receipt No.': '501', 'Payment Type': 'gcash', Category: 'Rice', Item: 'Plain Rice', Quantity: '-1', 'Price per Unit': '25', 'Gross Price': '-25', 'Discounted Price': '-25', Refunded: 'True', 'Refund Reason': 'Wrong punch', Cashier: 'Tere' }),
  // Sale 3: fully refunded, and an item inventory doesn't know.
  row({ Date: '1 Aug 2026', Time: '3:00am', 'Transaction ID': '1003', 'Receipt No.': '502', Total: '0', 'Payment Type': 'Cash', Category: 'Snacks', Item: 'Skyflakes', Option: 'Sky Flakes', Quantity: '1', 'Price per Unit': '10', 'Gross Price': '10', 'Discounted Price': '10', Cashier: 'Emily' }),
  row({ Date: '1 Aug 2026', Time: '3:00am', 'Transaction ID': '1003', 'Receipt No.': '502', 'Payment Type': 'Cash', Category: 'Snacks', Item: 'Skyflakes', Option: 'Sky Flakes', Quantity: '-1', 'Price per Unit': '10', 'Gross Price': '-10', 'Discounted Price': '-10', Refunded: 'True', 'Refund Reason': 'Customer changed mind', Cashier: 'Emily' }),
].join('\n');
const header = ['"Date","Time","Transaction ID","Receipt No.","Source","Cashier","Payment Type","Total","Cost","Profit","Email Recipient","Customer","Email Address","Mobile Number","Notes","Delivery Address","Park Tag"',
  '"1 Aug 2026","3:00am","1003","502","In-Store","Emily","Cash","0","0","0","","","","","","",""', // also in details: details win
  '"3 Dec 2026","12:19pm","1004","503","In-Store","Gabriel","gcash","24","15.4","8.6","","","","","","",""',
].join('\n');

describe('utak sales import', () => {
  it('reads utak dates, names and quoted line breaks', () => {
    expect(new Date(utakTime('31 Jul 2026', '11:55pm'))).toEqual(new Date(2026, 6, 31, 23, 55));
    expect(new Date(utakTime('1 Aug 2026', '12:05am')).getHours()).toBe(0);
    expect(new Date(utakTime('1 Aug 2026', '12:30pm')).getHours()).toBe(12);
    expect(utakItemName('Pork Adobo', 'Alacart')).toBe('Pork Adobo · Ala Carte');
    expect(utakItemName('Nescafe Original', '')).toBe('Nescafe Original');
    expect(parseCsv('a,"b\nc"\r\n1,2\n')).toEqual([['a', 'b\nc'], ['1', '2']]);
    const r = parseUtakSales(details);
    expect(r.kind).toBe('details');
    expect(r.txs).toHaveLength(3);
    expect(r.txs[0]).toMatchObject({ total: 11000, cost: 6000, note: 'line one line two' });
    expect(parseUtakSales(header).kind).toBe('header');
    expect(() => parseUtakSales('a,b\n1,2')).toThrow(/utak Transactions/);
  });

  it('links cashiers by full or unique first name only', () => {
    const staff = [{ name: 'Emily Cruz' }, { name: 'Tere Santos' }, { name: 'Tere Reyes' }, { name: 'Gabriel' }];
    expect(matchStaff('Emily', staff)).toBe('Emily Cruz');
    expect(matchStaff('Gabriel', staff)).toBe('Gabriel');
    expect(matchStaff('Tere', staff)).toBeUndefined(); // two Teres: not guessed
    expect(matchStaff('Mariel', staff)).toBeUndefined();
  });

  it('writes one sale per utak transaction, linked to items and staff, once', async () => {
    await seedIfEmpty('utak');
    await db.users.add({ name: 'Emily Cruz', role: 'cashier', pinHash: 'x', active: true });
    const adobo = (await db.items.filter((i) => i.name === 'Pork Adobo · Ala Carte').first())!;
    expect(adobo).toBeTruthy();
    const movesBefore = await db.moves.count();
    const r = await applyUtakSales([details, header]);
    expect(r).toMatchObject({ added: 4, already: 0, withoutItems: 1, refunded: 1, from: '2026-07-31', to: '2026-12-03', gross: 11000 + 2500 + 2400 });
    expect(r.cashiers.find((c) => c.name === 'Emily')).toMatchObject({ staff: 'Emily Cruz', sales: 2 });
    expect(r.cashiers.find((c) => c.name === 'Tere')!.staff).toBeUndefined();
    expect(r.newItems.map((n) => n.name)).toContain('Skyflakes · Sky Flakes');

    const s1 = (await db.sales.where('uid').equals('utak:sale:1001').first())!;
    expect(s1).toMatchObject({ no: 500, day: '2026-07-31', by: 'Emily Cruz', status: 'ok', source: 'utak', payments: [{ method: 'cash', amount: 11000 }] });
    expect(s1.lines.find((l) => l.name === 'Pork Adobo · Ala Carte')!.itemId).toBe(adobo.id);
    const s2 = (await db.sales.where('uid').equals('utak:sale:1002').first())!;
    expect(s2).toMatchObject({ day: '2026-07-31', by: 'Tere', payments: [{ method: 'gcash_qr', amount: 2500 }] });
    expect(s2.lines).toEqual([expect.objectContaining({ name: 'Plain Rice', qty: 1, price: 2500 })]);
    const s3 = (await db.sales.where('uid').equals('utak:sale:1003').first())!;
    expect(s3).toMatchObject({ status: 'void', voidReason: 'Refunded in utak: Customer changed mind' });
    const sky = (await db.items.get(s3.lines.length ? s3.lines[0].itemId : -1));
    expect(sky).toBeUndefined(); // all refunded: no lines left
    const hidden = (await db.items.filter((i) => i.name === 'Skyflakes · Sky Flakes').first())!;
    expect(hidden).toMatchObject({ active: false, trackStock: false, category: 'Snacks' });
    const s4 = (await db.sales.where('uid').equals('utak:sale:1004').first())!;
    expect(s4).toMatchObject({ lines: [], by: 'Gabriel', totals: { due: 2400 } });
    expect(await db.moves.count()).toBe(movesBefore); // history doesn't touch stock

    const again = await applyUtakSales([details, header]);
    expect(again).toMatchObject({ added: 0, already: 4 });
    expect(await db.sales.where('uid').startsWith('utak:sale:').count()).toBe(4);
  });
});
