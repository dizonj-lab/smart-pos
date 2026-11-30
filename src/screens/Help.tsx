import { useEffect, useState } from 'react';
import { HELP, type HelpArticle } from '../help';
import { askHelp, checkSlm, loadSlm, onSlm, slmState, type HelpAnswer, type SlmState } from '../slm';

export function useSlm() {
  const [s, setS] = useState<SlmState>(slmState());
  useEffect(() => { const off = onSlm(setS); checkSlm(); return off; }, []);
  return s;
}

const COMMON = ['void', 'gcash', 'senior', 'split', 'close-shift', 'no-sale'];

function Article({ a }: { a: HelpArticle }) {
  return (
    <section className="card" style={{ alignItems: 'stretch', textAlign: 'left', gap: 6 }}>
      <strong style={{ fontSize: 18 }}>{a.title}</strong>
      <ol style={{ margin: 0, paddingLeft: 22, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 16 }}>{a.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
    </section>
  );
}

/** "How do I…?" for everyone at the counter. Answers from short how-to articles; the tablet's own small model words it when downloaded. */
export default function Help() {
  const slm = useSlm();
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  const [ans, setAns] = useState<HelpAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  // A model already on this tablet starts by itself; nothing is downloaded from here.
  useEffect(() => { if (slm.k === 'idle' && slm.cached) loadSlm().catch(() => {}); }, [slm.k, slm.k === 'idle' && slm.cached]);

  const ask = async (text = q) => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true); setAsked(t); setAns(null);
    try { setAns(await askHelp(t)); } finally { setBusy(false); }
  };
  const open = (id: string) => { const a = HELP.find((x) => x.id === id)!; setAsked(a.title); setAns({ articles: [a] }); setQ(''); };

  return (
    <>
      <div className="head"><div className="grow"><div className="muted small">How do I…?</div><h1 style={{ fontSize: 28 }}>Help</h1></div>
        <span className="muted small" role="status">
          {slm.k === 'ready' ? 'Helper on this tablet: on' : slm.k === 'loading' ? `Starting the helper… ${Math.round(slm.progress * 100)}%` : ''}
        </span>
      </div>
      <section className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="row" style={{ gap: 8 }}>
          <input className="fld grow" style={{ fontSize: 18 }} aria-label="Your question" placeholder="Type your question, in English or Tagalog" value={q}
            onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ask(); }} />
          <button className="btn primary" disabled={!q.trim() || busy} onClick={() => ask()}>{busy ? 'Thinking…' : 'Ask'}</button>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {COMMON.map((id) => <button key={id} className="btn" onClick={() => open(id)}>{HELP.find((a) => a.id === id)!.title}</button>)}
        </div>
      </section>
      <div className="scroll" style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
        {asked && <div className="muted">{asked}</div>}
        {ans?.text && (
          <section className="glass" style={{ padding: 14 }}>
            <div className="muted small">Helper on this tablet</div>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 18, marginTop: 4 }}>{ans.text}</div>
          </section>
        )}
        {ans && ans.articles.map((a) => <Article key={a.id} a={a} />)}
        {ans && !ans.articles.length && !ans.text && <p style={{ fontSize: 18 }}>Nothing found for that. Try other words, or ask your supervisor.</p>}
        {!ans && !busy && (
          <details>
            <summary className="muted" style={{ cursor: 'pointer' }}>All help topics</summary>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 8 }}>{HELP.map((a) => <button key={a.id} className="btn ghost" onClick={() => open(a.id)}>{a.title}</button>)}</div>
          </details>
        )}
      </div>
    </>
  );
}
