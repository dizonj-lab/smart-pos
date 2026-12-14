/**
 * Details for the loss check: single events worth asking about. Late voids, voids approved by the
 * person who rang the sale, Senior/PWD sales without an ID photo, and the drawer opened without a sale.
 * None of these prove anything. They point at what to ask about, with the facts beside each one.
 */
import { db, saleNo } from './db';
import { peso } from './money';

export interface Flag { level: 'warn' | 'info'; kind: 'void' | 'discount' | 'nosale'; text: string }

export const LIMITS = {
  lateVoidMin: 15, // a void long after the sale, when the customer has likely gone
  discountShare: 0.2, // Senior/PWD orders as a share of all orders
  noSales: 3, // drawer opens without a sale in one drawer
};

const time = (ms: number) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });

export async function nightFlags(day: string): Promise<Flag[]> {
  const out: Flag[] = [];
  const sales = await db.sales.where('day').equals(day).toArray();
  const ok = sales.filter((s) => s.status !== 'void');

  for (const v of sales.filter((s) => s.status === 'void')) {
    const late = v.voidAt ? (v.voidAt - v.at) / 60_000 : 0;
    const base = `Sale #${saleNo(v)} (${peso(v.totals.due)}) rung up by ${v.by ?? '?'} at ${time(v.at)}`;
    if (late >= LIMITS.lateVoidMin) out.push({ level: 'warn', kind: 'void', text: `${base} was voided ${Math.round(late)} minutes later: "${v.voidReason}"${v.voidBy ? `, approved by ${v.voidBy}` : ''}.` });
    else if (v.voidBy && v.voidBy === v.by) out.push({ level: 'info', kind: 'void', text: `${base} was voided and approved by the same person: "${v.voidReason}".` });
  }

  const disc = ok.filter((s) => s.discount !== 'none');
  const noPhoto = disc.filter((s) => !s.discountInfo?.photo);
  if (noPhoto.length) out.push({ level: 'warn', kind: 'discount', text: `${noPhoto.length} Senior/PWD sale(s) have no ID photo: #${noPhoto.map(saleNo).join(', #')}.` });
  if (ok.length >= 10 && disc.length / ok.length > LIMITS.discountShare)
    out.push({ level: 'warn', kind: 'discount', text: `${disc.length} of ${ok.length} orders (${Math.round((disc.length / ok.length) * 100)}%) had a Senior/PWD discount.` });

  for (const d of await db.shifts.where('day').equals(day).toArray()) {
    const opens = d.noSales ?? [];
    if (!opens.length) continue;
    const label = d.shiftName ? `${d.shiftName} drawer` : 'Drawer';
    out.push({ level: opens.length >= LIMITS.noSales ? 'warn' : 'info', kind: 'nosale', text: `${label} opened ${opens.length} time(s) without a sale: ${opens.map((o) => `${time(o.at)}${o.by ? ' ' + o.by : ''} (${o.reason})`).join('; ')}.` });
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'warn' ? -1 : 1));
}
