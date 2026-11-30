import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
// @ts-ignore plain JS service
import { openStore } from '../server/sync-store.mjs';
// @ts-ignore plain JS service
import { makeServer } from '../server/server.mjs';
import { addToMenu, db, openShift, resetAll, seedIfEmpty, setCount, today } from './db';
import { setSyncConfig } from './sync';
import { activeOrders, buildShop, linkSale, ordersTick, updateOrder } from './weborders';

let server: any, store: any, url = '';
let n = 0;
const outlet = () => `shop-${n}`;
beforeAll(async () => {
  store = openStore();
  server = makeServer(store, { key: 'secret' });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); store.close(); });

const post = (path: string, body: unknown) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

beforeEach(async () => {
  n++;
  await resetAll(); await seedIfEmpty('sample');
  await setSyncConfig({ enabled: true, url, outlet: outlet(), key: 'secret' });
  const adobo = (await db.items.filter((i) => i.name === 'Pork Adobo').first())!;
  const m = (await db.menus.get(await today()))!;
  if (m) await db.menus.put({ ...m, itemIds: [adobo.id!] }); else await addToMenu(await today(), [adobo.id!]);
  await db.items.update(adobo.id!, { halfPrice: 5000 });
  await openShift(0);
  await setCount(adobo.id!, 3);
  await db.settings.update('main', { webOrders: true });
});

describe('web ordering', () => {
  it("publishes tonight's menu, and is closed while web orders are off", async () => {
    const shop = await buildShop();
    expect(shop.open).toBe(true);
    expect(shop.items.map((i) => i.name)).toEqual(['Pork Adobo']);
    expect(shop.items[0]).toMatchObject({ left: 3, halfPrice: 5000 });
    await db.settings.update('main', { webOrders: false });
    expect((await buildShop()).open).toBe(false);
  });

  it('a phone orders, the tablet accepts, rings it up, marks it ready and hands it over', async () => {
    await ordersTick();
    const pub = await fetch(`${url}/shop?outlet=${outlet()}`).then((r) => r.json());
    expect(pub.open).toBe(true);
    const uid = pub.items[0].uid;
    // Prices come from the shop, not the phone; the stock limit holds.
    const tooMany = await post('/order', { outlet: outlet(), name: 'Rina', lines: [{ uid, qty: 4 }] });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error).toContain('Only 3');
    const ok = await post('/order', { outlet: outlet(), name: 'Rina', phone: '0917 123 4567', pay: 'pickup', lines: [{ uid, qty: 2, price: 1 }, { uid, qty: 1, half: true }] });
    expect(ok.status).toBe(200);
    expect(ok.body.total).toBe(2 * pub.items[0].price + 5000);

    await ordersTick();
    const [o] = await activeOrders();
    expect(o).toMatchObject({ code: ok.body.code, status: 'new', name: 'Rina', phone: '09171234567' });
    expect(o).not.toHaveProperty('ip');

    await updateOrder(o.id, { status: 'accepted' });
    await linkSale((await db.weborders.get(o.id))!, 42, 'Ana');
    await updateOrder(o.id, { status: 'ready' });
    const seen = await fetch(`${url}/order?id=${o.id}&token=${ok.body.token}`).then((r) => r.json());
    expect(seen).toMatchObject({ status: 'ready', code: ok.body.code });
    expect((await fetch(`${url}/order?id=${o.id}&token=wrong`)).status).toBe(404);
    await updateOrder(o.id, { status: 'done' });
    expect(await activeOrders()).toEqual([]);
    expect((await db.weborders.get(o.id))).toMatchObject({ status: 'done', saleNo: 42, by: 'Ana' });
  });

  it('turns orders away when the store is closed or the item is gone', async () => {
    await ordersTick();
    const uid = (await buildShop()).items[0].uid;
    expect((await post('/order', { outlet: outlet(), name: 'X', lines: [{ uid: 'item:nope', qty: 1 }] })).body.error).toContain('no longer on the menu');
    expect((await post('/order', { outlet: outlet(), name: '', lines: [{ uid, qty: 1 }] })).body.error).toContain('name');
    await db.settings.update('main', { webOrders: false });
    await ordersTick();
    expect((await post('/order', { outlet: outlet(), name: 'X', lines: [{ uid, qty: 1 }] })).body.error).toContain('not taking');
    expect((await post('/order', { outlet: 'nowhere', name: 'X', lines: [{ uid, qty: 1 }] })).body.error).toContain('does not take');
  });

  it('tablet endpoints need the sync key', async () => {
    expect((await fetch(`${url}/orders?outlet=${outlet()}`)).status).toBe(401);
    expect((await post('/shop', { outlet: outlet(), shop: { open: true, items: [] } })).status).toBe(401);
  });
});
