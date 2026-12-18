import type { CircleRepeats, Weekday } from './types.js';
import { WEEKDAYS } from './types.js';

/** How long a yearly edition stays current after its date (R-029 D16): a constant, not a setting. */
export const EDITION_CURRENT_DAYS = 14;

/** What code works out when a note does not say which edition it is about (R-029 D7). */
export interface DefaultEdition {
  /** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, as D6. */
  readonly label: string;
  /**
   * True when this is a yearly edition the circle does not have yet: the current one's date is more than
   * {@link EDITION_CURRENT_DAYS} days past. It is written only if a person approves it. Weekly and monthly
   * editions are worked out from the day and never stored, so for them this is always false.
   */
  readonly proposesNew: boolean;
}

const DAY_MS = 86_400_000;

/** The calendar day of `ms` in `timeZone`, as `YYYY-MM-DD`. Throws a RangeError for a time zone Intl does not know. */
function dayIn(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(ms);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Days are counted on the plain calendar (UTC noon of each day), so a clock change cannot move them. */
const noonOf = (day: string): number => Date.parse(`${day}T12:00:00Z`);
const dayOf = (noon: number): string => new Date(noon).toISOString().slice(0, 10);
const addDays = (day: string, days: number): string => dayOf(noonOf(day) + days * DAY_MS);
/** Monday 0 to Sunday 6, the order of {@link WEEKDAYS}. */
const weekdayIndex = (day: string): number => (new Date(noonOf(day)).getUTCDay() + 6) % 7;

/**
 * The edition a note belongs to when its words do not name one (R-029 D7, D16), from when it was written in
 * the person's time zone:
 * - **weekly**: the class on the circle's weekday nearest the note's day; on a class day, that day's class.
 *   The nearer class is at most 3 days away, and the other at least 4, so there is never a tie.
 * - **monthly**: the note's month.
 * - **yearly**: the earliest edition still open, oldest first: one with a date is open until that date is more
 *   than 14 days past (on the 15th day after it, in the person's time zone); one without a date is open until
 *   the circle has a later one (a note named it). So a 2028 edition started early, by a May note about next
 *   year, does not take the 2027 ride's debrief. When none is open the next one is proposed: the year after
 *   the latest, or the note's year if that is later. A circle with no edition yet proposes the note's year.
 * - a circle that does not repeat has none: `undefined`.
 */
export function defaultEdition(
  repeats: CircleRepeats,
  weekday: Weekday | undefined,
  editions: readonly { readonly label: string; readonly date?: string }[],
  noteAt: number,
  timeZone: string,
): DefaultEdition | undefined {
  if (repeats === 'no') return undefined;
  const day = dayIn(noteAt, timeZone);
  if (repeats === 'monthly') return Object.freeze({ label: day.slice(0, 7), proposesNew: false });
  if (repeats === 'weekly') {
    if (weekday === undefined) throw new TypeError('a weekly circle needs its weekday');
    const back = (weekdayIndex(day) - WEEKDAYS.indexOf(weekday) + 7) % 7;
    return Object.freeze({ label: addDays(day, back <= 3 ? -back : 7 - back), proposesNew: false });
  }
  const ordered = [...editions].sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  const year = Number(day.slice(0, 4));
  const latest = ordered.at(-1);
  if (latest === undefined) return Object.freeze({ label: String(year), proposesNew: true });
  const open = ordered.find((e) => (e.date === undefined ? e === latest : day <= addDays(e.date, EDITION_CURRENT_DAYS)));
  if (open !== undefined) return Object.freeze({ label: open.label, proposesNew: false });
  return Object.freeze({ label: String(Math.max(Number(latest.label) + 1, year)), proposesNew: true });
}
