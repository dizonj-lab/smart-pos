import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkPin } from './auth';
import { db, seedIfEmpty } from './db';
import { detectCsv, importStaff, roleFrom, runMigration } from './migration';

const items = readFileSync(new URL('./data/utak-beverages-2026-12-02.csv', import.meta.url), 'utf8');
const details = '"Date","Time","Transaction ID","Receipt No.","Total","Total Cost","Payment Type","Category","Item","Option","Quantity","Price per Unit","Gross Price","Discounted Price","Cashier"\n'
  + '"31 Jul 2026","11:55pm","9001","700","25","10","Cash","Rice","Plain Rice","","1","25","25","25","Emily"\n';
const header = '"Date","Time","Transaction ID","Receipt No.","Source","Cashier","Payment Type","Total"\n"3 Dec 2026","12:19pm","9002","701","In-Store","Mariel","gcash","24"\n';
const staff = 'First Name,Last Name,Position,PIN,Status\nEmily,Cruz,Cashier,,Active\nMariel,Reyes,Store Supervisor,654321,Active\nOld,Timer,Cook,,Resigned\n,,,,\n';

describe('data migration', () => {
  it('recognises each kind of file by its columns', () => {
    expect(detectCsv(items)).toBe('items');
    expect(detectCsv(details)).toBe('sales-details');
    expect(detectCsv(header)).toBe('sales');
    expect(detectCsv(staff)).toBe('staff');
    expect(detectCsv('Name,Role\nAna,Cashier')).toBe('staff');
    expect(detectCsv('foo,bar\n1,2')).toBe('unknown');
  });

  it('maps job titles to groups', () => {
    expect(roleFrom('Store Supervisor')).toBe('supervisor');
    expect(roleFrom('Head Chef')).toBe('supervisor');
    expect(roleFrom('Line cook')).toBe('kitchen');
    expect(roleFrom('Crew')).toBe('cashier');
    expect(roleFrom('Rider', [{ id: 'g-rider', name: 'Rider' }])).toBe('g-rider');
  });

  it('loads items, then staff, then sales, so sales link to the new staff', async () => {
    await seedIfEmpty('utak');
    const r = await runMigration([{ name: 'sales.csv', text: details }, { name: 'header.csv', text: header }, { name: 'staff.csv', text: staff }, { name: 'items.csv', text: items }, { name: 'x.csv', text: 'a,b\n1,2' }]);
    expect(r.files.find((f) => f.name === 'x.csv')!.kind).toBe('unknown');
    expect(r.items!.zeroed).toBe(23);
    expect(r.staff!.added.map((a) => a.name)).toEqual(['Emily Cruz', 'Mariel Reyes']);
    expect(r.staff!.inactive).toEqual(['Old Timer']);
    expect(r.staff!.skipped).toBe(1);
    const mariel = (await db.users.filter((u) => u.name === 'Mariel Reyes').first())!;
    expect(mariel.role).toBe('supervisor');
    expect(await checkPin(mariel, '654321')).toBe(true);
    const emily = (await db.users.filter((u) => u.name === 'Emily Cruz').first())!;
    expect(await checkPin(emily, '123456')).toBe(true);
    expect(r.sales!.cashiers.map((c) => c.staff).sort()).toEqual(['Emily Cruz', 'Mariel Reyes']);
    expect((await db.sales.where('uid').equals('utak:sale:9001').first())!.by).toBe('Emily Cruz');

    const again = await importStaff(staff);
    expect(again.added).toEqual([]);
    expect(again.existing).toEqual(['Emily Cruz', 'Mariel Reyes']);
  });

  it('links sales loaded before the cashier was added, when the sales are loaded again', async () => {
    const tere = '"Date","Time","Transaction ID","Receipt No.","Source","Cashier","Payment Type","Total"\n"3 Dec 2026","1:00pm","9100","800","In-Store","Tere","Cash","50"\n';
    await runMigration([{ name: 't.csv', text: tere }]);
    expect((await db.sales.where('uid').equals('utak:sale:9100').first())!.by).toBe('Tere');
    await importStaff('Name,Role\nTere Santos,Cashier\n');
    const r = await runMigration([{ name: 't.csv', text: tere }]);
    expect(r.sales).toMatchObject({ added: 0, already: 1, relinked: 1 });
    expect((await db.sales.where('uid').equals('utak:sale:9100').first())!.by).toBe('Tere Santos');
  });
});
