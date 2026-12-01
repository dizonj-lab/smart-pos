import { beforeEach, describe, expect, it } from 'vitest';
import { can, checkPin, createUser, hashPin, ROLE_NAMES, setAccess, setPin, supervisorByPin, tabsFor } from './auth';
import { closeShift, db, openShift, recordSale, resetAll, seedIfEmpty, setActor, stockIn, voidSale } from './db';
import { computeTotals, type Line } from './money';

beforeEach(async () => { setActor(null); setAccess({}); await resetAll(); await seedIfEmpty('sample'); });

async function sellTea() {
  const it = (await db.items.filter((i) => i.name === 'Iced tea').first())!;
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: it.price, qty: 1 }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  return recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
}

describe('PINs', () => {
  it('stores a hash, never the PIN, and checks it', async () => {
    const u = await createUser('Ana', 'cashier', '123434');
    const stored = (await db.users.get(u.id!))!;
    expect(JSON.stringify(stored)).not.toContain('123434');
    expect(stored.pinHash).toBe(await hashPin(u.uid!, '123434'));
    expect(await checkPin(stored, '123434')).toBe(true);
    expect(await checkPin(stored, '432121')).toBe(false);
    await setPin(stored, '999999');
    expect(await checkPin((await db.users.get(u.id!))!, '999999')).toBe(true);
  });
  it('rejects short PINs and duplicate names', async () => {
    await expect(createUser('Ben', 'cashier', '12')).rejects.toThrow(/6 digits/);
    await createUser('Ben', 'cashier', '111111');
    await expect(createUser('ben', 'kitchen', '222222')).rejects.toThrow(/already exists/);
  });
  it('a removed user cannot sign in', async () => {
    const u = await createUser('Cora', 'cashier', '123434');
    await db.users.update(u.id!, { active: false });
    expect(await checkPin((await db.users.get(u.id!))!, '123434')).toBe(false);
  });
  it('only a supervisor PIN approves a void', async () => {
    await createUser('Ana', 'cashier', '111111');
    await createUser('Sup', 'supervisor', '222222');
    expect(await supervisorByPin('111111')).toBeNull();
    expect((await supervisorByPin('222222'))!.name).toBe('Sup');
  });
});

describe('roles', () => {
  it('gives each role its screens and powers', async () => {
    const cashier = await createUser('Ana', 'cashier', '111111');
    const sup = await createUser('Sup', 'supervisor', '222222');
    const auditor = await createUser('iQOR', 'auditor', '333333');
    const kitchen = await createUser('Cook', 'kitchen', '444444');
    expect(can(cashier, 'void')).toBe(false);
    expect(can(sup, 'void')).toBe(true);
    expect(can(kitchen, 'stock')).toBe(true);
    expect(can(kitchen, 'sell')).toBe(false);
    expect(can(auditor, 'stock') || can(auditor, 'sell') || can(auditor, 'editItems')).toBe(false);
    expect(tabsFor('cashier')).not.toContain('settings');
    expect(tabsFor('auditor')).toEqual(['sales', 'monitor', 'report', 'inventory']);
  });
});

describe('6-digit PINs', () => {
  it('only takes exactly 6 digits for new or changed PINs', async () => {
    await expect(createUser('Ana', 'cashier', '1234')).rejects.toThrow(/6 digits/);
    await expect(createUser('Ana', 'cashier', '1234567')).rejects.toThrow(/6 digits/);
    const u = await createUser('Ana', 'cashier', '123456');
    await expect(setPin(u, '12345')).rejects.toThrow(/6 digits/);
  });
  it('still lets an older 4-digit PIN sign in, so that person can choose a new one', async () => {
    const u = await createUser('Old', 'cashier', '123456');
    await db.users.update(u.id!, { pinHash: await hashPin(u.uid!, '4321') }); // made before PINs were 6 digits
    const old = (await db.users.get(u.id!))!;
    expect(await checkPin(old, '4321')).toBe(true);
    await setPin(old, '654321');
    expect(await checkPin((await db.users.get(u.id!))!, '654321')).toBe(true);
  });
});

describe('role access set in Settings', () => {
  it('follows what the supervisor ticked, and never takes anything from the supervisor', async () => {
    const kitchen = await createUser('Cook', 'kitchen', '444444');
    const sup = await createUser('Sup', 'supervisor', '222222');
    setAccess({
      access: { kitchen: { tabs: ['inventory'], perms: ['stock', 'void'] }, supervisor: { tabs: ['menu'], perms: [] } },
      roleNames: { kitchen: 'Kitchen manager' },
    });
    expect(tabsFor('kitchen')).toEqual(['inventory']);
    expect(can(kitchen, 'void')).toBe(true);
    expect(can(kitchen, 'menu')).toBe(false);
    expect(ROLE_NAMES.kitchen).toBe('Kitchen manager');
    expect(ROLE_NAMES.cashier).toBe('Cashier');
    expect(tabsFor('supervisor')).toContain('settings');
    expect(can(sup, 'void')).toBe(true);
    expect(tabsFor('cashier')).toContain('register'); // untouched roles keep the standard pages
    expect((await supervisorByPin('444444'))!.name).toBe('Cook'); // anyone allowed to void can approve one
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
    const u = await createUser('Dani', 'cashier', '123434');
    for (let i = 0; i < 5; i++) expect(await checkPin(u, '000000')).toBe(false);
    expect(lockedFor(u.uid!)).toBeGreaterThan(50);
    expect(await checkPin(u, '123434')).toBe(false); // even the right PIN waits
  });
});

describe('user groups (RBAC)', () => {
  it('custom groups get only what the supervisor ticks; removed groups fall back to Attendance only', async () => {
    const { allRoles, tabsFor, permsFor, roleName, can } = await import('./auth');
    setAccess({ groups: [{ id: 'g-rider', name: 'Rider' }], access: { 'g-rider': { tabs: ['attendance', 'sales'], perms: ['sell'] } } });
    expect(allRoles()).toEqual(['supervisor', 'cashier', 'kitchen', 'auditor', 'g-rider']);
    expect(roleName('g-rider')).toBe('Rider');
    expect(tabsFor('g-rider')).toEqual(['attendance', 'sales']);
    expect(can({ role: 'g-rider' } as any, 'sell')).toBe(true);
    expect(can({ role: 'g-rider' } as any, 'void')).toBe(false);
    setAccess({});
    expect(tabsFor('g-rider')).toEqual(['attendance']);
    expect(permsFor('g-rider')).toEqual([]);
    expect(roleName('g-rider')).toBe('Removed group');
    expect(tabsFor('supervisor')).toContain('settings');
  });
});
