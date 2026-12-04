import { useEffect, useState } from 'react';
import { aiReady, askAi, buildDataPack, QUICK, quickAnswer, type QuickId } from '../ask';

type Turn = { q: string; a?: string; err?: string; local?: boolean };

/** Ask about sales and cooking. Common questions are worked out on the tablet; the rest go to the AI helper. */
export default function Ask({ embedded = false }: { embedded?: boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => { aiReady().then(setReady); }, []);

  const quick = async (id: QuickId, text: string) => {
    const pack = await buildDataPack();
    setTurns((t) => [{ q: text, a: quickAnswer(id, pack), local: true }, ...t]);
  };
  const ask = async () => {
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true); setQ('');
    setTurns((t) => [{ q: text }, ...t]);
    try {
      const a = await askAi(text, await buildDataPack());
      setTurns((t) => [{ q: text, a }, ...t.slice(1)]);
    } catch (e) {
      setTurns((t) => [{ q: text, err: (e as Error).message }, ...t.slice(1)]);
    } finally { setBusy(false); }
  };

  return (
    <>
      {!embedded && <div className="head"><div className="grow"><div className="muted small">Answers from your own sales</div><h1 style={{ fontSize: 28 }}>Ask</h1></div></div>}
      <section className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {QUICK.map((x) => <button key={x.id} className="btn" onClick={() => quick(x.id, x.q)}>{x.q}</button>)}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <input className="fld grow" aria-label="Your question" placeholder={ready === false ? 'Typed questions need the AI helper on Buddy\'s' : 'Ask anything about sales, dishes or hours'} value={q} disabled={ready === false} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ask(); }} />
          <button className="btn primary" disabled={!q.trim() || busy || ready === false} onClick={ask}>{busy ? 'Thinking… (big questions can take a minute)' : 'Ask'}</button>
        </div>
        {ready === false && <p className="muted small" style={{ margin: 0 }}>The four buttons work on this tablet, even offline. To ask anything else, run <code>sh scripts/ai-setup.sh</code> on Buddy's once: it downloads a small and a larger AI model that run on Buddy's itself, so questions and sales data never leave the building and it works without internet.</p>}
      </section>
      <section className="scroll" style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }} aria-live="polite">
        {turns.map((t, i) => (
          <article key={turns.length - i} className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <strong>{t.q}</strong>
            {t.a !== undefined ? <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{t.a}</div> : t.err ? <div style={{ color: 'var(--bad)' }}>{t.err}</div> : <div className="muted">Thinking…</div>}
            {t.a !== undefined && <span className="muted small">{t.local ? 'Worked out on this tablet' : 'Answered by the AI helper. Check the numbers before acting.'}</span>}
          </article>
        ))}
        {!turns.length && <p className="muted" style={{ textAlign: 'center', marginTop: 30 }}>Tap a question above, or type your own.</p>}
      </section>
    </>
  );
}
