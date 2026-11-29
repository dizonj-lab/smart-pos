import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { seedIfEmpty } from './db';
import './styles.css';
import { applyTheme, loadTheme } from './theme';

applyTheme(loadTheme());
import { startAutoSync } from './sync';

seedIfEmpty().then(() => {
  createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => undefined);
}

startAutoSync();
