/**
 * Demo data for showing Smart-PoS to vendors and principals: a month of a busy night-time canteen.
 *
 *  - 26 staff: 20 at the counter (supervisor, cashiers and service crew on the PM shift 7 PM to 4 AM and the
 *    Day shift 4 AM to 12 PM) and 6 chefs (3 cook 11 AM to 6 PM for the 6:30 PM delivery, 3 cook 8 PM to
 *    3:30 AM for the 11 PM and 3 AM deliveries).
 *  - A roster for every day, with rest days and some leave; time in and out with the usual mix of on time,
 *    late, early out, absences and forgotten time-outs; time-fix requests, approved and pending.
 *  - Every night: a menu, three deliveries (6:30 PM, 11 PM, 3 AM), sales through the night on two cash
 *    drawers with blind counts, a few voids, and the 12 PM leftover log.
 *
 * It replaces this tablet's data and moves it to its own outlet code, so it never mixes with a real outlet.
 * Records have fixed ids, so loading it on several tablets the same day merges instead of doubling.
 */
import { hashPin } from './auth';
import { ACTIONS, type LeftoverInfo } from './batches';
import { addDays, db, DEFAULT_SETTINGS, seedIfEmpty, SYNCED, type Attendance, type Item, type Payment, type RosterDay, type Sale, type Settings, type Shift, type StockMove, type TimeFix, type User } from './db';
import { businessDayOf, computeTotals, type DiscountKind, type Line } from './money';
import { blockSpan } from './timecalc';

export const DEMO_OUTLET = 'kusinaku-demo';
export const DEMO_PINS = { supervisor: '999999', staff: '123456' };
const DAYS_BACK = 30;
const SERVING_G = 250;

type Team = 'pm' | 'day' | 'chefA' | 'chefB';
interface Person { name: string; role: string; team: Team; late: number; absent: number }

/** Each person has habits, so the performance page has a clear best and worst. */
const STAFF: Person[] = [
  { name: 'Maria Santos', role: 'supervisor', team: 'pm', late: 0.03, absent: 0 },
  { name: 'Ben Reyes', role: 'supervisor', team: 'day', late: 0.05, absent: 0 },
  { name: 'Ana Cruz', role: 'cashier', team: 'pm', late: 0.05, absent: 0.01 },
  { name: 'Liza Garcia', role: 'cashier', team: 'pm', late: 0.25, absent: 0.03 },
  { name: 'Rhea Mendoza', role: 'cashier', team: 'pm', late: 0.08, absent: 0.02 },
  { name: 'Joy Bautista', role: 'cashier', team: 'day', late: 0.04, absent: 0.01 },
  { name: 'Carlo Ramos', role: 'cashier', team: 'day', late: 0.12, absent: 0.05 },
  { name: 'Grace Villanueva', role: 'cashier', team: 'day', late: 0.06, absent: 0.01 },
  { name: 'Mark Aquino', role: 'crew', team: 'pm', late: 0.1, absent: 0.02 },
  { name: 'Jun Dela Cruz', role: 'crew', team: 'pm', late: 0.35, absent: 0.06 },
  { name: 'Paolo Torres', role: 'crew', team: 'pm', late: 0.07, absent: 0.02 },
  { name: 'Kim Soriano', role: 'crew', team: 'pm', late: 0.05, absent: 0.01 },
  { name: 'Dina Castro', role: 'crew', team: 'pm', late: 0.15, absent: 0.03 },
  { name: 'Nina Flores', role: 'crew', team: 'day', late: 0.05, absent: 0.01 },
  { name: 'Rico Castillo', role: 'crew', team: 'day', late: 0.3, absent: 0.04 },
  { name: 'Tess Navarro', role: 'crew', team: 'day', late: 0.06, absent: 0.02 },
  { name: 'Allan Gomez', role: 'crew', team: 'day', late: 0.09, absent: 0.02 },
  { name: 'Weng Manalo', role: 'crew', team: 'day', late: 0.04, absent: 0.01 },
  { name: 'Jessa Lopez', role: 'crew', team: 'pm', late: 0.08, absent: 0.02 },
  { name: 'Ivy Morales', role: 'crew', team: 'day', late: 0.1, absent: 0.03 },
  { name: 'Ramon Lim', role: 'kitchen', team: 'chefA', late: 0.04, absent: 0.01 },
  { name: 'Dante Ocampo', role: 'kitchen', team: 'chefA', late: 0.1, absent: 0.02 },
  { name: 'Lorna Pascual', role: 'kitchen', team: 'chefA', late: 0.05, absent: 0.01 },
  { name: 'Ernie Salazar', role: 'kitchen', team: 'chefB', late: 0.06, absent: 0.01 },
  { name: 'Mila Domingo', role: 'kitchen', team: 'chefB', late: 0.2, absent: 0.03 },
  { name: 'Toni Rivera', role: 'kitchen', team: 'chefB', late: 0.05, absent: 0.02 },
];

