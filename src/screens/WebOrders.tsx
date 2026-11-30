import { useState } from 'react';
import type { WebOrder } from '../db';
import { peso } from '../money';
import { useToast, useUser } from '../ui';
import { updateOrder } from '../weborders';

const REJECT = ['Sold out', 'We are closing', 'Too many orders right now', 'Could not reach you'];
const time = (ms: number) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
const STEP: Record<WebOrder['status'], string> = { new: 'New', accepted: 'Preparing', ready: 'Ready for pickup', done: 'Picked up', rejected: 'Declined' };

/** Orders from customers' phones: accept, ring up, mark ready, hand over. */
export default function WebOrders({ orders, onClose, onRingUp }: { orders: WebOrder[]; onClose: () => void; onRingUp: (o: WebOrder) => void }) {
  const toast = useToast();
  const user = useUser();
  const [busy, setBusy] = useState(0);
  const [declining, setDeclining] = useState<WebOrder | null>(null);
  const move = async (o: WebOrder, status: WebOrder['status'], reason?: string) => {
    setBusy(o.id);
    try { await updateOrder(o.id, { status, reason, by: user?.name }); toast({ text: `#${o.code} · ${STEP[status]}` }); }
    catch (e) { toast({ text: (e as Error).message, bad: true }); }
    finally { setBusy(0); }
  };
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Online orders">
      <div className="glass" style={{ width: 'min(900px, 96vw)', maxHeight: '90vh', padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ fontSize: 22 }}>Online orders</h2>
          <button className="btn" onClick={onClose}>Close</button>
        </div>
        {!orders.length && <p className="muted" style={{ margin: 0 }}>No online orders right now. New ones chime and show up here.</p>}
        <div className="scroll" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10, alignContent: 'start' }}>
          {orders.map((o) => (
            <article key={o.id} className="glass" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8, borderColor: o.status === 'new' ? 'var(--a)' : undefined }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong style={{ fontSize: 20 }}>#{o.code}</strong>
                <span className={'chip' + (o.status === 'new' ? ' warn' : o.status === 'ready' ? ' ok' : '')}>{STEP[o.status]}</span>
              </div>
              <div><strong>{o.name}</strong>{o.phone ? <span className="muted"> · <a href={`tel:${o.phone}`} style={{ color: 'inherit' }}>{o.phone}</a></span> : null}<div className="muted small">{time(o.createdAt)} · {o.pay === 'gcash' ? 'GCash (check the reference)' : 'Pays at pickup'}</div></div>
              <div>{o.lines.map((l, i) => <div key={i}><strong>{l.qty} ×</strong> {l.name}</div>)}</div>
              {o.note && <div className="small" style={{ padding: '6px 8px', borderRadius: 8, background: 'var(--tile)' }}>“{o.note}”</div>}
              <div className="row" style={{ justifyContent: 'space-between', fontWeight: 700 }}><span>Total</span><span>{peso(o.total)}</span></div>
              {o.saleNo !== undefined && <div className="muted small">Rung up as sale #{o.saleNo}</div>}
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {o.status === 'new' && <>
                  <button className="btn primary grow" disabled={busy === o.id} onClick={() => move(o, 'accepted')}>Accept</button>
                  <button className="btn grow" disabled={busy === o.id} onClick={() => setDeclining(o)}>Decline</button>
                </>}
                {o.saleNo === undefined && o.status !== 'new' && <button className="btn primary grow" onClick={() => onRingUp(o)}>Ring up</button>}
                {o.status === 'accepted' && <button className="btn grow" disabled={busy === o.id} onClick={() => move(o, 'ready')}>Ready</button>}
                {o.status === 'ready' && <button className="btn grow" disabled={busy === o.id || o.saleNo === undefined} title={o.saleNo === undefined ? 'Ring it up first' : ''} onClick={() => move(o, 'done')}>Picked up</button>}
              </div>
            </article>
          ))}
        </div>
      </div>
      {declining && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={`Decline order ${declining.code}`}>
          <div className="glass" style={{ width: 420, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h2 style={{ fontSize: 20 }}>Decline #{declining.code}?</h2>
            <p className="muted" style={{ margin: 0 }}>The customer sees the reason on their phone.</p>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {REJECT.map((r) => <button key={r} className="pill" onClick={async () => { await move(declining, 'rejected', r); setDeclining(null); }}>{r}</button>)}
            </div>
            <button className="btn" onClick={() => setDeclining(null)}>Keep the order</button>
          </div>
        </div>
      )}
    </div>
  );
}
