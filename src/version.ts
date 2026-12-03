/**
 * App version and updates. Every build has a unique id (version + build time + commit).
 * Open tablets check ./version.json every minute and when they wake; when the server has a newer
 * build, the app offers a one-tap update instead of silently running old code until someone reloads.
 */
export const APP = typeof __APP_INFO__ !== 'undefined' ? __APP_INFO__ : { version: 'dev', build: 'dev', builtAt: '', sha: '' };

export function describeBuild(b = APP) {
  const when = b.builtAt ? new Date(b.builtAt).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  return `v${b.version}${when ? ' · built ' + when : ''}${b.sha ? ' · ' + b.sha : ''}`;
}

export interface Remote { version: string; build: string; builtAt: string; sha: string }

/** Fetches the build the server is offering now. Never from cache. */
export async function fetchRemote(): Promise<Remote | null> {
  try {
    const r = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return null;
    return (await r.json()) as Remote;
  } catch { return null; }
}

export const isNewer = (remote: Remote | null, local = APP) => !!remote && local.build !== 'dev' && remote.build !== local.build;

/**
 * Updates now. Removes this app's offline copy (service worker and its cache) first, then opens the page
 * fresh with the new build id in the address, so neither the browser cache nor an old worker can serve
 * the old app again. A tablet that was stuck on an old version comes back on the newest one.
 */
export async function applyUpdate(to?: Remote | null) {
  try { sessionStorage.setItem(TRIED, to?.build ?? 'any'); } catch { /* private mode */ }
  await clearOfflineCopy();
  const u = new URL(location.href);
  u.searchParams.set('u', (to?.sha || to?.build || String(Date.now())).slice(0, 16));
  location.replace(u.toString());
}

/** Forgets the offline copy of the app. Data (orders, staff, settings) stays: it lives in the database, not here. */
export async function clearOfflineCopy() {
  try { for (const r of (await navigator.serviceWorker?.getRegistrations()) ?? []) await r.unregister(); } catch { /* none */ }
  try { for (const k of await caches.keys()) if (k.startsWith('smart-pos-')) await caches.delete(k); } catch { /* no caches API on plain http */ }
}

const TRIED = 'smartpos.updateTried';
/** True when this tablet already tried to update to that build and still runs the old one: stop retrying by itself. */
export const updateDidNotTake = (r: Remote | null) => { try { return !!r && sessionStorage.getItem(TRIED) === r.build; } catch { return false; } };

/** Calls back with the newer build whenever the server has one. Returns a stop function. */
export function watchForUpdates(onNewer: (r: Remote) => void, everyMs = 60_000) {
  const check = async () => { const r = await fetchRemote(); if (isNewer(r)) onNewer(r!); };
  const iv = setInterval(check, everyMs);
  const vis = () => { if (document.visibilityState === 'visible') check(); };
  document.addEventListener('visibilitychange', vis);
  window.addEventListener('online', check);
  check();
  return () => { clearInterval(iv); document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', check); };
}
