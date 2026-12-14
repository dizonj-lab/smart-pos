import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
// @ts-ignore plain JS service
import { openStore } from '../server/sync-store.mjs';
// @ts-ignore plain JS service
import { makeServer } from '../server/server.mjs';
import { PosDb } from './db';
import { setSyncConfig, syncNow, unsentSales } from './sync';

let server: any, store: any, url = '';
let n = 0;
let A: PosDb, B: PosDb;
const outlet = () => `outlet-${n}`;

beforeAll(async () => {
  store = openStore();
  server = makeServer(store, { key: 'secret' });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); store.close(); });

async function tablet(name: string) {
  const d = new PosDb(`${name}-${n}`);
  await d.open();
  await setSyncConfig({ enabled: true, url, outlet: outlet(), key: 'secret' }, d);
  return d;
}
const item = (name: string, price = 8500) => ({ name, category: 'Pork', price, cost: 0, unit: 'pc', warm: true, trackStock: true, active: true });

beforeEach(async () => { n++; A = await tablet('A'); B = await tablet('B'); });

describe('sync between two tablets', () => {
  it('carries items, stock, sales with ID photos, and menus, mapping local ids', async () => {
    await B.items.add(item('Something only B has')); // shifts B's local ids so they differ from A's
    const adobo = await A.items.add(item('Pork Adobo'));
    await A.moves.add({ itemId: adobo, type: 'count', qty: 10, at: 1, day: '2026-11-29' });
    await A.moves.add({ itemId: adobo, type: 'sale', qty: -2, at: 2, day: '2026-11-29' });
    const shift = await A.shifts.add({ day: '2026-11-29', openedAt: 1, float: 100000 });
    const photo = new Blob([new Uint8Array([1, 2, 3, 250])], { type: 'image/jpeg' });
    await A.sales.add({ no: 1, at: 2, day: '2026-11-29', mode: 'Dine-in', lines: [{ itemId: adobo, name: 'Pork Adobo', price: 8500, qty: 2 }], totals: { due: 13600 } as any, discount: 'senior', discountInfo: { name: 'Lola', idNo: '123', photo }, payments: [{ method: 'cash', amount: 13600 }], status: 'ok', shiftId: shift });
    await A.menus.put({ day: '2026-11-29', itemIds: [adobo], carried: { [adobo]: 8 } });

    expect((await syncNow(A)).ok).toBe(true);
    const r = await syncNow(B);
    expect(r).toMatchObject({ ok: true });

    const bAdobo = (await B.items.where('uid').equals('item:Pork Adobo').first())!;
    expect(bAdobo.id).not.toBe(adobo);
    const stock = (await B.moves.where('itemId').equals(bAdobo.id!).toArray()).reduce((s, m) => s + m.qty, 0);
    expect(stock).toBe(8);
    const sale = (await B.sales.toArray())[0];
    expect(sale.lines[0].itemId).toBe(bAdobo.id);
    expect(sale.shiftId).toBe((await B.shifts.toArray())[0].id);
    expect(new Uint8Array(await (sale.discountInfo!.photo as Blob).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 250]));
    const menu = (await B.menus.get('2026-11-29'))!;
    expect(menu.itemIds).toEqual([bAdobo.id]);
    expect(menu.carried[bAdobo.id!]).toBe(8);
    // And B's own item reached A.
    await syncNow(A);
    expect(await A.items.where('uid').equals('item:Something only B has').count()).toBe(1);
  });

  it('keeps the newer edit when both tablets change the same item', async () => {
    const a = await A.items.add(item('Bicol Express'));
    await syncNow(A); await syncNow(B);
    const b = (await B.items.where('uid').equals('item:Bicol Express').first())!.id!;
    await A.items.update(a, { price: 9000 });
    await new Promise((r) => setTimeout(r, 5));
    await B.items.update(b, { price: 9500 });
    await syncNow(A); await syncNow(B); await syncNow(A);
    expect((await A.items.get(a))!.price).toBe(9500);
    expect((await B.items.get(b))!.price).toBe(9500);
  });

  it('a voided sale on one tablet shows as void on the other', async () => {
    const id = await A.sales.add({ no: 7, at: 1, day: 'd', mode: 'Take-out', lines: [], totals: { due: 0 } as any, discount: 'none', payments: [], status: 'ok' });
    await syncNow(A); await syncNow(B);
    await A.sales.update(id, { status: 'void', voidReason: 'Wrong order' });
    await syncNow(A); await syncNow(B);
    expect((await B.sales.toArray())[0]).toMatchObject({ no: 7, status: 'void', voidReason: 'Wrong order' });
  });

  it("a fresh tablet's seeded catalog never overwrites the outlet's edits", async () => {
    await A.items.add(item('Tapsilog', 12000)); // a real edit, updatedAt = now
    await syncNow(A);
    await B.items.add({ ...item('Tapsilog', 9900), updatedAt: 1 }); // what seeding does
    await syncNow(B);
    expect((await B.items.where('uid').equals('item:Tapsilog').first())!.price).toBe(12000);
    expect(await B.items.count()).toBe(1);
  });

  it('reports a wrong sync key and keeps the changes for next time', async () => {
    await setSyncConfig({ key: 'nope' }, A);
    await A.items.add(item('Pinakbet'));
    const r = await syncNow(A);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/sync key/);
    await setSyncConfig({ key: 'secret' }, A);
    expect((await syncNow(A)).pushed).toBeGreaterThan(0);
  });

  it('after a week offline, keeps what got through when the Wi-Fi drops halfway, and counts what is waiting', async () => {
    const it0 = await A.items.add(item('Rice'));
    const sale = (no: number) => ({ no, at: no, day: '2026-12-16', mode: 'Dine-in', lines: [{ itemId: it0, name: 'Rice', price: 2000, qty: 1 }], totals: { due: 2000 } as any, discount: 'none', payments: [{ method: 'cash', amount: 2000 }], status: 'ok', updatedAt: Date.now() + no } as any);
    await A.sales.bulkAdd(Array.from({ length: 350 }, (_, i) => sale(i + 1)));
    expect(await unsentSales(A)).toBe(350);
    let calls = 0;
    const flaky: typeof fetch = (u, init) => (String(u).includes('/push') && ++calls === 3 ? Promise.reject(new TypeError('Failed to fetch')) : fetch(u, init));
    const r = await syncNow(A, flaky);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/No connection/);
    const left = await unsentSales(A);
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(350); // the first pieces are kept as sent
    expect((await syncNow(A)).ok).toBe(true);
    expect(await unsentSales(A)).toBe(0);
    await syncNow(B);
    expect(await B.sales.count()).toBe(350);
  });
});

describe('sync store', () => {
  it('ignores older edits and pages through changes', () => {
    const s = openStore();
    expect(s.push('o', 'd', [{ table: 'items', uid: 'x', updatedAt: 5, body: { price: 1 } }])).toBe(1);
    expect(s.push('o', 'd', [{ table: 'items', uid: 'x', updatedAt: 4, body: { price: 2 } }])).toBe(0);
    s.push('o', 'd', Array.from({ length: 5 }, (_, i) => ({ table: 'moves', uid: 'm' + i, updatedAt: 1, body: {} })));
    const p1 = s.pull('o', 0, 4);
    expect(p1.changes[0].body.price).toBe(1);
    expect(p1.more).toBe(true);
    const p2 = s.pull('o', p1.cursor, 4);
    expect(p2.changes).toHaveLength(2);
    expect(p2.more).toBe(false);
    expect(s.pull('other', 0).changes).toHaveLength(0);
    expect(() => s.push('o', 'd', [{ table: 'secrets', uid: 'x', updatedAt: 1 }])).toThrow();
    s.close();
  });
});
