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

/** Updates now: the new service worker takes over and the page reloads on the new build. */
export async function applyUpdate() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    reg?.waiting?.postMessage('skip-waiting');
  } catch { /* no service worker: a reload is enough */ }
  location.reload();
}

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
