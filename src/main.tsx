import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { seedIfEmpty } from './db';
import './styles.css';
import { applyTheme, loadTheme } from './theme';

applyTheme(loadTheme());
import { startAutoSync } from './sync';
import { APP } from './version';

seedIfEmpty().then(() => {
  createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // The build id in the URL makes every new build install a fresh worker and cache.
  navigator.serviceWorker.register('./sw.js?v=' + encodeURIComponent(APP.build)).catch(() => undefined);
}

startAutoSync();
