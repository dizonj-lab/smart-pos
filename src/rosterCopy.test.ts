import { beforeEach, describe, expect, it } from 'vitest';
import { createUser } from './auth';
import { copyDayTo, copyPersonTo, copyWeekTo, copyWeekToWeek, mondayOf, setRosterDay } from './attendance';
import { db, resetAll, seedIfEmpty } from './db';

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });
const plan = async (day: string, uid: string) => db.roster.where('uid').equals(`roster:${day}:${uid}`).first();
const PM = [{ start: '19:00', end: '06:00', shift: 'pm' }];
const DAY = [{ start: '04:00', end: '12:00', shift: 'day' }];

describe('copying the roster forward', () => {
  it('copies a day to the next days for current staff only, keeping days already set', async () => {
    const ana = await createUser('Ana', 'cashier', '258014');
    const ben = await createUser('Ben', 'cashier', '258015');
    const old = await createUser('Old', 'cashier', '258016');
    await setRosterDay('2026-12-07', ana.uid!, 'work', PM);
    await setRosterDay('2026-12-07', ben.uid!, 'rest');
    await setRosterDay('2026-12-07', old.uid!, 'work', PM);
    await db.users.update(old.id!, { active: false }); // resigned
    await setRosterDay('2026-12-09', ana.uid!, 'leave'); // already planned
    const r = await copyDayTo('2026-12-07', ['2026-12-08', '2026-12-09', '2026-12-10']);
    expect(r).toMatchObject({ copied: 5, kept: 1 });
    expect(await plan('2026-12-08', ana.uid!)).toMatchObject({ kind: 'work', blocks: PM });
    expect(await plan('2026-12-10', ben.uid!)).toMatchObject({ kind: 'rest' });
    expect((await plan('2026-12-09', ana.uid!))!.kind).toBe('leave');
    expect(await plan('2026-12-08', old.uid!)).toBeUndefined();
  });

  it('replace mode overwrites and clears, so the target matches the copy', async () => {
    const ana = await createUser('Ana', 'cashier', '258014');
    const ben = await createUser('Ben', 'cashier', '258015');
    await setRosterDay('2026-12-07', ana.uid!, 'work', DAY);
    await setRosterDay('2026-12-08', ana.uid!, 'leave');
    await setRosterDay('2026-12-08', ben.uid!, 'work', PM); // Ben has nothing on the 7th
    const r = await copyDayTo('2026-12-07', ['2026-12-08'], 'replace');
    expect(r).toMatchObject({ copied: 1, cleared: 1 });
    expect(await plan('2026-12-08', ana.uid!)).toMatchObject({ kind: 'work', blocks: DAY });
    expect(await plan('2026-12-08', ben.uid!)).toBeUndefined();
  });

  it('copies a whole Monday-to-Sunday week to the next weeks', async () => {
    expect(mondayOf('2026-12-03')).toBe('2026-11-30'); // a Thursday
    expect(mondayOf('2026-12-06')).toBe('2026-11-30'); // Sunday belongs to the week before
    const ana = await createUser('Ana', 'cashier', '258014');
    await setRosterDay('2026-11-30', ana.uid!, 'work', PM);
    await setRosterDay('2026-12-06', ana.uid!, 'rest');
    const r = await copyWeekTo('2026-11-30', 2);
    expect(r.copied).toBe(4);
    expect(await plan('2026-12-07', ana.uid!)).toMatchObject({ kind: 'work' });
    expect(await plan('2026-12-14', ana.uid!)).toMatchObject({ kind: 'work' });
    expect((await plan('2026-12-20', ana.uid!))!.kind).toBe('rest');
    expect(await plan('2026-12-08', ana.uid!)).toBeUndefined();
  });

  it('copies a day to one chosen date, and a week to a chosen week', async () => {
    const ana = await createUser('Ana', 'cashier', '258014');
    await setRosterDay('2026-12-03', ana.uid!, 'work', DAY);
    expect((await copyDayTo('2026-12-03', ['2026-12-24'])).copied).toBe(1);
    expect(await plan('2026-12-24', ana.uid!)).toMatchObject({ kind: 'work', blocks: DAY });
    expect(await plan('2026-12-04', ana.uid!)).toBeUndefined();
    await setRosterDay('2026-11-30', ana.uid!, 'rest');
    const r = await copyWeekToWeek('2026-11-30', mondayOf('2027-01-06'));
    expect(r.copied).toBe(2);
    expect((await plan('2027-01-04', ana.uid!))!.kind).toBe('rest');
    expect((await plan('2027-01-07', ana.uid!))!.kind).toBe('work');
  });

  it("copies one person's row to other current staff over a date range", async () => {
    const ana = await createUser('Ana', 'cashier', '258014');
    const ben = await createUser('Ben', 'cashier', '258015');
    const cy = await createUser('Cy', 'cashier', '258016');
    const old = await createUser('Old', 'cashier', '258017');
    await db.users.update(old.id!, { active: false });
    await setRosterDay('2026-12-07', ana.uid!, 'work', PM);
    await setRosterDay('2026-12-08', ana.uid!, 'rest');
    await setRosterDay('2026-12-08', cy.uid!, 'leave');
    const r = await copyPersonTo(ana.uid!, [ben.uid!, cy.uid!, old.uid!], ['2026-12-07', '2026-12-08', '2026-12-09']);
    expect(r).toMatchObject({ copied: 3, kept: 1 });
    expect(await plan('2026-12-07', ben.uid!)).toMatchObject({ kind: 'work', blocks: PM });
    expect((await plan('2026-12-08', ben.uid!))!.kind).toBe('rest');
    expect((await plan('2026-12-08', cy.uid!))!.kind).toBe('leave');
    expect(await plan('2026-12-07', old.uid!)).toBeUndefined();
    const r2 = await copyPersonTo(ana.uid!, [cy.uid!], ['2026-12-08'], 'replace');
    expect(r2.copied).toBe(1);
    expect((await plan('2026-12-08', cy.uid!))!.kind).toBe('rest');
  });
});
