import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
// @ts-ignore plain JS service
import { openStore } from '../server/sync-store.mjs';
// @ts-ignore plain JS service
import { makeServer } from '../server/server.mjs';
// @ts-ignore plain JS service
import { makeAi } from '../server/ai.mjs';
import { addDays } from './db';
import { cookPlan, quickAnswer, type DataPack } from './ask';

const tonight = '2026-11-30'; // a Monday
function pack(): DataPack {
  const days = Array.from({ length: 28 }, (_, i) => addDays(tonight, -28 + i));
  const perNight: Record<string, number> = {};
  for (const d of days) perNight[d] = new Date(d + 'T12:00:00').getDay() === 1 ? 20 : 10; // Mondays sell 20
  return {
    outlet: 'Test', tonight,
    nights: days.map((d) => ({ day: d, weekday: '', gross: 100000, orders: 10 })),
    dishes: [{ name: 'Adobo', perNight, sales: 0 }, { name: 'Rice', perNight: { [addDays(tonight, -1)]: 3 }, sales: 0 }],
    hours: [{ hour: 22, avgSales: 30000 }, { hour: 1, avgSales: 50000 }, { hour: 20, avgSales: 10000 }],
    menu: [{ name: 'Adobo', soldSoFar: 4, left: 6 }, { name: 'Rice', soldSoFar: 0, left: null }],
  };
}

describe('Ask: worked out on the tablet', () => {
  it('cook plan weighs the same weekday and the last 7 nights, plus 10%', () => {
    const [adobo] = cookPlan(pack());
    // 0.6 * 20 (4 Mondays) + 0.4 * (20 + 6*10)/7 = 12 + 4.57 = 16.57 -> * 1.1 = 18.2 -> 19
    expect(adobo).toMatchObject({ name: 'Adobo', expect: 19, cook: 19 - 4 - 6 });
    expect(quickAnswer('cook', pack())).toContain('Cook about 9 more');
  });
  it('busiest hours, best sellers and week over week', () => {
    expect(quickAnswer('hour', pack()).split('\n')[1]).toContain('1 AM to 2 AM');
    expect(quickAnswer('best', pack())).toMatch(/1\. Adobo: \d+ portions/);
    expect(quickAnswer('week', pack())).toContain('up 0%');
  });
});

describe('Ask: AI helper on the sync service', () => {
  let server: any, store: any, url = '';
  const seen: any[] = [];
  beforeAll(async () => {
    store = openStore();
    server = makeServer(store, { key: 'k', ai: { model: 'm', ask: async (q: string, d: any) => { seen.push({ q, d }); return { answer: `ok: ${q}` }; } } });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); store.close(); });
  const post = (body: unknown, key = 'k') => fetch(`${url}/ai`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body) });

  it('needs the sync key, answers, and caps questions per hour', async () => {
    expect((await post({ outlet: 'o', question: 'hi' }, 'wrong')).status).toBe(401);
    expect(await (await fetch(`${url}/ai`, { headers: { authorization: 'Bearer k' } })).json()).toEqual({ ready: true, model: 'm' });
    const r = await post({ outlet: 'o', question: 'best dish?', data: { x: 1 } });
    expect(await r.json()).toEqual({ answer: 'ok: best dish?' });
    expect(seen[0]).toEqual({ q: 'best dish?', d: { x: 1 } });
    for (let i = 0; i < 60; i++) await post({ outlet: 'o2', question: 'q' });
    expect((await post({ outlet: 'o2', question: 'q' })).status).toBe(429);
  });

  it('says how to turn it on when there is no API key', async () => {
    const s2 = makeServer(store, {});
    await new Promise<void>((r) => s2.listen(0, '127.0.0.1', r));
    const u = `http://127.0.0.1:${(s2.address() as AddressInfo).port}`;
    expect(await (await fetch(`${u}/ai`)).json()).toEqual({ ready: false });
    const r = await fetch(`${u}/ai`, { method: 'POST', body: '{}' });
    expect(r.status).toBe(503);
    expect((await r.json()).error).toContain('ANTHROPIC_API_KEY');
    s2.close();
  });

  it('calls Claude with the data pack, with refusal fallbacks on', async () => {
    expect(makeAi({ apiKey: '' })).toBeNull();
    let sent: any, headers: any;
    const fakeFetch = async (_u: string, init: any) => {
      sent = JSON.parse(init.body); headers = new Headers(init.headers);
      return new Response(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Adobo sold best.' }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const ai = makeAi({ apiKey: 'sk-test', fetch: fakeFetch });
    expect(await ai.ask('What sold best?', { nights: [] })).toEqual({ answer: 'Adobo sold best.', model: 'claude-opus-5-5' });
    expect(sent).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', output_config: { effort: 'medium' } });
    expect(sent.messages[0].content).toContain('Question: What sold best?');
    expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
  });
});

