import { beforeEach, describe, expect, it } from 'vitest';
import { addUser, can, checkPinFormat, resetPinLock, signIn, signOut, updateUser, verifyPin, who } from './auth';
import { closeShift, db, openShift, recordSale, resetAll, seedIfEmpty, voidSale } from './db';
import { computeTotals, type Line } from './money';
import { getActor } from './session';
import { sha256Hex } from './sha256';

beforeEach(async () => { signOut(); resetPinLock(); await resetAll(); await seedIfEmpty(); });

async function sellOne() {
  const it = (await db.items.toCollection().first())!;
  await db.items.update(it.id!, { trackStock: false, price: 5000 });
  const lines: Line[] = [{ itemId: it.id!, name: it.name, price: 5000, qty: 1 }];
  const totals = computeTotals(lines, 'vat12', 0, 'none');
  return recordSale({ mode: 'Dine-in', lines, totals, discount: 'none', payments: [{ method: 'cash', amount: totals.due, tendered: totals.due }] });
}

describe('sha256', () => {
  it('matches known values', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
  });
});

describe('staff and PINs', () => {
  it('rejects weak or malformed PINs', () => {
    for (const p of ['123', '1234567', '12a4', '0000', '1234', '4321']) expect(() => checkPinFormat(p)).toThrow();
    expect(() => checkPinFormat('2580')).not.toThrow();
  });
  it('stores only a salted hash and signs in with the right PIN', async () => {
    const id = await addUser('Ana', 'cashier', '2580');
    const u = (await db.users.get(id))!;
    expect(JSON.stringify(u)).not.toContain('2580');
    await expect(signIn(id, '2581')).rejects.toThrow(/Wrong PIN/);
    const a = await signIn(id, '2580');
    expect(a).toMatchObject({ name: 'Ana', role: 'cashier' });
    expect(getActor()?.uid).toBe(u.uid);
  });
  it('locks for 30 s after 5 wrong PINs', async () => {
    const id = await addUser('Ben', 'cashier', '2580');
    for (let i = 0; i < 4; i++) await expect(verifyPin(id, '9999')).rejects.toThrow(/Wrong PIN/);
    await expect(verifyPin(id, '9999')).rejects.toThrow(/Too many/);
    await expect(verifyPin(id, '2580')).rejects.toThrow(/Too many/); // even the right one, until it cools down
  });
  it('a turned-off person cannot sign in, and the last owner cannot be removed', async () => {
    const o = await addUser('Joel', 'owner', '1357');
    const c = await addUser('Cora', 'cashier', '2468');
    await updateUser(c, { active: false });
    await expect(signIn(c, '2468')).rejects.toThrow(/not found/);
    await expect(updateUser(o, { role: 'cashier' })).rejects.toThrow(/at least one active owner/);
    await expect(updateUser(o, { active: false })).rejects.toThrow(/at least one active owner/);
  });
  it('a new PIN replaces the old one', async () => {
    const id = await addUser('Dina', 'kitchen', '2580');
    await updateUser(id, { pin: '8642' });
    await expect(verifyPin(id, '2580')).rejects.toThrow();
    await expect(verifyPin(id, '8642')).resolves.toBeTruthy();
  });
  it('no duplicate active names', async () => {
    await addUser('Eli', 'cashier', '2580');
    await expect(addUser(' eli ', 'kitchen', '1357')).rejects.toThrow(/already exists/);
  });
});

describe('roles', () => {
  it('cashiers sell but need a supervisor to void; kitchen and auditor cannot sell', () => {
    expect(can('cashier', 'register')).toBe(true);
    expect(can('cashier', 'void')).toBe(false);
    expect(can('supervisor', 'void')).toBe(true);
    expect(can('kitchen', 'register')).toBe(false);
    expect(can('kitchen', 'inventory')).toBe(true);
    expect(can('auditor', 'report')).toBe(true);
    expect(can('auditor', 'register')).toBe(false);
    expect(can('auditor', 'settings')).toBe(false);
    expect(can('owner', 'staff')).toBe(true);
    expect(can('supervisor', 'staff')).toBe(false);
    expect(can(undefined, 'register')).toBe(false);
  });
});

describe('who did what', () => {
  it('records the cashier on sales and shifts, and the approver on voids', async () => {
    const c = await addUser('Ana', 'cashier', '2580');
    const sup = await addUser('Sam', 'supervisor', '1357');
    await signIn(c, '2580');
    await openShift(0);
    const s = await sellOne();
    expect(s.by?.name).toBe('Ana');
    await voidSale(s.id!, 'Wrong order', who((await db.users.get(sup))!));
    const v = (await db.sales.get(s.id!))!;
    expect(v.voidBy?.name).toBe('Ana');
    expect(v.voidApprovedBy?.name).toBe('Sam');
    await closeShift(0);
    const sh = (await db.shifts.toCollection().first())!;
    expect(sh.openedBy?.name).toBe('Ana');
    expect(sh.closedBy?.name).toBe('Ana');
  });
});
