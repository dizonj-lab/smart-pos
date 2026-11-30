import { beforeEach, describe, expect, it } from 'vitest';
import { FORGOT_AFTER_MS, fixTime, hoursText, isForgotten, minutes, openRecord, punch, records, toCsv } from './attendance';
import { createUser } from './auth';
import { db, resetAll, seedIfEmpty, setActor } from './db';

const H = 3600_000;
beforeEach(async () => { setActor(null); await resetAll(); await seedIfEmpty('sample'); });

describe('attendance', () => {
  it('times in, then out, and counts the hours', async () => {
    const ana = await createUser('Ana', 'cashier', '111111');
    const t0 = Date.now() - 9 * H;
    expect((await punch(ana, t0)).kind).toBe('in');
    expect(await openRecord(ana.uid!, t0 + H)).toBeTruthy();
    const out = await punch(ana, t0 + 8 * H + 30 * 60_000);
    expect(out.kind).toBe('out');
    expect(minutes(out.rec)).toBe(510);
    expect(hoursText(510)).toBe('8 hr 30 min');
  });
  it('ignores a second tap within a minute', async () => {
    const ana = await createUser('Ana', 'cashier', '111111');
    const t0 = Date.now();
    await punch(ana, t0);
    expect((await punch(ana, t0 + 20_000)).kind).toBe('again');
    expect(await db.attendance.count()).toBe(1);
  });
  it('a forgotten time-out does not block the next time-in, and a supervisor can fix it', async () => {
    const ana = await createUser('Ana', 'cashier', '111111');
    const t0 = Date.now() - 30 * H;
    await punch(ana, t0);
    const next = await punch(ana, t0 + FORGOT_AFTER_MS + H);
    expect(next.kind).toBe('in');
    const old = (await db.attendance.orderBy('in').first())!;
    expect(isForgotten(old)).toBe(true);
    await expect(fixTime(old.id!, { out: t0 - 1 })).rejects.toThrow(/after time in/);
    setActor({ name: 'Sup', role: 'supervisor' });
    await fixTime(old.id!, { out: t0 + 8 * H });
    expect((await db.attendance.get(old.id!))).toMatchObject({ out: t0 + 8 * H, fixedBy: 'Sup' });
  });
  it('lists one person only when asked, and exports CSV', async () => {
    const ana = await createUser('Ana', 'cashier', '111111');
    const ben = await createUser('Ben', 'kitchen', '222222');
    const t0 = Date.now() - 5 * H;
    await punch(ana, t0); await punch(ben, t0 + 1000); await punch(ana, t0 + 4 * H);
    const mine = await records(t0 - H, ana.uid!);
    expect(mine.every((r) => r.name === 'Ana')).toBe(true);
    expect(await records(t0 - H)).toHaveLength(2);
    expect(toCsv(mine)).toMatch(/^Name,Business day,Time in,Time out,Hours,Fixed by\r\nAna,.*,4\.00,$/);
  });
});
