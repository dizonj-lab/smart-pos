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
export type TextSize = 'xs' | 's' | 'm' | 'l';
export type Weight = 'light' | 'normal' | 'bold';
export type Font = 'inter' | 'system' | 'rounded';
export const TEXT_SIZES: [TextSize, string, number][] = [['xs', 'Smaller', 0.85], ['s', 'Small', 0.92], ['m', 'Normal', 1], ['l', 'Large', 1.1]];
export const WEIGHTS: [Weight, string][] = [['light', 'Light'], ['normal', 'Normal'], ['bold', 'Bold']];
export const FONTS: [Font, string][] = [['inter', 'Inter'], ['system', "Tablet's own"], ['rounded', 'Rounded']];
export type Theme = { look: Look; accent: string; text: TextSize; weight: Weight; font: Font; serif: boolean; motion: boolean };
const KEY = 'smartpos.theme';
export const DEFAULT_THEME: Theme = { look: 'aura', accent: 'Blue', text: 'm', weight: 'normal', font: 'inter', serif: true, motion: true };

export function loadTheme(): Theme {
  try { return { ...DEFAULT_THEME, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return DEFAULT_THEME; }
}
export function applyTheme(t: Theme) {
  const root = document.documentElement;
  root.dataset.look = t.look;
  // Text size scales the whole app (layout included), so nothing overlaps at smaller or larger text.
  root.style.setProperty('--zoom', String(TEXT_SIZES.find(([k]) => k === t.text)?.[2] ?? 1));
  root.dataset.weight = t.weight;
  root.dataset.font = t.font;
  root.dataset.serif = t.serif ? 'on' : 'off';
  root.dataset.motion = t.motion ? 'on' : 'off';
  if (t.look === 'aura') root.style.setProperty('--a', ACCENTS[t.accent] ?? ACCENTS.Blue);
  else root.style.removeProperty('--a');
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t.look === 'aura' ? '#16171b' : '#2E2620');
  try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* private mode */ }
  fitToWindow();
}

/**
 * Keeps the app exactly the size of the window at every text size. Browsers scale a zoomed page differently
 * (Safari and Chrome disagree on whether the size set on #root is zoomed too), so instead of trusting the CSS,
 * measure what was drawn and correct it. Without this, Safari at Small text drew the app taller than the window
 * and the Lock button fell off the bottom.
 */
export function fitToWindow() {
  const el = document.getElementById('root');
  if (!el) return;
  el.style.height = ''; el.style.width = '';
  const fix = (want: number, drawn: number, prop: 'height' | 'width') => {
    if (!drawn || Math.abs(drawn - want) <= 1) return;
    const set = parseFloat(getComputedStyle(el)[prop]);
    if (set > 0) el.style[prop] = `${(set * want) / drawn}px`;
  };
  const r = el.getBoundingClientRect();
  fix(window.innerHeight, r.height, 'height');
  fix(document.documentElement.clientWidth, r.width, 'width');
}
if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => fitToWindow());
  window.addEventListener('orientationchange', () => setTimeout(fitToWindow, 300));
}
