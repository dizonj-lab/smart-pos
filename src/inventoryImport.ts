import { db, onHand, today, type Item } from './db';
import { parseUtakItems } from './importUtak';

export interface InventoryImportResult { added: number; updated: number; counted: number; zeroed: number; skipped: number }

/**
 * Brings a utak Items export into inventory: prices and costs are updated for items already here (matched by
 * name), new items are added, and every stock-tracked item in the file gets a count. utak's morning counts are
 * mostly negative because utak let sales go below zero, so a negative (or blank) count starts at zero.
 */
export async function applyUtakInventory(csv: string): Promise<InventoryImportResult> {
  const r = parseUtakItems(csv);
  const day = await today();
  const now = Date.now();
  const res: InventoryImportResult = { added: 0, updated: 0, counted: 0, zeroed: 0, skipped: r.skipped.length };
  await db.transaction('rw', db.items, db.moves, async () => {
    const all = await db.items.toArray();
    const byName = new Map(all.map((i) => [i.name.toLowerCase(), i]));
    for (const it of r.items) {
      let cur = byName.get(it.name.toLowerCase());
      if (cur) {
        if (cur.price !== it.price || cur.cost !== it.cost) { await db.items.update(cur.id!, { price: it.price, cost: it.cost || cur.cost }); res.updated++; }
      } else {
        const id = (await db.items.add(it as Item)) as number;
        cur = { ...(it as Item), id }; byName.set(it.name.toLowerCase(), cur); res.added++;
      }
      if (!cur.trackStock) continue;
      const target = r.morning[it.name] ?? 0;
      const have = await onHand(cur.id!);
      if (target === 0) res.zeroed++; else res.counted++;
      if (have !== target) await db.moves.add({ itemId: cur.id!, type: 'count', qty: target - have, at: now, day, note: target ? 'From utak (morning count)' : 'From utak: negative count set to 0' });
    }
  });
  return res;
}
