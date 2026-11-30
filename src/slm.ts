// The small language model on the tablet itself (WebLLM, open source, Apache 2.0). It runs in the browser on the
// tablet's graphics chip (WebGPU), so cashiers' "how do I…" questions are answered with no server and no internet.
// The model is downloaded once (about 300 MB) and kept in the browser's storage. Tablets without WebGPU use the
// plain search in help.ts instead.
import { helpMessages, searchHelp, type HelpArticle } from './help';

export const SLM_MODEL = 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC';
export const SLM_SIZE = 'about 300 MB';

export type SlmState =
  | { k: 'unsupported'; why: string }
  | { k: 'idle'; cached: boolean }
  | { k: 'loading'; progress: number; text: string }
  | { k: 'ready' }
  | { k: 'error'; error: string };

type Engine = { chat: { completions: { create: (o: object) => Promise<{ choices: { message: { content: string | null } }[] }> } } };
let engine: Engine | null = null;
let loading: Promise<Engine> | null = null;
let state: SlmState = { k: 'idle', cached: false };
const subs = new Set<(s: SlmState) => void>();
const set = (s: SlmState) => { state = s; subs.forEach((f) => f(s)); };
export const slmState = () => state;
export function onSlm(f: (s: SlmState) => void) { subs.add(f); return () => { subs.delete(f); }; }

/** Can this tablet run the model? WebGPU only exists over HTTPS (port 8093) and on newer tablets. */
export async function checkSlm(): Promise<SlmState> {
  if (engine) return set({ k: 'ready' }), state;
  if (state.k === 'loading') return state;
  if (!globalThis.isSecureContext) return set({ k: 'unsupported', why: 'Open the app over HTTPS (port 8093) to use it.' }), state;
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
  if (!gpu) return set({ k: 'unsupported', why: 'This tablet\'s browser has no WebGPU. The help search still works.' }), state;
  try { if (!(await gpu.requestAdapter())) return set({ k: 'unsupported', why: 'This tablet\'s graphics chip is not supported. The help search still works.' }), state; }
  catch { return set({ k: 'unsupported', why: 'This tablet\'s graphics chip is not supported. The help search still works.' }), state; }
  let cached = false;
  try { const w = await import('@mlc-ai/web-llm'); cached = await w.hasModelInCache(SLM_MODEL); } catch { /* not cached */ }
  return set({ k: 'idle', cached }), state;
}

/** Downloads (first time) and starts the model. Safe to call twice. */
export function loadSlm(): Promise<Engine> {
  if (engine) return Promise.resolve(engine);
  if (loading) return loading;
  set({ k: 'loading', progress: 0, text: 'Starting…' });
  loading = (async () => {
    const w = await import('@mlc-ai/web-llm');
    const e = await w.CreateMLCEngine(SLM_MODEL, {
      initProgressCallback: (p: { progress: number; text: string }) => set({ k: 'loading', progress: p.progress, text: p.text }),
    });
    engine = e as unknown as Engine;
    set({ k: 'ready' });
    return engine;
  })().catch((err) => { loading = null; set({ k: 'error', error: (err as Error).message || String(err) }); throw err; });
  return loading;
}

/** Removes the downloaded model from this tablet. */
export async function removeSlm() {
  const w = await import('@mlc-ai/web-llm');
  await w.deleteModelAllInfoInCache(SLM_MODEL);
  engine = null; loading = null;
  set({ k: 'idle', cached: false });
}

export type HelpAnswer = { articles: HelpArticle[]; text?: string };

/** The help search always answers; the model adds a short answer in its own words when it is running. */
export async function askHelp(q: string, run: (messages: ReturnType<typeof helpMessages>) => Promise<string> = runSlm): Promise<HelpAnswer> {
  const articles = searchHelp(q);
  if (!engine && run === runSlm) return { articles };
  try {
    const text = (await run(helpMessages(q, articles))).trim();
    return { articles, ...(text ? { text } : {}) };
  } catch { return { articles }; }
}

async function runSlm(messages: ReturnType<typeof helpMessages>) {
  const e = engine ?? (await loadSlm());
  const r = await e.chat.completions.create({ messages, temperature: 0.2, max_tokens: 220 });
  return r.choices[0]?.message.content ?? '';
}