const BLOCK: Record<Team, { start: string; end: string; shift?: string }> = {
  pm: { start: '19:00', end: '04:00', shift: 'pm' },
  day: { start: '04:00', end: '12:00', shift: 'day' },
  chefA: { start: '11:00', end: '18:00' },
  chefB: { start: '20:00', end: '03:30' },
};

const DISHES = ['Beef Kaldereta', 'Bicol Express', 'Chicken Adobo', 'Menudo', 'Fried Chicken', 'Pinakbet', 'Beef Tapa', 'Chicken Afritada',
  'Lechon Kawali', 'Chicken Curry', 'Grilled Liempo', 'Chopsuey', 'Tinolang Manok', 'Ginataang Kalabasa'];

/** Orders per hour through the night: busy from 10 PM to 2 AM, a second wave at the 6 AM shift change. */
const ORDERS_PER_HOUR: Record<number, number> = { 19: 4, 20: 7, 21: 10, 22: 15, 23: 17, 0: 17, 1: 15, 2: 12, 3: 9, 4: 7, 5: 10, 6: 12, 7: 9, 8: 5, 9: 3, 10: 3, 11: 2 };

/** A seeded random generator, so the same day gives the same demo on every tablet. */
function rng(seed: string) {
  let a = [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0, 1779033703);
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const MIN = 60_000;

/** Replaces this tablet's data with the demo and switches it to the demo outlet code. Returns what was made. */
export async function loadDemo(now = Date.now()) {
  // 1. Empty every table but keep the sync settings, then point sync at the demo outlet before anything is written.
  await db.transaction('rw', [...SYNCED.map((t) => db.table(t)), db.weborders], async () => {
    for (const t of [...SYNCED, 'weborders']) await db.table(t).clear();
  });
  const cfg = ((await db.meta.get('sync.config'))?.value ?? {}) as object;
  await db.meta.put({ key: 'sync.config', value: { enabled: true, url: '/api', key: '', ...cfg, outlet: DEMO_OUTLET } });
  await db.meta.delete('sync.pushedAt');

  // 2. The utak catalog, then the outlet settings.
  await seedIfEmpty('utak');
  const R = rng('demo:' + new Date(now).toDateString());
  const pick = <T,>(a: T[]) => a[Math.floor(R() * a.length)];
  const between = (lo: number, hi: number) => lo + Math.floor(R() * (hi - lo + 1));

  const settings: Settings = {
    ...DEFAULT_SETTINGS, outlet: 'Kusinaku Demo Outlet', updatedAt: undefined,
    shifts: [{ id: 'pm', name: 'PM shift', start: '19:00', end: '04:00' }, { id: 'day', name: 'Day shift', start: '04:00', end: '12:00' }],
    dayStartsWith: 'pm', blindCount: true, secondCount: true,
    groups: [{ id: 'crew', name: 'Service crew' }],
    access: { crew: { tabs: ['attendance'], perms: [] } },
  };
  await db.settings.put(settings);
  const startHour = 19, closeHour = 12;
  const dayOf = (ms: number) => businessDayOf(new Date(ms), startHour, closeHour);
  const today = dayOf(now);
  const first = addDays(today, -DAYS_BACK);

  // 3. Staff.
  const users: (User & { p: Person })[] = [];
  for (let i = 0; i < STAFF.length; i++) {
    const p = STAFF[i];
    const uid = `demo:user:${i}`;
    users.push({ uid, name: p.name, role: p.role, active: true, pinHash: await hashPin(uid, p.role === 'supervisor' ? DEMO_PINS.supervisor : DEMO_PINS.staff), p });
  }
  await db.users.bulkAdd(users.map(({ p: _p, ...u }) => u));
  const sup = (team: Team) => users.find((u) => u.p.team === team && u.role === 'supervisor')?.name ?? 'Maria Santos';

  // 4. Roster: everyone works their team's block, with one rest day a week (staggered) and a few leaves.
  const rosterEnd = (() => { const [y, m] = today.split('-').map(Number); const last = new Date(y, m, 0); return addDays(`${y}-${String(m).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`, 7); })();
  const roster: RosterDay[] = [];
  const leave = new Set<string>();
  for (const i of [3, 9, 14]) { const d = addDays(today, -between(4, 25)); leave.add(`${i}:${d}`); leave.add(`${i}:${addDays(d, 1)}`); }
  const plans = new Map<string, RosterDay>();
  for (let d = first; d <= rosterEnd; d = addDays(d, 1)) {
    const dow = new Date(d + 'T12:00').getDay();
    users.forEach((u, i) => {
      const kind: RosterDay['kind'] = leave.has(`${i}:${d}`) ? 'leave' : dow === (i * 3) % 7 ? 'rest' : 'work';
      const r: RosterDay = { uid: `roster:${d}:${u.uid}`, day: d, userUid: u.uid!, kind, blocks: kind === 'work' ? [BLOCK[u.p.team]] : [] };
      roster.push(r); plans.set(`${d}:${u.uid}`, r);
    });
  }
  await db.roster.bulkAdd(roster);

  // 5. Time in and out, and time-fix requests.
  const att: Attendance[] = [];
  const fixes: TimeFix[] = [];
  for (let d = first; d <= today; d = addDays(d, 1)) {
    users.forEach((u, i) => {
      const plan = plans.get(`${d}:${u.uid}`);
      if (plan?.kind !== 'work') return;
      const span = blockSpan(d, plan.blocks[0], startHour, closeHour);
      if (span.start - 20 * MIN > now) return;
      if (R() < u.p.absent) return;
      const lateRoll = R();
      const inAt = span.start + (lateRoll < u.p.late ? between(11, 45) : lateRoll < u.p.late + 0.08 ? between(2, 9) : -between(1, 18)) * MIN;
      if (inAt > now) return;
      let out: number | undefined = span.end + (R() < 0.08 ? -between(5, 25) : between(0, 14)) * MIN;
      if (out > now) out = undefined;
      const uid = `demo:att:${d}:${i}`;
      const forgot = out !== undefined && R() < 0.025;
      if (forgot) {
        const realOut = out!;
        out = undefined;
        const pending = d >= addDays(today, -4);
        fixes.push({ uid: `demo:fix:${d}:${i}`, userUid: u.uid!, name: u.name, day: d, attendanceUid: uid, wantOut: realOut, reason: 'Forgot to time out', status: pending ? 'pending' : 'approved', createdAt: realOut + between(30, 300) * MIN, ...(pending ? {} : { decidedBy: sup(u.p.team === 'day' ? 'day' : 'pm'), decidedAt: realOut + 10 * 3600_000 }) });
        if (!pending) out = realOut;
      }
      att.push({ uid, userUid: u.uid!, name: u.name, in: inAt, ...(out !== undefined ? { out } : {}), day: d, ...(forgot && out !== undefined ? { fixedBy: sup('pm') } : {}) });
    });
  }
  await db.attendance.bulkAdd(att);
  await db.fixes.bulkAdd(fixes);

  // 6. Menu items: each dish as Combo and Ala Carte with a serving size, every drink from the utak list, rice.
  const items = await db.items.toArray();
  const byName = new Map(items.map((it) => [it.name.trim(), it]));
  const dishes = DISHES.map((n) => byName.get(`${n} · Combo`)).filter((x): x is Item => !!x);
  const alaOf = new Map<number, Item>();
  for (const c of dishes) { const a = byName.get(c.name.replace(' · Combo', ' · Ala Carte')); if (a) alaOf.set(c.id!, a); }
  const comboOfAla = new Map([...alaOf].map(([cid, a]) => [a.id!, dishes.find((x) => x.id === cid)!]));
  for (const it of [...dishes, ...alaOf.values()]) { it.servingSize = SERVING_G; it.servingUnit = 'g'; await db.items.update(it.id!, { servingSize: SERVING_G, servingUnit: 'g' }); }
  const drinks = items.filter((it) => it.trackStock && it.category === 'Beverage');
  const rice = items.find((it) => it.category === 'Rice' && /plain|extra|rice/i.test(it.name)) ?? items.find((it) => it.category === 'Rice');

  // 7. Night after night: deliveries, sales, drawers, leftovers.
  const stock = new Map<number, number>();
  const moves: StockMove[] = [];
  const sales: Sale[] = [];
  const add = (m: StockMove) => { moves.push(m); stock.set(m.itemId, (stock.get(m.itemId) ?? 0) + m.qty); };
  const cashiers = (team: 'pm' | 'day') => users.filter((u) => u.p.team === team && u.role === 'cashier').map((u) => u.name);
  const chefs = (team: 'chefA' | 'chefB') => users.filter((u) => u.p.team === team).map((u) => u.name);
  let saleNo = 0;
  let carried: Record<number, number> = {};
  const shifts: Shift[] = [];

  for (let d = first, n = 0; d <= today; d = addDays(d, 1), n++) {
    // Clock times of this business day: 6 PM and later are on its own date, earlier hours on the next morning.
    const [yy, mm, dd] = d.split('-').map(Number);
    const t = (hhmm: string) => { const [h, mi] = hhmm.split(':').map(Number); return new Date(yy, mm - 1, dd + (h >= 18 ? 0 : 1), h, mi).getTime(); };
    const open = t('19:00');
    if (open - 2 * 3600_000 > now) break;
    // Tonight's menu: 8 dishes, two change each night, plus whatever was carried over.
    const tonight = Array.from({ length: 8 }, (_, k) => dishes[(n * 2 + k) % dishes.length]);
    for (const id of Object.keys(carried).map(Number)) { const it = dishes.find((x) => x.id === id) ?? comboOfAla.get(id); if (it && !tonight.some((x) => x.id === it.id)) tonight.push(it); }
    const tonightAla = tonight.map((c) => alaOf.get(c.id!)).filter((x): x is Item => !!x);
    await db.menus.put({ day: d, itemIds: [...tonight.map((x) => x.id!), ...tonightAla.map((x) => x.id!), ...drinks.map((x) => x.id!), ...(rice ? [rice.id!] : [])], carried, chefUids: users.filter((u) => u.p.team === 'chefA').map((u) => u.uid!) });
    // Drinks: a case each at the start, topped up every Monday.
    if (n === 0 || new Date(open).getDay() === 1) for (const it of drinks) add({ uid: `demo:in:${d}:${it.id}`, itemId: it.id!, type: n === 0 ? 'count' : 'in', qty: 24, at: open - 30 * MIN, day: d, note: n === 0 ? 'Starting count' : 'Stock in', by: sup('pm') });

    // Deliveries: 6:30 PM (set A), 11 PM and 3 AM (set B).
    const runs: [string, number, number, 'chefA' | 'chefB'][] = [['18:30', 9, 12, 'chefA'], ['23:00', 6, 9, 'chefB'], ['03:00', 4, 6, 'chefB']];
    const events: { at: number; f: () => void }[] = [];
    for (const [hhmm, lo, hi, team] of runs) {
      const at0 = t(hhmm) + between(-10, 15) * MIN;
      events.push({ at: at0, f: () => {
        const sent = tonight.slice(0, 8);
        for (const it of [...sent, ...sent.map((c) => alaOf.get(c.id!)).filter((x): x is Item => !!x)]) {
          const ala = comboOfAla.has(it.id!);
          const portions = ala ? Math.max(1, Math.round(between(lo, hi) / 3)) : between(lo, hi);
          const small = R() < 0.04; // now and then the kitchen portions too small, and the weight check flags it
          const grams = Math.round(portions * SERVING_G * (small ? 0.82 : 0.97 + R() * 0.07));
          add({ uid: `demo:del:${d}:${hhmm}:${it.id}`, itemId: it.id!, type: 'in', qty: portions, at: at0, day: d, by: pick(cashiers('pm')),
            note: 'Delivery' + (small ? ` · Portions look small: ${(grams / 1000).toFixed(1)} kg makes about ${Math.floor(grams / SERVING_G)} portions of ${SERVING_G} g, not ${portions}.` : ''),
            batch: { grams, cookedAt: at0 - between(20, 50) * MIN, from: pick(chefs(team)), tempC: between(66, 74) } });
        }
      } });
    }
    // Orders through the night.
    const dayEnd = t('12:00');
    for (let h = open; h < dayEnd; h += 3600_000) {
      const hr = new Date(h).getHours();
      const weekend = [5, 6].includes(new Date(open).getDay()) ? 0.75 : 1; // fewer agents on Friday and Saturday nights
      const count = Math.round((ORDERS_PER_HOUR[hr] ?? 0) * weekend * (0.8 + R() * 0.4));
      for (let k = 0; k < count; k++) {
        const at0 = h + Math.floor(R() * 60) * MIN;
        events.push({ at: at0, f: () => sell(at0) });
      }
    }
    // Drawers: PM shift 7 PM to 4 AM, Day shift 4 AM to 12 PM.
    const drawers = ([['pm', 'PM shift', t('18:50'), t('04:05')], ['day', 'Day shift', t('04:05'), t('12:05')]] as const).map(([id, name, a, b]) => {
      const team = id as 'pm' | 'day';
      const sh: Shift = { uid: `demo:shift:${d}:${id}`, day: d, openedAt: a, float: 200000, shiftName: name, shiftTemplate: id, openedBy: sup(team), blind: true };
      return { sh, team, a, b, cash: 0 };
    });
    for (const dr of drawers) if (dr.a <= now) dr.sh.id = await db.shifts.add(dr.sh);
    const drawerAt = (ms: number) => (ms < drawers[1].a ? drawers[0] : drawers[1]);

    function sell(at0: number) {
      const dr = drawerAt(at0);
      if (dr.sh.id === undefined) return;
      const lines: Line[] = [];
      const avail = tonight.filter((it) => (stock.get(it.id!) ?? 0) >= 1);
      if (!avail.length) return;
      const nDish = R() < 0.12 ? 2 : 1;
      for (let k = 0; k < nDish; k++) {
        const c = pick(avail);
        const a = alaOf.get(c.id!);
        // About a third of customers take the dish ala carte (no rice and drink).
        const it = a && R() < 0.33 && (stock.get(a.id!) ?? 0) >= 1 ? a : c;
        if ((stock.get(it.id!) ?? 0) < 1 + lines.filter((l) => l.itemId === it.id).length) continue;
        const same = lines.find((l) => l.itemId === it.id);
        if (same) same.qty++; else lines.push({ itemId: it.id!, name: it.name, price: it.price, qty: 1 });
      }
      if (R() < 0.35) { const dk = pick(drinks); if (dk && (stock.get(dk.id!) ?? 0) >= 1) lines.push({ itemId: dk.id!, name: dk.name, price: dk.price, qty: 1 }); }
      if (rice && R() < 0.2) lines.push({ itemId: rice.id!, name: rice.name, price: rice.price, qty: 1 });
      if (!lines.length) return;
      const discount: DiscountKind = R() < 0.02 ? (R() < 0.5 ? 'senior' : 'pwd') : 'none';
      const totals = computeTotals(lines, 'vat12', 0, discount);
      const roll = R();
      const payments: Payment[] = [];
      if (roll < 0.52) { const tendered = [5000, 10000, 20000, 50000, 100000].find((b) => b >= totals.due && R() < 0.7) ?? Math.ceil(totals.due / 10000) * 10000; payments.push({ method: 'cash', amount: totals.due, tendered }); dr.cash += totals.due; }
      else if (roll < 0.74) payments.push({ method: 'gcash_qr', amount: totals.due, reference: String(between(1000000, 9999999)) + String(between(100000, 999999)) });
      else if (roll < 0.86) payments.push({ method: 'gcash_tap', amount: totals.due, reference: String(between(1000000, 9999999)) + String(between(100000, 999999)) });
      else if (roll < 0.97) payments.push({ method: 'stub', amount: totals.due, stub: { color: pick(DEFAULT_SETTINGS.stubColors), serial: String(between(10000, 99999)) } });
      else { const part = Math.min(totals.due - 100, 5000); payments.push({ method: 'cash', amount: part, tendered: part }, { method: 'gcash_qr', amount: totals.due - part, reference: String(between(1000000, 9999999)) + String(between(100000, 999999)) }); dr.cash += part; }
      const by = pick(cashiers(dr.team));
      const no = ++saleNo;
      const sale: Sale = { uid: `demo:sale:${no}`, no, at: at0, day: d, mode: R() < 0.6 ? 'Take-out' : 'Dine-in', lines, totals, discount, payments, status: 'ok', shiftId: dr.sh.id, by,
        ...(discount !== 'none' ? { discountInfo: { name: pick(['Lito Manalastas', 'Cora Bernardo', 'Fely Aguilar']), idNo: String(between(10000, 99999)) } } : {}),
        servedAt: at0 + between(2, 7) * MIN };
      for (const l of lines) {
        const it = l.itemId === rice?.id ? rice : undefined;
        if (it && !it.trackStock) continue;
        add({ uid: `demo:sm:${no}:${l.itemId}`, itemId: l.itemId, type: 'sale', qty: -l.qty, at: at0, day: d, note: 'Sale #' + no, by });
      }
      // About one in 150 sales is voided by the supervisor: wrong dish rung up.
      if (R() < 0.007) {
        sale.status = 'void'; sale.voidReason = pick(['Wrong item', 'Customer changed order', 'Rang up twice']); sale.voidAt = at0 + between(1, 5) * MIN; sale.voidBy = sup(dr.team); sale.voidAskedBy = by;
        for (const l of lines) if (l.itemId !== rice?.id) add({ uid: `demo:void:${no}:${l.itemId}`, itemId: l.itemId, type: 'void', qty: l.qty, at: sale.voidAt, day: d, note: `Void #${no}: ${sale.voidReason}`, by: sup(dr.team) });
        for (const p of payments) if (p.method === 'cash') dr.cash -= p.amount;
      }
      sales.push(sale);
    }

    for (const e of events.sort((a, b) => a.at - b.at)) if (e.at <= now) e.f();

    // Close the drawers that have ended: a blind count by a cashier, a second count by the supervisor.
    for (const dr of drawers) {
      if (dr.sh.id === undefined || dr.b > now) continue;
      const expected = dr.sh.float + dr.cash;
      const off = R() < 0.1 ? -pick([2000, 5000, 10000]) : 0;
      const counted = expected + off;
      await db.shifts.update(dr.sh.id, { closedAt: dr.b, expected, counted, count1: counted, count1By: pick(cashiers(dr.team)), count2: counted, count2By: sup(dr.team), closedBy: sup(dr.team), note: off ? 'Short; counted twice' : '' });
    }

    // 12 PM leftover log: fresh food is chilled for tonight or given to staff; now and then a tray has spoiled.
    carried = {};
    const lt = t('12:00') + between(0, 15) * MIN;
    if (lt <= now) {
      for (const it of [...tonight, ...tonightAla]) {
        const left = stock.get(it.id!) ?? 0;
        if (left <= 0) continue;
        const counted = R() < 0.1 ? Math.max(0, left - 1) : left; // one portion unaccounted for, now and then: the Loss check shows it
        const spoiled = R() < 0.08;
        const action = spoiled ? 'discard' : counted <= 2 ? 'staff' : counted <= 6 ? 'carry' : 'donate';
        const info: LeftoverInfo = { state: spoiled ? 'spoiled' : 'fresh', action, expected: left, grams: Math.round(counted * SERVING_G * 0.95), ...(spoiled ? { reason: 'Sour smell, off taste' } : {}) };
        add({ uid: `demo:left:${d}:${it.id}`, itemId: it.id!, type: 'count', qty: counted - left, at: lt, day: d, note: 'Leftover count', leftover: info, by: sup('day') });
        if (counted > 0 && action !== 'carry') add({ uid: `demo:waste:${d}:${it.id}`, itemId: it.id!, type: 'waste', qty: -counted, at: lt + 1, day: d, note: `Leftover · ${spoiled ? 'Spoiled: Sour smell, off taste' : ACTIONS.find(([k]) => k === action)![1]}`, leftover: info, by: sup('day') });
        if (action === 'carry' && counted > 0) carried[it.id!] = counted;
      }
    }
  }
  for (let i = 0; i < moves.length; i += 2000) await db.moves.bulkAdd(moves.slice(i, i + 2000));
  for (let i = 0; i < sales.length; i += 1000) await db.sales.bulkAdd(sales.slice(i, i + 1000));
  // One delivery on its way, so the register's red badge and the accept / turn away window can be shown.
  const sendFrom = users.find((u) => u.p.team === 'chefB')!;
  const coming = dishes.slice(0, 3);
  await db.dispatches.add({ uid: `demo:dispatch:${today}`, at: now - 6 * MIN, day: today, from: sendFrom.name, sentBy: sendFrom.name, cookedAt: now - 25 * MIN, tempC: 70, status: 'open',
    lines: coming.map((it, k) => ({ itemUid: it.uid!, name: it.name, portions: [10, 8, 6][k], grams: [10, 8, 6][k] * SERVING_G, state: 'pending' as const })) });
  return { staff: users.length, days: DAYS_BACK + 1, sales: sales.length, punches: att.length };
}
