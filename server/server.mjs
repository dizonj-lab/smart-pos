// Smart-PoS sync service. Tablets push their changes and pull everyone else's.
//   POST /push   { outlet, device, changes: [{ table, uid, updatedAt, body }] }
//   GET  /pull?outlet=..&after=N
//   GET  /health
// Web orders (no sync key: customers' phones call these):
//   GET  /shop?outlet=..            tonight's menu as the tablets published it
//   POST /order { outlet, name, phone, pay, note, lines: [{ uid, qty, half }] }  -> { id, code, token }
//   GET  /order?id=..&token=..      the customer's order status
// Tablets (with the sync key): POST /shop { outlet, shop }, GET /orders?outlet=..&after=N, POST /orders/update { outlet, id, status, ... }
// AI helper (with the sync key): GET /ai -> { ready }, POST /ai { outlet, question, data } -> { answer }.
// Local models through Ollama on Buddy's by default; Claude when AI_PROVIDER=anthropic and ANTHROPIC_API_KEY are set.
// When SYNC_KEY is set, requests need "Authorization: Bearer <SYNC_KEY>".
import { createServer } from 'node:http';
import { openStore } from './sync-store.mjs';
import { pickAi } from './ai.mjs';

const MAX_BODY = 25 * 1024 * 1024; // ID photos ride along with sales

export function makeServer(store, { key = '', ai = null } = {}) {
  const asked = new Map(); // outlet -> times of recent questions, to cap spending
  return createServer(async (req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
    try {
      const url = new URL(req.url, 'http://x');
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/health') return send(200, { ok: true });
      const body = async (max = 256 * 1024) => {
        let size = 0; const parts = [];
        for await (const chunk of req) { size += chunk.length; if (size > max) throw new Error('Too large'); parts.push(chunk); }
        return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
      };
      const O = store.orders;
      if (req.method === 'GET' && path === '/shop') {
        const s = O.shop(url.searchParams.get('outlet') || '');
        return s ? send(200, s) : send(404, { error: 'This store does not take online orders' });
      }
      if (req.method === 'POST' && path === '/order') {
        const o = await body(32 * 1024);
        const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
        try { return send(200, O.place(String(o.outlet || ''), o, ip)); } catch (e) { return send(409, { error: e.message }); }
      }
      if (req.method === 'GET' && path === '/order') {
        const s = O.status(url.searchParams.get('id'), url.searchParams.get('token') || '');
        return s ? send(200, s) : send(404, { error: 'Order not found' });
      }
      if (key && req.headers.authorization !== `Bearer ${key}`) return send(401, { error: 'Wrong or missing sync key' });
      if (req.method === 'GET' && path === '/pull') {
        const outlet = url.searchParams.get('outlet');
        if (!outlet) return send(400, { error: 'outlet is required' });
        return send(200, store.pull(outlet, Number(url.searchParams.get('after') || 0)));
      }
      if (req.method === 'GET' && path === '/stats') {
        const outlet = url.searchParams.get('outlet');
        return send(200, outlet ? store.stats(outlet) : {});
      }
      if (req.method === 'POST' && path === '/push') {
        let size = 0; const parts = [];
        for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) return send(413, { error: 'Too large' }); parts.push(chunk); }
        const { outlet, device, changes } = JSON.parse(Buffer.concat(parts).toString('utf8'));
        if (!outlet || !Array.isArray(changes)) return send(400, { error: 'outlet and changes are required' });
        return send(200, { stored: store.push(outlet, device, changes) });
      }
      if (req.method === 'POST' && path === '/shop') {
        const { outlet, shop } = await body(8 * 1024 * 1024);
        if (!outlet || !shop) return send(400, { error: 'outlet and shop are required' });
        O.publish(outlet, shop);
        return send(200, { ok: true });
      }
      if (req.method === 'GET' && path === '/orders') return send(200, O.list(url.searchParams.get('outlet') || '', Number(url.searchParams.get('after') || 0)));
      if (req.method === 'POST' && path === '/orders/update') {
        const { outlet, id, ...patch } = await body();
        return send(200, O.update(outlet, id, patch));
      }
      if (req.method === 'GET' && path === '/ai') return send(200, ai?.status ? await ai.status() : { ready: !!ai, ...(ai ? { model: ai.model } : {}) });
      if (req.method === 'POST' && path === '/ai') {
        if (!ai) return send(503, { error: 'The AI helper is off. On Buddy\'s, run scripts/ai-setup.sh for local models, or set AI_PROVIDER=anthropic and ANTHROPIC_API_KEY in .env, then restart.' });
        const { outlet, question, data } = await body(2 * 1024 * 1024);
        const now = Date.now(), recent = (asked.get(outlet) ?? []).filter((t) => now - t < 3_600_000);
        if (recent.length >= 60) return send(429, { error: 'That is 60 questions this hour. Please wait a bit.' });
        asked.set(outlet, [...recent, now]);
        try { return send(200, await ai.ask(question, data)); } catch (e) { return send(502, { error: 'The AI service did not answer: ' + e.message }); }
      }
      send(404, { error: 'Not found' });
    } catch (e) {
      send(400, { error: e.message });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = process.env.DATA_DIR || '/data';
  const store = openStore(`${dataDir}/smart-pos.sqlite`);
  const port = Number(process.env.PORT || 8787);
  makeServer(store, { key: process.env.SYNC_KEY || '', ai: pickAi() }).listen(port, () => console.log(`sync service on :${port}`));
  // A backup copy at start and every 6 hours; the newest 14 are kept.
  const backup = () => { try { console.log('backup', store.backup(`${dataDir}/backups`)); } catch (e) { console.error('backup failed', e); } };
  backup();
  setInterval(backup, 6 * 3600 * 1000).unref();
  const stop = () => { store.close(); process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
