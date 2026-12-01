import { beforeEach, describe, expect, it } from 'vitest';
import { createUser } from './auth';
import { copyFourWeeksBack, dayResult, decideFix, punchAllowed, requestFix, scheduleNote, setRosterDay } from './attendance';
import { db, DEFAULT_SETTINGS, DEVICE, resetAll, seedIfEmpty, today } from './db';

beforeEach(async () => { await resetAll(); await seedIfEmpty('sample'); });
const at = (day: string, hh: number, mm = 0, next = false) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d + (next ? 1 : 0), hh, mm).getTime(); };

describe('roster and time against it', () => {
  it('a rostered PM shift worked on time pays 10 h (8 + 2 OT); a fix request changes nothing until approved', async () => {
    const u = await createUser('Ana', 'cashier', '258014');
    const day = '2026-12-01';
    await setRosterDay(day, u.uid!, 'work', [{ start: '19:00', end: '06:00', shift: 'pm' }]);
    const rec = { userUid: u.uid!, name: 'Ana', day, in: at(day, 18, 58) };
    const id = await db.attendance.add(rec);
    // forgot to time out: open, nothing paid yet
    expect((await dayResult(u.uid!, day, at(day, 7, 0, true))).result.paidMin).toBe(0);
    await requestFix(u, day, { attendanceUid: (await db.attendance.get(id))!.uid, wantOut: at(day, 6, 2, true), reason: 'Forgot to time out' });
    const fx = (await db.fixes.toArray())[0];
    expect(fx.status).toBe('pending');
    await decideFix(fx.id!, true);
    expect((await db.attendance.get(id))!.out).toBe(at(day, 6, 2, true));
    const r = (await dayResult(u.uid!, day)).result;
    expect(r).toMatchObject({ paidMin: 600, regularMin: 480, otMin: 120 });
  });

  it('the punch screen says on time, late with the charged minutes, or not on the roster', async () => {
    const u = await createUser('Ben', 'cashier', '258014');
    const day = await today();
    expect(await scheduleNote(u.uid!, Date.now())).toMatch(/not on today's roster/);
    await setRosterDay(day, u.uid!, 'work', [{ start: '19:00', end: '06:00' }]);
    const start = (await dayResult(u.uid!, day)).result.blocks[0].start;
    expect(await scheduleNote(u.uid!, start + 5 * 60_000)).toMatch(/within the 10-minute grace/);
    expect(await scheduleNote(u.uid!, start + 11 * 60_000)).toMatch(/Late 11 min · counted as 15 min/);
    expect(await scheduleNote(u.uid!, start - 3 * 3600_000)).toMatch(/^Early · your block starts .*not paid/);
  });

  it('copies a month of patterns from 4 weeks back', async () => {
    const u = await createUser('Cora', 'kitchen', '258014');
    await setRosterDay('2026-11-03', u.uid!, 'work', [{ start: '04:00', end: '12:00' }]);
    await copyFourWeeksBack(['2026-12-01']);
    const copy = await db.roster.where('uid').equals(`roster:2026-12-01:${u.uid}`).first();
    expect(copy?.blocks[0]).toMatchObject({ start: '04:00', end: '12:00' });
  });

  it('time in only on allowed tablets and near the outlet', async () => {
    await db.settings.put({ ...DEFAULT_SETTINGS, punchDevices: { on: true, allowed: [] } });
    expect(await punchAllowed()).toMatchObject({ ok: false });
    await db.settings.put({ ...DEFAULT_SETTINGS, punchDevices: { on: true, allowed: [{ id: DEVICE, name: 'Door' }] }, punchPlace: { on: true, lat: 14.6, lon: 121.0, radiusM: 100 } });
    expect(await punchAllowed(async () => ({ lat: 14.6003, lon: 121.0 }))).toEqual({ ok: true });
    const far = await punchAllowed(async () => ({ lat: 14.61, lon: 121.0 }));
    expect(far.ok).toBe(false);
    expect((far as any).why).toMatch(/within 100 m/);
  });
});

describe('today board, performance and the period spreadsheet', () => {
  it('shows who is missing and who is in, scores the period, and lists each day in the CSV', async () => {
    const ana = await createUser('Ana', 'cashier', '258014');
    const ben = await createUser('Ben', 'cashier', '258014');
    const day = await today();
    await setRosterDay(day, ana.uid!, 'work', [{ start: '19:00', end: '06:00' }]);
    await setRosterDay(day, ben.uid!, 'rest');
    const start = (await dayResult(ana.uid!, day)).result.blocks[0].start;
    const { todayBoard, teamPerformance, periodCsv } = await import('./attendance');
    const s1 = (await todayBoard(start + 20 * 60_000)).rows;
    expect(s1.find((r) => r.user.name === 'Ana')!.state).toMatchObject({ kind: 'missing', minLate: 20 });
    expect(s1.find((r) => r.user.name === 'Ben')!.state).toEqual({ kind: 'off', why: 'rest' });
    const id = await db.attendance.add({ userUid: ana.uid!, name: 'Ana', day, in: start + 20 * 60_000 });
    expect((await todayBoard(start + 3600_000)).rows.find((r) => r.user.name === 'Ana')!.state).toMatchObject({ kind: 'in', lateMin: 20 });
    await db.attendance.update(id, { out: start + 11 * 3600_000 });
    const perf = await teamPerformance([day], start + 12 * 3600_000);
    expect(perf.find((p) => p.user.name === 'Ana')!.perf).toMatchObject({ present: 1, late: 1, punctualPct: 0, attendancePct: 100, chargedLateMin: 30 });
    const csv = await periodCsv({ from: day, to: day }, start + 12 * 3600_000);
    expect(csv.split('\n')[0]).toMatch(/^Name,Day,Roster/);
    expect(csv).toMatch(new RegExp(`Ana,${day},work,19:00-06:00,19:20,06:00,20,30,0,`));
    expect(csv).toMatch(new RegExp(`Ben,${day},rest,.*,rest`));
  });
});
