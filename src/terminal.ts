/**
 * What this tablet is for. Set per tablet in Settings (kept on the tablet, not synced), because each tablet
 * stands in a different place:
 * - commissary: by the kitchen door. Everyone times in and out here; chefs dispatch deliveries and the end of
 *   shift leftovers are recorded here.
 * - register: at the outlet counter. Cashiering only, with a quick cashier switch. No time in here.
 * - all: everything (the default, and what a supervisor's own tablet uses).
 */
export type Job = 'all' | 'commissary' | 'register';
export interface Terminal {
  job: Job; name: string; photo?: string;
  /** Receipt letter for a counter tablet (A, B…). Each counter numbers its own sales (A-12, B-12), so two
   *  counters selling at the same moment never print the same number. Blank on a single-counter outlet. */
  till?: string;
  /** How this tablet prints: the browser's print dialog, or a Bluetooth printer through the RawBT app (Android). */
  printer?: 'browser' | 'rawbt';
  /** Open the cash drawer (cabled to the printer) on every cash sale. RawBT only. Default on. */
  drawer?: boolean;
}
/** The tablet's receipt letter, cleaned: one or two capital letters or digits, or '' for none. */
export const tillOf = (t: Terminal = cur) => (t.till ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 2);
const KEY = 'smartpos.terminal';
export const JOBS: [Job, string, string][] = [
  ['all', 'Everything', 'Sign in for any page. For a supervisor or a single-tablet outlet.'],
  ['commissary', 'Commissary', 'Time in and out for all staff, dispatch deliveries, end of shift leftovers.'],
  ['register', 'Outlet register', 'Cashiering only, with a quick cashier switch. No time in here.'],
];
export const DEFAULT_TERMINAL: Terminal = { job: 'all', name: '' };

export function loadTerminal(): Terminal {
  try { return { ...DEFAULT_TERMINAL, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return DEFAULT_TERMINAL; }
}
const listeners = new Set<() => void>();
export function saveTerminal(t: Terminal) {
  try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* private mode: lasts until reload */ }
  cur = t; listeners.forEach((f) => f());
}
let cur = typeof localStorage !== 'undefined' ? loadTerminal() : DEFAULT_TERMINAL;
export const terminal = () => cur;
export function onTerminal(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }

/** What the person picked on the start screen ("What do you want to do today?"); it decides who can sign in and where they land. */
export type Intent = 'menu' | 'time' | 'cashier' | 'dispatch' | 'mytime' | 'other' | 'leftovers' | null;

/** A wide photo for the sign-in background: cropped to 16:10, at most 1600 px wide, JPEG. About 150–250 KB. */
export async function widePhoto(file: Blob, width = 1600): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('That file is not a photo')); i.src = url; });
    const W = img.naturalWidth, H = img.naturalHeight, r = 16 / 10;
    const sw = W / H > r ? H * r : W, sh = W / H > r ? H : W / r;
    const c = document.createElement('canvas');
    c.width = Math.min(width, Math.round(sw)); c.height = Math.round(c.width / r);
    c.getContext('2d')!.drawImage(img, (W - sw) / 2, (H - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.78);
  } finally { URL.revokeObjectURL(url); }
}
