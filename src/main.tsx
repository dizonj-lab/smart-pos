import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import DevicePreview from './screens/DevicePreview';
import { seedIfEmpty } from './db';
import './styles.css';
import { applyTheme, loadTheme } from './theme';

applyTheme(loadTheme());

// Tap animation: a ripple from the finger and a small springy pop on buttons, pills, cards and the menu.
document.addEventListener('pointerdown', (e) => {
  if (document.documentElement.dataset.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const el = (e.target as HTMLElement | null)?.closest?.('.btn, .pill, .card, .nav, .ask-fab') as HTMLElement | null;
  if (!el || (el as HTMLButtonElement).disabled) return;
  const r = el.getBoundingClientRect();
  const z = Number(getComputedStyle(document.documentElement).getPropertyValue('--zoom')) || 1;
  const size = Math.max(r.width, r.height) * 2 / z;
  const dot = document.createElement('span');
  dot.className = 'ripple';
  dot.style.cssText = `width:${size}px;height:${size}px;left:${(e.clientX - r.left) / z - size / 2}px;top:${(e.clientY - r.top) / z - size / 2}px`;
  el.appendChild(dot);
  setTimeout(() => dot.remove(), 600);
  el.classList.remove('tapped'); void el.offsetWidth; el.classList.add('tapped');
  setTimeout(() => el.classList.remove('tapped'), 400);
}, { passive: true });
import { keepDataSafe, startAutoSync } from './sync';
import { APP } from './version';

// #preview shows the app inside tablet and phone frames (the frames themselves load the plain app).
const preview = location.hash === '#preview' && window.top === window;
// ?order=<outlet> is the customers' web ordering page: no login, no data kept on the phone besides their name.
const shop = new URLSearchParams(location.search).get('order');
if (shop) {
  import('./order/OrderPage').then(({ default: OrderPage }) =>
    createRoot(document.getElementById('root')!).render(<React.StrictMode><OrderPage outlet={shop} /></React.StrictMode>));
} else seedIfEmpty().then(() => {
  createRoot(document.getElementById('root')!).render(<React.StrictMode>{preview ? <DevicePreview /> : <App />}</React.StrictMode>);
});
window.addEventListener('hashchange', () => { if ((location.hash === '#preview') !== preview && window.top === window) location.reload(); });

if ('serviceWorker' in navigator && import.meta.env.PROD && !shop) {
  // The build id in the URL makes every new build install a fresh worker and cache.
  navigator.serviceWorker.register('./sw.js?v=' + encodeURIComponent(APP.build)).catch(() => undefined);
}

if (!shop) {
  startAutoSync();
  keepDataSafe(); // days of offline sales live only on this tablet until they are sent
}
