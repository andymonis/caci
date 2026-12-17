/** The four roles a person can have in a circle (R-004 D4). Names say nothing about any setting. */
export const CIRCLE_ROLES = ['owner', 'manager', 'member', 'observer'] as const;
export type CircleRole = (typeof CIRCLE_ROLES)[number];

export const isCircleRole = (value: unknown): value is CircleRole => typeof value === 'string' && (CIRCLE_ROLES as readonly string[]).includes(value);

export const CIRCLE_NAME_MAX = 80;
/** A join link's label: the creator's note to themselves (R-023). */
export const JOIN_LABEL_MAX = 80;
export const CIRCLE_DESCRIPTION_MAX = 500;

/**
 * Who sees what in a circle's brain (R-030 D6): `individual`, where a member sees what is for everyone and their own entries only,
 * or `shared`, where every member sees everything.
 */
export const CIRCLE_VISIBILITIES = ['individual', 'shared'] as const;
export type CircleVisibility = (typeof CIRCLE_VISIBILITIES)[number];

export const isCircleVisibility = (value: unknown): value is CircleVisibility => typeof value === 'string' && (CIRCLE_VISIBILITIES as readonly string[]).includes(value);

/**
 * Whether a circle's brain is about something that happens again and again (R-029 D4): `no` (the default), or once a week, a month or a
 * year. Only a brain that repeats keeps facts for one edition apart from those that hold every time.
 */
export const CIRCLE_REPEATS = ['no', 'weekly', 'monthly', 'yearly'] as const;
export type CircleRepeats = (typeof CIRCLE_REPEATS)[number];

export const isCircleRepeats = (value: unknown): value is CircleRepeats => typeof value === 'string' && (CIRCLE_REPEATS as readonly string[]).includes(value);

/** The day a weekly circle's event is on (R-029 D4), set once, so nobody enters a date week by week. Monday first, as ISO 8601 counts. */
export const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const isWeekday = (value: unknown): value is Weekday => typeof value === 'string' && (WEEKDAYS as readonly string[]).includes(value);

/** What is wrong with a circle's `repeats` and `weekday` together, in one sentence, or `undefined`: a weekday goes with `weekly` and only with it. */
export function scheduleProblem(repeats: unknown, weekday: unknown): string | undefined {
  if (!isCircleRepeats(repeats)) return `repeats must be one of ${CIRCLE_REPEATS.join(', ')}`;
  if (repeats === 'weekly') return isWeekday(weekday) ? undefined : `a circle that repeats weekly needs a weekday, one of ${WEEKDAYS.join(', ')}`;
  return weekday === undefined ? undefined : 'only a circle that repeats weekly has a weekday';
}

export interface CircleSchedule {
  readonly repeats: CircleRepeats;
  readonly weekday?: Weekday;
}

/** The schedule a store makes or keeps: a record's, or a circle's after a patch (`repeats` replaces both; a weekday alone keeps `repeats`). */
export function scheduleOf(given: { readonly repeats?: CircleRepeats; readonly weekday?: Weekday }, current: CircleSchedule = { repeats: 'no' }): CircleSchedule {
  const repeats = given.repeats ?? current.repeats;
  const weekday = given.repeats !== undefined || given.weekday !== undefined ? given.weekday : current.weekday;
  return weekday === undefined ? { repeats } : { repeats, weekday };
}

/** A circle as the rest of the system sees it. */
export interface Circle {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly visibility: CircleVisibility;
  readonly repeats: CircleRepeats;
  /** Only when `repeats` is `weekly`; no key otherwise. */
  readonly weekday?: Weekday;
  /** Milliseconds since 1970. */
  readonly createdAt: number;
  readonly updatedAt: number;
}
