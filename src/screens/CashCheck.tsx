import { peso } from '../money';
import { varianceText, type CashCheck } from '../report';
import { can } from '../auth';
import { useSettings, useUser } from '../ui';

const t = (ms: number) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });

/** Counted cash in each drawer against what tonight's cash sales say should be there. */
export default function CashCheckPanel({ c }: { c: CashCheck }) {
  const tone = (v?: number) => (v === undefined ? 'chip' : v === 0 ? 'chip ok' : 'chip warn');
  // With blind counting on, only someone who may void (a supervisor by default) sees what an open drawer should hold.
  const user = useUser();
  const hide = (useSettings().blindCount ?? true) && !can(user, 'void') && c.openDrawers > 0;
  const shown = (closed: boolean, text: string) => (hide && !closed ? 'Hidden until counted' : text);
  return (
    <section className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ fontSize: 18 }}>Cash drawer vs cash sales</h2>
        <span className="muted small">Cash sales tonight <strong style={{ color: 'var(--ink)' }}>{hide ? 'hidden until every drawer is counted' : peso(c.cashSales)}</strong></span>
      </div>
      {!c.drawers.length && <p className="muted small" style={{ margin: 0 }}>No shift was opened tonight, so there is no drawer to compare. Open a shift in Shift.</p>}
      {c.drawers.length > 0 && (
        <table>
          <thead><tr><th>Drawer</th><th className="num">Float</th><th className="num">Cash sales</th><th className="num">Should have</th><th className="num">Counted</th><th>Result</th></tr></thead>
          <tbody>
            {c.drawers.map((d) => (
              <tr key={d.label + d.openedAt}>
                <td><strong>{d.label}</strong><div className="muted small">{t(d.openedAt)} to {d.closedAt ? t(d.closedAt) : 'now'}{d.openedBy ? ` · ${d.openedBy}` : ''}{d.closedBy && d.closedBy !== d.openedBy ? `, closed by ${d.closedBy}` : ''}</div></td>
                <td className="num">{peso(d.float)}</td>
                <td className="num">{shown(!!d.closedAt, peso(d.cashSales))}</td>
                <td className="num" style={{ fontWeight: 700 }}>{shown(!!d.closedAt, peso(d.expected))}</td>
                <td className="num">{d.counted !== undefined ? peso(d.counted) : '—'}
                  {d.counted !== undefined && (d.count1By || d.count2By) && <div className="muted small">{d.count1By}{d.count2By ? ` + ${d.count2By}` : ''}{d.blind ? ' · blind' : ''}</div>}
                  {d.recounted && <div className="small" style={{ color: 'var(--warn)' }} title={`First counts: ${peso(d.count1 ?? 0)} and ${peso(d.count2 ?? 0)}`}>Recounted</div>}
                </td>
                <td><span className={tone(d.variance)} title={d.note}>{d.variance !== undefined ? varianceText(d.variance) : d.mine ? 'Open: count it in Shift' : 'Still open'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {c.outsideShift > 0 && <p className="small" style={{ margin: 0, color: 'var(--warn)' }}>{peso(c.outsideShift)} of cash sales were made outside any shift, so no drawer count covers them.</p>}
      {c.drawers.length > 1 && c.drawers.some((d) => d.counted !== undefined) && (
        <div className="row" style={{ justifyContent: 'space-between', fontWeight: 600 }}>
          <span>All closed drawers: should have {peso(c.expected)}, counted {peso(c.counted)}</span>
          <span className={tone(c.variance)}>{varianceText(c.variance)}</span>
        </div>
      )}
    </section>
  );
}
