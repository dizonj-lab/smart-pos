/**
 * Philippine holidays. Regular holidays and special (non-working) days are set each year by proclamation, and
 * Eid'l Fitr and Eid'l Adha are announced shortly before, so the list is editable in Settings > Outlet.
 * Pay differs: regular holiday worked = 200%, special day worked = 130% (rates come with payroll).
 */
export type DayKind = 'regular' | 'regular-holiday' | 'special-holiday';
export interface Holiday { date: string; name: string; kind: Exclude<DayKind, 'regular'> }

export const DAY_KIND_LABEL: Record<DayKind, string> = { regular: 'Regular day', 'regular-holiday': 'Regular holiday', 'special-holiday': 'Special holiday' };

const R = (date: string, name: string): Holiday => ({ date, name, kind: 'regular-holiday' });
const S = (date: string, name: string): Holiday => ({ date, name, kind: 'special-holiday' });

/** The usual list for 2026 and 2027. Check it against each year's proclamation. */
export const PH_HOLIDAYS: Holiday[] = [
  R('2026-01-01', "New Year's Day"), S('2026-02-17', 'Chinese New Year'), R('2026-03-20', "Eid'l Fitr (to be proclaimed)"),
  R('2026-04-02', 'Maundy Thursday'), R('2026-04-03', 'Good Friday'), S('2026-04-04', 'Black Saturday'), R('2026-04-09', 'Araw ng Kagitingan'),
  R('2026-05-01', 'Labor Day'), R('2026-05-27', "Eid'l Adha (to be proclaimed)"), R('2026-06-12', 'Independence Day'),
  S('2026-08-21', 'Ninoy Aquino Day'), R('2026-08-31', 'National Heroes Day'), S('2026-11-01', "All Saints' Day"), S('2026-11-02', "All Souls' Day"),
  R('2026-11-30', 'Bonifacio Day'), S('2026-12-08', 'Immaculate Conception'), S('2026-12-24', 'Christmas Eve'), R('2026-12-25', 'Christmas Day'),
  R('2026-12-30', 'Rizal Day'), S('2026-12-31', 'Last day of the year'),
  R('2027-01-01', "New Year's Day"), S('2027-02-06', 'Chinese New Year'), R('2027-03-10', "Eid'l Fitr (to be proclaimed)"),
  R('2027-03-25', 'Maundy Thursday'), R('2027-03-26', 'Good Friday'), S('2027-03-27', 'Black Saturday'), R('2027-04-09', 'Araw ng Kagitingan'),
  R('2027-05-01', 'Labor Day'), R('2027-05-17', "Eid'l Adha (to be proclaimed)"), R('2027-06-12', 'Independence Day'),
  S('2027-08-21', 'Ninoy Aquino Day'), R('2027-08-30', 'National Heroes Day'), S('2027-11-01', "All Saints' Day"), S('2027-11-02', "All Souls' Day"),
  R('2027-11-30', 'Bonifacio Day'), S('2027-12-08', 'Immaculate Conception'), S('2027-12-24', 'Christmas Eve'), R('2027-12-25', 'Christmas Day'),
  R('2027-12-30', 'Rizal Day'), S('2027-12-31', 'Last day of the year'),
];

/** What kind of day a calendar date is. */
export function kindLookup(list: Holiday[] = PH_HOLIDAYS): (date: string) => DayKind {
  const m = new Map(list.map((h) => [h.date, h.kind]));
  return (date) => m.get(date) ?? 'regular';
}
export const holidayOn = (date: string, list: Holiday[] = PH_HOLIDAYS) => list.find((h) => h.date === date);
