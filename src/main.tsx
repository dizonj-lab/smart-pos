import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import DevicePreview from './screens/DevicePreview';
import { seedIfEmpty } from './db';
import './styles.css';
import { applyTheme, loadTheme } from './theme';

applyTheme(loadTheme());
import { startAutoSync } from './sync';
import { APP } from './version';

// #preview shows the app inside tablet and phone frames (the frames themselves load the plain app).
const preview = location.hash === '#preview' && window.top === window;
seedIfEmpty().then(() => {
  createRoot(document.getElementById('root')!).render(<React.StrictMode>{preview ? <DevicePreview /> : <App />}</React.StrictMode>);
});
window.addEventListener('hashchange', () => { if ((location.hash === '#preview') !== preview && window.top === window) location.reload(); });

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // The build id in the URL makes every new build install a fresh worker and cache.
  navigator.serviceWorker.register('./sw.js?v=' + encodeURIComponent(APP.build)).catch(() => undefined);
}

startAutoSync();
