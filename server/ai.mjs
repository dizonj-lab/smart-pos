// AI helper for supervisors: answers questions about the outlet's sales from a data pack the tablet sends.
// Two ways to run it, chosen in .env on Buddy's:
//   AI_PROVIDER=local (the default): models running on Buddy's itself through Ollama. Nothing leaves the
//     building and it works without internet. A small model (SLM) answers quick lookups in a second or two;
//     a larger model (LLM) handles planning and "why" questions.
//   AI_PROVIDER=anthropic with ANTHROPIC_API_KEY: Claude in the cloud. The key never reaches the tablets.
import Anthropic from '@anthropic-ai/sdk';

const SYSTEM = `You help the owner and supervisors of a small Filipino food stall (a concession at a call-centre site) run it day to day.
They are busy, not technical, and read your answer on a tablet between orders.

You get a JSON data pack from their point-of-sale: the last 28 business nights (a business night starts in the evening and runs past midnight),
sales per dish per night, an average hour-by-hour curve, and tonight's menu with portions sold so far and portions left.
Money is in centavos in the data; always show pesos to the user, like ₱1,250.

Answer only from the data pack. If the data can't answer the question, say what is missing in one sentence.
Keep it short: a direct answer first, then at most five short bullet points with the numbers behind it.
For "how much to cook" questions, base the estimate on the same weekday in past weeks and recent nights, say the range,
and leave room for a few extra portions. Never invent dishes that are not in the data.`;

export function makeAi({ apiKey = process.env.ANTHROPIC_API_KEY, model = process.env.AI_MODEL || 'claude-opus-5-5', fetch } = {}) {
  if (!apiKey) return null;
  const client = new Anthropic({ apiKey, ...(fetch ? { fetch, maxRetries: 0 } : {}) });
  return {
    model,
    async ask(question, data) {
      const q = String(question ?? '').trim().slice(0, 500);
      if (!q) throw new Error('Type a question');
      const response = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        output_config: { effort: 'medium' },
        // If the model declines, the API retries on a fallback model in the same call.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        messages: [{ role: 'user', content: `Data pack:\n${JSON.stringify(data)}\n\nQuestion: ${q}` }],
      });
      if (response.stop_reason === 'refusal') return { answer: "Sorry, I can't answer that one. Try asking about sales, dishes or hours.", model: response.model };
      const answer = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      return { answer: answer || 'No answer came back. Please try again.', model: response.model };
    },
  };
}

// ---------- Local models (Ollama on Buddy's) ----------

/** Questions that need reasoning go to the larger model; quick lookups go to the small one. */
const NEEDS_LLM = /\b(cook|prep|prepare|plan|forecast|predict|expect|why|compare|recommend|should|suggest|trend|improve|next week|tomorrow|how much (to|should))\b/i;
export function routeQuestion(q) { return NEEDS_LLM.test(q) || q.length > 140 ? 'llm' : 'slm'; }

/** Small models have short memories: give them the last 7 nights instead of 28. */
export function trimPack(data, nights = 7) {
  if (!data || !Array.isArray(data.nights)) return data;
  const keep = new Set(data.nights.slice(-nights).map((n) => n.day));
  return {
    ...data,
    nights: data.nights.slice(-nights),
    dishes: (data.dishes ?? []).map((d) => ({ ...d, perNight: Object.fromEntries(Object.entries(d.perNight ?? {}).filter(([k]) => keep.has(k))) })),
  };
}

export function makeLocalAi({
  url = process.env.OLLAMA_URL || 'http://ollama:11434',
  llm = process.env.LOCAL_LLM || 'qwen2.5:7b',
  slm = process.env.LOCAL_SLM || 'qwen2.5:1.5b',
  fetch: f = globalThis.fetch,
} = {}) {
  const chat = async (model, question, data, ctx) => {
    const r = await f(`${url}/api/chat`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model, stream: false, keep_alive: '30m',
        options: { temperature: 0.2, num_ctx: ctx },
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: `Data pack:\n${JSON.stringify(data)}\n\nQuestion: ${question}` }],
      }),
    });
    if (r.status === 404) throw Object.assign(new Error(`The model ${model} is not on Buddy's yet. Run scripts/ai-setup.sh there.`), { missing: true });
    if (!r.ok) throw new Error(`Local AI answered ${r.status}`);
    const j = await r.json();
    return String(j?.message?.content ?? '').trim();
  };
  return {
    model: `local: ${slm} + ${llm}`,
    local: true,
    async status() {
      try {
        const r = await f(`${url}/api/tags`);
        if (!r.ok) return { ready: false, error: 'The local AI is not running on Buddy\'s' };
        const names = ((await r.json()).models ?? []).map((m) => m.name);
        const has = (m) => names.some((n) => n === m || n === m + ':latest');
        const ready = has(slm) || has(llm);
        return { ready, model: `local: ${[has(slm) && slm, has(llm) && llm].filter(Boolean).join(' + ') || 'no models yet'}`, ...(ready ? {} : { error: 'Models are not downloaded yet. Run scripts/ai-setup.sh on Buddy\'s.' }) };
      } catch { return { ready: false, error: 'The local AI is not running on Buddy\'s' }; }
    },
    async ask(question, data) {
      const q = String(question ?? '').trim().slice(0, 500);
      if (!q) throw new Error('Type a question');
      const route = routeQuestion(q);
      const order = route === 'llm' ? [[llm, data, 8192], [slm, trimPack(data), 4096]] : [[slm, trimPack(data), 4096], [llm, data, 8192]];
      let last;
      for (const [model, pack, ctx] of order) {
        try {
          const answer = await chat(model, q, pack, ctx);
          if (answer) return { answer, model };
        } catch (e) { last = e; if (!e.missing) break; } // a missing model falls back to the other one
      }
      throw last ?? new Error('No answer came back. Please try again.');
    },
  };
}

/** Picks the AI from .env: local models by default, Claude when AI_PROVIDER=anthropic and a key is set, or none. */
export function pickAi(env = process.env) {
  const p = (env.AI_PROVIDER || 'local').toLowerCase();
  if (p === 'off' || p === 'none') return null;
  if (p === 'anthropic') return makeAi({ apiKey: env.ANTHROPIC_API_KEY, model: env.AI_MODEL || 'claude-opus-5-5' });
  return makeLocalAi({ url: env.OLLAMA_URL, llm: env.LOCAL_LLM, slm: env.LOCAL_SLM });
}
