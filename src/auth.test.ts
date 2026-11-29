import { beforeEach, describe, expect, it } from 'vitest';
import { can, checkPin, createUser, hashPin, setPin, supervisorByPin, TABS_FOR } from './auth';
import { closeShift, db, openShift, recordSale, resetAll, seedIfEmpty, setActor, stockIn, voidSale } from './db';
import { computeTotals, type Line } from './money';

beforeEach(async () => { setActor(null); await resetAll(); await seedIfEmpty('sample'); });

async function sellTea() {
  const it = (await db.items.filter((i) => i.name === 'Iced tea').first())!;
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: it.price, qty: 1 }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  return recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
}

describe('PINs', () => {
  it('stores a hash, never the PIN, and checks it', async () => {
    const u = await createUser('Ana', 'cashier', '1234');
    const stored = (await db.users.get(u.id!))!;
    expect(JSON.stringify(stored)).not.toContain('1234');
    expect(stored.pinHash).toBe(await hashPin(u.uid!, '1234'));
    expect(await checkPin(stored, '1234')).toBe(true);
    expect(await checkPin(stored, '4321')).toBe(false);
    await setPin(stored, '9999');
    expect(await checkPin((await db.users.get(u.id!))!, '9999')).toBe(true);
  });
  it('rejects short PINs and duplicate names', async () => {
    await expect(createUser('Ben', 'cashier', '12')).rejects.toThrow(/4 to 6/);
    await createUser('Ben', 'cashier', '1111');
    await expect(createUser('ben', 'kitchen', '2222')).rejects.toThrow(/already exists/);
  });
  it('a removed user cannot sign in', async () => {
    const u = await createUser('Cora', 'cashier', '1234');
    await db.users.update(u.id!, { active: false });
    expect(await checkPin((await db.users.get(u.id!))!, '1234')).toBe(false);
  });
  it('only a supervisor PIN approves a void', async () => {
    await createUser('Ana', 'cashier', '1111');
    await createUser('Sup', 'supervisor', '2222');
    expect(await supervisorByPin('1111')).toBeNull();
    expect((await supervisorByPin('2222'))!.name).toBe('Sup');
  });
});

describe('roles', () => {
  it('gives each role its screens and powers', async () => {
    const cashier = await createUser('Ana', 'cashier', '1111');
    const sup = await createUser('Sup', 'supervisor', '2222');
    const auditor = await createUser('iQOR', 'auditor', '3333');
    const kitchen = await createUser('Cook', 'kitchen', '4444');
    expect(can(cashier, 'void')).toBe(false);
    expect(can(sup, 'void')).toBe(true);
    expect(can(kitchen, 'stock')).toBe(true);
    expect(can(kitchen, 'sell')).toBe(false);
    expect(can(auditor, 'stock') || can(auditor, 'sell') || can(auditor, 'editItems')).toBe(false);
    expect(TABS_FOR.cashier).not.toContain('settings');
    expect(TABS_FOR.auditor).toEqual(['sales', 'report', 'inventory']);
  });
});

describe('who did it', () => {
  it('records the cashier on the shift, sale and stock, and the approving supervisor on a void', async () => {
    setActor({ name: 'Ana', role: 'cashier' });
    await openShift(50000);
    const sale = await sellTea();
    await stockIn((await db.items.filter((i) => i.name === 'Pork Adobo').first())!.id!, 3, 'Cooked batch');
    expect((await db.sales.get(sale.id!))!.by).toBe('Ana');
    expect((await db.moves.orderBy('id').last())!.by).toBe('Ana');
    await voidSale(sale.id!, 'Wrong order', 'Sup');
    expect((await db.sales.get(sale.id!))!).toMatchObject({ status: 'void', voidBy: 'Sup', by: 'Ana' });
    setActor({ name: 'Sup', role: 'supervisor' });
    await closeShift(50000);
    const sh = (await db.shifts.toArray())[0];
    expect(sh).toMatchObject({ openedBy: 'Ana', closedBy: 'Sup' });
  });
});

describe('works without HTTPS', () => {
  it('SHA-256 matches the standard test vectors', async () => {
    const { sha256Hex } = await import('./sha256');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    expect(sha256Hex('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
  });
  it('locks a name for a minute after 5 wrong PINs', async () => {
    const { lockedFor } = await import('./auth');
    const u = await createUser('Dani', 'cashier', '1234');
    for (let i = 0; i < 5; i++) expect(await checkPin(u, '0000')).toBe(false);
    expect(lockedFor(u.uid!)).toBeGreaterThan(50);
    expect(await checkPin(u, '1234')).toBe(false); // even the right PIN waits
  });
});