describe('Ask: local models on Buddy\'s (Ollama)', () => {
  // @ts-ignore plain JS service
  const load = () => import('../server/ai.mjs');
  const ollama = (models: string[], reply: (body: any) => Response) => {
    const calls: any[] = [];
    const f = async (u: string, init?: any) => {
      if (u.endsWith('/api/tags')) return new Response(JSON.stringify({ models: models.map((name) => ({ name })) }));
      const body = JSON.parse(init.body); calls.push(body);
      if (!models.includes(body.model)) return new Response('{"error":"model not found"}', { status: 404 });
      return reply(body);
    };
    return { f, calls };
  };
  const answer = (text: string) => () => new Response(JSON.stringify({ message: { role: 'assistant', content: text } }));

  it('sends quick lookups to the small model and planning to the large one', async () => {
    const { routeQuestion } = await load();
    expect(routeQuestion('What sold best last night?')).toBe('slm');
    expect(routeQuestion('How much adobo should we cook tonight?')).toBe('llm');
    expect(routeQuestion('Why were sales down on Friday?')).toBe('llm');
  });

  it('gives the small model only the last 7 nights', async () => {
    const { trimPack } = await load();
    const t = trimPack(pack());
    expect(t.nights).toHaveLength(7);
    expect(Object.keys(t.dishes[0].perNight)).toHaveLength(7);
  });

  it('answers with the small model, and falls back to the large one if the small one is not downloaded', async () => {
    const { makeLocalAi } = await load();
    const a = ollama(['qwen2.5:1.5b', 'qwen2.5:7b'], answer('Adobo.'));
    const ai = makeLocalAi({ url: 'http://o', fetch: a.f });
    expect(await ai.ask('What sold best?', pack())).toEqual({ answer: 'Adobo.', model: 'qwen2.5:1.5b' });
    expect(a.calls[0]).toMatchObject({ model: 'qwen2.5:1.5b', stream: false, options: { num_ctx: 4096 } });
    expect(a.calls[0].messages[1].content).toContain('Question: What sold best?');
    const b = ollama(['qwen2.5:7b'], answer('Adobo.'));
    const ai2 = makeLocalAi({ url: 'http://o', fetch: b.f });
    expect((await ai2.ask('What sold best?', pack())).model).toBe('qwen2.5:7b');
    expect(await ai2.status()).toMatchObject({ ready: true, model: 'local: qwen2.5:7b' });
  });

  it('says what to do when the models are not there yet', async () => {
    const { makeLocalAi, pickAi } = await load();
    const ai = makeLocalAi({ url: 'http://o', fetch: ollama([], answer('x')).f });
    expect(await ai.status()).toMatchObject({ ready: false });
    await expect(ai.ask('hi', pack())).rejects.toThrow(/ai-setup\.sh/);
    expect(pickAi({ AI_PROVIDER: 'off' })).toBeNull();
    expect(pickAi({}).local).toBe(true);
    expect(pickAi({ AI_PROVIDER: 'anthropic' })).toBeNull(); // no key
  });
});
