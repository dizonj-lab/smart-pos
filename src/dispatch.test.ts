import { beforeEach, describe, expect, it } from 'vitest';
import { decideLine, openDispatches, pendingCount, sendDispatch } from './batches';
import { db, onHand, resetAll, seedIfEmpty } from './db';

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });

describe('deliveries sent by the kitchen', () => {
  it('shows dishes coming; accepting adds stock with the comment, turning away needs a reason and adds nothing', async () => {
    const [adobo, bicol] = await db.items.toArray();
    const before = [await onHand(adobo.id!), await onHand(bicol.id!)];
    await sendDispatch({ from: 'Ernie Salazar', lines: [{ item: adobo, portions: 10, grams: 2500 }, { item: bicol, portions: 6 }] });
    let open = await openDispatches();
    expect(pendingCount(open)).toBe(2);
    await decideLine(open[0].id!, 0, true, 'tray a bit light');
    expect(await onHand(adobo.id!)).toBe(before[0] + 10);
    const mv = (await db.moves.where('itemId').equals(adobo.id!).toArray()).find((m) => m.batch);
    expect(mv?.batch?.from).toBe('Ernie Salazar');
    expect(mv?.note).toContain('tray a bit light');
    await expect(decideLine(open[0].id!, 1, false, ' ')).rejects.toThrow(/why/i);
    await decideLine(open[0].id!, 1, false, 'Not hot enough');
    expect(await onHand(bicol.id!)).toBe(before[1]);
    open = await openDispatches();
    expect(pendingCount(open)).toBe(0);
    const d = (await db.dispatches.toArray())[0];
    expect(d.status).toBe('closed');
    expect(d.lines[1]).toMatchObject({ state: 'denied', reason: 'Not hot enough' });
    await expect(decideLine(d.id!, 0, true)).rejects.toThrow(/already/);
  });

  it('needs who brings it and at least one dish', async () => {
    const [adobo] = await db.items.toArray();
    await expect(sendDispatch({ from: '', lines: [{ item: adobo, portions: 3 }] })).rejects.toThrow(/who/i);
    await expect(sendDispatch({ from: 'Ramon', lines: [{ item: adobo, portions: 0 }] })).rejects.toThrow(/at least one/i);
  });
});
