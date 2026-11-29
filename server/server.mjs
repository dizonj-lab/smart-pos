// Smart-PoS sync service. Tablets push their changes and pull everyone else's.
//   POST /push   { outlet, device, changes: [{ table, uid, updatedAt, body }] }
//   GET  /pull?outlet=..&after=N
//   GET  /health
// When SYNC_KEY is set, requests need "Authorization: Bearer <SYNC_KEY>".
import { createServer } from 'node:http';
import { openStore } from './sync-store.mjs';

const MAX_BODY = 25 * 1024 * 1024; // ID photos ride along with sales

export function makeServer(store, { key = '' } = {}) {
  return createServer(async (req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
    try {
      const url = new URL(req.url, 'http://x');
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/health') return send(200, { ok: true });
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
  makeServer(store, { key: process.env.SYNC_KEY || '' }).listen(port, () => console.log(`sync service on :${port}`));
  // A backup copy at start and every 6 hours; the newest 14 are kept.
  const backup = () => { try { console.log('backup', store.backup(`${dataDir}/backups`)); } catch (e) { console.error('backup failed', e); } };
  backup();
  setInterval(backup, 6 * 3600 * 1000).unref();
  const stop = () => { store.close(); process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
