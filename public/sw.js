// Offline cache: the app shell is cached on first load, so the register keeps working without internet.
// The page registers this file as sw.js?v=<build>, so every new build installs a fresh worker with its
// own cache and the old cache is deleted. Pages and version.json always go to the network first.
const BUILD = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = 'smart-pos-' + BUILD;
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('smart-pos-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (e) => { if (e.data === 'skip-waiting') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.endsWith('/version.json')) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      try {
        const res = await fetch(e.request, { cache: 'no-cache' });
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      } catch {
        const hit = await cache.match(e.request);
        if (hit) return hit;
        throw new Error('offline');
      }
    })
  );
});
