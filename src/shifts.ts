/**
 * Shift templates: named shifts with start and end times, set in Settings. A shift can cross
 * midnight (the PM shift runs 7:00 PM to 6:00 AM). Shifts may overlap (the Day shift starts at 4:00 AM,
 * before the PM shift ends). The business day starts with one chosen shift and runs until the last
 * shift of that day ends, so the morning Day shift belongs to the night that came before it.
 */
export interface ShiftTemplate { id: string; name: string; start: string; end: string } // 'HH:MM', 24-hour

export const DEFAULT_SHIFTS: ShiftTemplate[] = [
  { id: 'pm', name: 'PM shift', start: '19:00', end: '06:00' },
  { id: 'day', name: 'Day shift', start: '04:00', end: '12:00' },
];

export const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return (h % 24) * 60 + (m || 0); };
export const crossesMidnight = (s: ShiftTemplate) => toMin(s.end) <= toMin(s.start);
export const lengthMin = (s: ShiftTemplate) => (toMin(s.end) - toMin(s.start) + 1440) % 1440 || 1440;

export function fmtTime(t: string) {
  const m = toMin(t), h = Math.floor(m / 60), mm = m % 60;
  return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
export const describeShift = (s: ShiftTemplate) => `${fmtTime(s.start)} to ${fmtTime(s.end)}${crossesMidnight(s) ? ' (next day)' : ''}`;

/** Minutes since this shift last started, if it is running at `now` (minutes after midnight); else null. */
function runningFor(s: ShiftTemplate, nowMin: number): number | null {
  const since = (nowMin - toMin(s.start) + 1440) % 1440;
  return since < lengthMin(s) ? since : null;
}

/**
 * The shift to suggest when opening the drawer at `now`. If shifts overlap, the one that started most
 * recently wins (at 5:00 AM that is the Day shift, not the PM shift that is about to end).
 * If none is running, the next one to start.
 */
export function suggestShift(list: ShiftTemplate[], now: Date): ShiftTemplate | undefined {
  if (!list.length) return undefined;
  const n = now.getHours() * 60 + now.getMinutes();
  const running = list.map((s) => ({ s, since: runningFor(s, n) })).filter((x) => x.since !== null).sort((a, b) => a.since! - b.since!);
  if (running.length) return running[0].s;
  return [...list].sort((a, b) => (toMin(a.start) - n + 1440) % 1440 - (toMin(b.start) - n + 1440) % 1440)[0];
}

/**
 * Business day hours from the shifts: it starts when `firstId` starts and closes when the last shift of
 * that day ends. Returned as whole hours for businessDayOf (a close at 12:30 rounds up to 13).
 */
export function businessHours(list: ShiftTemplate[], firstId?: string): { startHour: number; closeHour: number } {
  const first = list.find((s) => s.id === firstId) ?? list[0];
  if (!first) return { startHour: 19, closeHour: 13 };
  const start = toMin(first.start);
  // How far after the business day's start each shift ends; the latest one closes the day.
  const lastEnd = Math.max(...list.map((s) => ((toMin(s.start) - start + 1440) % 1440) + lengthMin(s)));
  // A business day that ends before midnight is a plain calendar day: nothing moves to the day before.
  if (start + lastEnd <= 1440) return { startHour: Math.floor(start / 60), closeHour: 0 };
  const closeMin = (start + Math.min(lastEnd, 1440)) % 1440;
  return { startHour: Math.floor(start / 60), closeHour: Math.ceil(closeMin / 60) % 24 };
}

export function validateShifts(list: ShiftTemplate[]): string | null {
  if (!list.length) return 'Keep at least one shift';
  for (const s of list) {
    if (!s.name.trim()) return 'Every shift needs a name';
    if (!/^\d{2}:\d{2}$/.test(s.start) || !/^\d{2}:\d{2}$/.test(s.end)) return `Set the start and end time for ${s.name}`;
    if (s.start === s.end) return `${s.name} starts and ends at the same time`;
  }
  const names = list.map((s) => s.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) return 'Two shifts have the same name';
  return null;
}
