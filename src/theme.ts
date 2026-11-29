/**
 * Look of the app on this tablet. "aura" ports the Aura Glass GNOME theme
 * (github.com/DevWebeloper/aura-glass, MIT) to the web: graphite glass, white
 * hairlines, pill buttons, white hover steps (10/16/22 %) and GNOME's nine accents.
 * "smoked" is the original warm smoked-glass look from the mockups.
 */
export type Look = 'aura' | 'smoked';
export const ACCENTS: Record<string, string> = {
  Blue: '#3584e4', Teal: '#2190a4', Green: '#3a944a', Yellow: '#c88800', Orange: '#ed5b00',
  Red: '#e62d42', Pink: '#d56199', Purple: '#9141ac', Slate: '#6f8396',
};
export type Theme = { look: Look; accent: string };
const KEY = 'smartpos.theme';
export const DEFAULT_THEME: Theme = { look: 'aura', accent: 'Blue' };

export function loadTheme(): Theme {
  try { return { ...DEFAULT_THEME, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return DEFAULT_THEME; }
}
export function applyTheme(t: Theme) {
  const root = document.documentElement;
  root.dataset.look = t.look;
  if (t.look === 'aura') root.style.setProperty('--a', ACCENTS[t.accent] ?? ACCENTS.Blue);
  else root.style.removeProperty('--a');
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t.look === 'aura' ? '#16171b' : '#2E2620');
  try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* private mode */ }
}
