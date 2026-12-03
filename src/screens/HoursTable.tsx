import { DAY_KIND_LABEL, type DayKind } from '../holidays';
import type { HourBucket, HourSplit } from '../timecalc';

export const hm = (m: number) => (m ? `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}` : '–');
const COLS: [keyof HourBucket, string][] = [['regular', 'Regular'], ['ot', 'OT'], ['night', 'Night'], ['nightOt', 'Night OT']];
const ORDER: DayKind[] = ['regular', 'regular-holiday', 'special-holiday'];

/** Hours by kind (regular, OT, night 10 PM–6 AM, night OT) and unpaid break, one row per kind of day. */
export function HoursTable({ split, compact }: { split: HourSplit; compact?: boolean }) {
  const kinds = ORDER.filter((k) => split.byKind[k]);
  return (
    <table className={compact ? 'small' : undefined} style={{ width: '100%' }}>
      <thead><tr><th>Day type</th>{COLS.map(([, l]) => <th key={l} className="num">{l}</th>)}<th className="num">Unpaid break</th></tr></thead>
      <tbody>
        {!kinds.length && <tr><td colSpan={6} className="muted">No paid hours</td></tr>}
        {kinds.map((k, i) => (
          <tr key={k}>
            <td><span className={'chip' + (k === 'regular' ? '' : ' warn')}>{DAY_KIND_LABEL[k]}</span></td>
            {COLS.map(([f]) => <td key={f} className="num">{hm(split.byKind[k]![f])}</td>)}
            <td className="num">{i === 0 ? hm(split.breakMin) : ''}</td>
          </tr>
        ))}
        {kinds.length > 1 && <tr><td><strong>Total</strong></td>{COLS.map(([f]) => <td key={f} className="num"><strong>{hm(split.total[f])}</strong></td>)}<td className="num"><strong>{hm(split.breakMin)}</strong></td></tr>}
      </tbody>
    </table>
  );
}
