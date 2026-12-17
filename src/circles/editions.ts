import { circlesError, type CirclesError } from './errors.js';
import { err, ok, type Result } from './result.js';
import { WEEKDAYS, type CircleSchedule } from './types.js';

// Editions (R-029 D6, D15): one time of an event that repeats, the 2028 ride or the class of 14 January. A fact that belongs to one
// edition carries its label; what is kept here is the label and, for a yearly circle, the date an organiser gave it.

export interface Edition {
  readonly circleId: string;
  /** `2028` for a yearly circle, `2028-06` for a monthly one, `2028-01-13` for a weekly one (D6). One of a kind in the circle. */
  readonly label: string;
  /** Yearly only, and optional: the day of the event, in the label's year (D15). No key when there is none. */
  readonly date?: string;
  /** Milliseconds since 1970. */
  readonly createdAt: number;
}

export const MAX_EDITIONS_PER_CIRCLE = 1000;
const FIRST_YEAR = 1900;
const LAST_YEAR = 2199;
const LABEL_FORM = { yearly: /^(\d{4})$/, monthly: /^(\d{4})-(0[1-9]|1[0-2])$/, weekly: /^(\d{4})-(0[1-9]|1[0-2])-(\d{2})$/ } as const;
const DAY_FORM = /^(\d{4})-(0[1-9]|1[0-2])-(\d{2})$/;

/** The UTC day `YYYY-MM-DD` names, when it is a real one between 1900 and 2199. */
function realDay(text: string): Date | undefined {
  const m = DAY_FORM.exec(text);
  if (m === null) return undefined;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < FIRST_YEAR || year > LAST_YEAR) return undefined;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : undefined;
}

/**
 * What is wrong with a label for a circle with this schedule (D6), in one sentence, or `undefined`. A weekly label is a real day on the
 * circle's weekday; years run from 1900 to 2199. A circle that does not repeat has no editions.
 */
export function editionLabelProblem(schedule: CircleSchedule, label: unknown, field = 'label'): string | undefined {
  if (schedule.repeats === 'no') return 'a circle that does not repeat has no editions';
  const form = LABEL_FORM[schedule.repeats];
  const example = { yearly: '"2028"', monthly: '"2028-06"', weekly: '"2028-01-13"' }[schedule.repeats];
  const m = typeof label === 'string' ? form.exec(label) : null;
  if (typeof label !== 'string' || m === null) return `${field} must be like ${example} for a circle that repeats ${schedule.repeats}`;
  const year = Number(m[1]);
  if (year < FIRST_YEAR || year > LAST_YEAR) return `${field} must be a year from ${FIRST_YEAR} to ${LAST_YEAR}`;
  if (schedule.repeats !== 'weekly') return undefined;
  const day = realDay(label);
  if (day === undefined) return `${field} must be a real day`;
  // getUTCDay counts Sunday as 0; WEEKDAYS starts on Monday
  const weekday = WEEKDAYS[(day.getUTCDay() + 6) % 7];
  return weekday === schedule.weekday ? undefined : `${field} must be a ${schedule.weekday ?? 'weekday the circle has'}, and ${label} is a ${weekday}`;
}

/** What is wrong with an edition's date (D15), or `undefined`: only a yearly edition has one, a real day in its own year. */
export function editionDateProblem(schedule: CircleSchedule, label: string, date: unknown, field = 'date'): string | undefined {
  if (schedule.repeats !== 'yearly') return 'only an edition of a circle that repeats yearly has a date';
  if (typeof date !== 'string' || realDay(date) === undefined) return `${field} must be a real day like "${label}-06-04"`;
  return date.startsWith(`${label}-`) ? undefined : `${field} must be in ${label}, the edition's own year`;
}

/**
 * Where editions live. Like the other stores it keeps records and enforces what only a store can enforce at once (a label is one of a
 * kind in a circle, and the cap); whether a label or a date suits the circle is the controller's (`editionLabelProblem`,
 * `editionDateProblem`). Every method returns copies. Editions go with their circle; facts may carry a label, so none is removed alone.
 */
export interface EditionStore {
  /** `CONFLICT` naming `label` when the circle has it already; `LIMIT_REACHED` at 1,000 in the circle. */
  create(edition: Edition): Promise<Result<Edition, CirclesError>>;
  get(circleId: string, label: string): Promise<Edition | undefined>;
  /** Every edition of a circle (at most 1,000), oldest label first. */
  list(circleId: string): Promise<readonly Edition[]>;
  /** The edition with the last label, the current one until the next is made (D7); `undefined` for none. */
  latest(circleId: string): Promise<Edition | undefined>;
  /** Sets the date, or with `null` clears it. `NOT_FOUND` for no such edition. */
  setDate(circleId: string, label: string, date: string | null): Promise<Result<Edition, CirclesError>>;
  /** The circle is gone, and its editions with it. Says how many there were. */
  removeForCircle(circleId: string): Promise<number>;
}

const copy = (e: Edition): Edition => ({ circleId: e.circleId, label: e.label, ...(e.date === undefined ? {} : { date: e.date }), createdAt: e.createdAt });
// Labels of one circle are all of one form, so text order is time order; `<` compares UTF-16 code units, as SQLite compares these bytes.
export const compareEditions = (a: Edition, b: Edition): number => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0);
export const labelTaken = (): CirclesError => circlesError('CONFLICT', 'this circle has that edition already', { field: 'label' });
export const tooManyEditions = (): CirclesError => circlesError('LIMIT_REACHED', `a circle may have at most ${MAX_EDITIONS_PER_CIRCLE} editions`);
export const noEdition = (): CirclesError => circlesError('NOT_FOUND', 'no such edition');

/** The reference store: everything in memory, nothing shared between two stores. */
export function createMemoryEditionStore(): EditionStore {
  const circles = new Map<string, Map<string, Edition>>();
  const of = (circleId: string): Edition[] => [...(circles.get(circleId)?.values() ?? [])].sort(compareEditions);
  return {
    create: async (edition) => {
      const held = circles.get(edition.circleId) ?? new Map<string, Edition>();
      if (held.has(edition.label)) return err(labelTaken());
      if (held.size >= MAX_EDITIONS_PER_CIRCLE) return err(tooManyEditions());
      held.set(edition.label, copy(edition));
      circles.set(edition.circleId, held);
      return ok(copy(edition));
    },
    get: async (circleId, label) => {
      const edition = circles.get(circleId)?.get(label);
      return edition === undefined ? undefined : copy(edition);
    },
    list: async (circleId) => of(circleId).map(copy),
    latest: async (circleId) => {
      const last = of(circleId).at(-1);
      return last === undefined ? undefined : copy(last);
    },
    setDate: async (circleId, label, date) => {
      const edition = circles.get(circleId)?.get(label);
      if (edition === undefined) return err(noEdition());
      const changed: Edition = { circleId, label, ...(date === null ? {} : { date }), createdAt: edition.createdAt };
      circles.get(circleId)?.set(label, changed);
      return ok(copy(changed));
    },
    removeForCircle: async (circleId) => {
      const n = circles.get(circleId)?.size ?? 0;
      circles.delete(circleId);
      return n;
    },
  };
}
