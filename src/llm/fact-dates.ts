// The dates on facts (R-028 D1 to D3, D10): pure functions shared by the categoriser's guard, the capture controller (month
// links) and the readers (the check window, the entry text). A fact's `when` is a day (`2027-06-06`) or a month (`2027-06`);
// `until` is optional, in the same forms, not before `when` and at most 365 days after it; `due: true` needs `when`. Dates are
// calendar dates in the person's own time zone, compared as text, so nothing here depends on the machine's zone or locale.

/** A date range as two calendar days, `YYYY-MM-DD`, inclusive. A month stands for all of its days. */
export interface DateRange {
  readonly start: string;
  readonly end: string;
}

/** The most days the last day of `until` may be after the first day of `when` (a year, so a range touches at most 13 months). */
export const MAX_RANGE_DAYS = 365;
/** The prefix of a month category's id (D1). The model may not use it. */
export const MONTH_CATEGORY_PREFIX = 'when-';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const MONTH_CATEGORY = /^when-(\d{4})-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const);
const two = (n: number): string => String(n).padStart(2, '0');
const daysIn = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();
const dayNumber = (day: string): number => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000;

/** A day or a month as the range of days it covers, or `undefined` when it is not a real one (years 2000 to 2099 only). */
export function parseFactDate(text: unknown): DateRange | undefined {
  if (typeof text !== 'string') return undefined;
  const day = DAY.exec(text);
  if (day !== null) {
    const [y, m, d] = [Number(day[1]), Number(day[2]), Number(day[3])];
    if (y < 2000 || y > 2099 || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return undefined;
    return { start: text, end: text };
  }
  const month = MONTH.exec(text);
  if (month !== null) {
    const [y, m] = [Number(month[1]), Number(month[2])];
    if (y < 2000 || y > 2099 || m < 1 || m > 12) return undefined;
    return { start: `${text}-01`, end: `${text}-${two(daysIn(y, m))}` };
  }
  return undefined;
}

/** What is wrong with a fact's `when`, `until` and `due` (D2, D3, D6), one sentence each, starting with `where`. Empty when sound or absent. */
export function factDateProblems(where: string, data: Readonly<Record<string, unknown>>): string[] {
  const problems: string[] = [];
  const when = data['when'] === undefined ? undefined : parseFactDate(data['when']);
  if (data['when'] !== undefined && when === undefined) problems.push(`${where}: data.when must be a real day like "2027-06-06" or a month like "2027-06"; leave it out when the note gives no date`);
  if (data['until'] !== undefined) {
    const until = parseFactDate(data['until']);
    if (data['when'] === undefined) problems.push(`${where}: data.until needs data.when (the first day)`);
    else if (until === undefined) problems.push(`${where}: data.until must be a real day like "2027-06-08" or a month like "2027-07"`);
    else if (when !== undefined && (until.start < when.start || dayNumber(until.end) - dayNumber(when.start) > MAX_RANGE_DAYS)) problems.push(`${where}: data.until must not be before data.when, nor more than ${MAX_RANGE_DAYS} days after it`);
  }
  if (data['due'] !== undefined) {
    if (data['due'] !== true) problems.push(`${where}: data.due may only be true; leave it out for an event`);
    else if (data['when'] === undefined) problems.push(`${where}: data.due needs data.when (the date it is due by)`);
  }
  return problems;
}

/** A fact's date range from its data, or `undefined` when it has no valid date (D4: then it is undated). Never throws. */
export function factRange(data: Readonly<Record<string, unknown>> | undefined): DateRange | undefined {
  if (data === undefined || data['when'] === undefined || factDateProblems('', data).length > 0) return undefined;
  const when = parseFactDate(data['when']) as DateRange;
  const until = data['until'] === undefined ? undefined : parseFactDate(data['until']);
  return { start: when.start, end: until === undefined ? when.end : until.end };
}

/** Whether a fact's data says it is due by its date (D3). */
export const isDue = (data: Readonly<Record<string, unknown>> | undefined): boolean => data?.['due'] === true && factRange(data) !== undefined;

/** The months (`YYYY-MM`) a range touches, in order. */
export function monthsOf(range: DateRange): string[] {
  const out: string[] = [];
  let y = Number(range.start.slice(0, 4));
  let m = Number(range.start.slice(5, 7));
  const last = range.end.slice(0, 7);
  for (let i = 0; i < 400; i++) {
    const month = `${y}-${two(m)}`;
    out.push(month);
    if (month >= last) break;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** Whether two ranges share at least one day. */
export const overlaps = (a: DateRange, b: DateRange): boolean => a.start <= b.end && b.start <= a.end;

/** The id of the month category for `YYYY-MM` (D1). */
export const monthCategoryId = (month: string): string => `${MONTH_CATEGORY_PREFIX}${month}`;
/** Whether an id is a month category's (`when-YYYY-MM`). */
export const isMonthCategoryId = (id: string): boolean => MONTH_CATEGORY.test(id);
/** The name of a month category: "June 2027". */
export const monthName = (month: string): string => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month} ${month.slice(0, 4)}`;

const shortDay = (day: string): string => `${Number(day.slice(8, 10))} ${(MONTH_NAMES[Number(day.slice(5, 7)) - 1] ?? '').slice(0, 3)} ${day.slice(0, 4)}`;
const isWholeMonth = (r: DateRange): boolean => r.start.endsWith('-01') && r.end.slice(0, 7) === r.start.slice(0, 7) && Number(r.end.slice(8, 10)) === daysIn(Number(r.start.slice(0, 4)), Number(r.start.slice(5, 7)));

/**
 * A fact's date in words (D10, D12): `6 Jun 2027`, `June 2027`, `6 to 8 Jun 2027`, `June to August 2027`, with ` (due)` when it is
 * due. `undefined` when the fact has no valid date.
 */
export function factDateText(data: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const range = factRange(data);
  if (range === undefined) return undefined;
  const when = parseFactDate(data?.['when']) as DateRange;
  const until = data?.['until'] === undefined ? undefined : (parseFactDate(data['until']) as DateRange);
  const wholeMonths = isWholeMonth(when) && (until === undefined || isWholeMonth(until));
  let text: string;
  if (until === undefined) text = isWholeMonth(when) ? monthName(when.start.slice(0, 7)) : shortDay(when.start);
  else if (wholeMonths) text = `${monthName(when.start.slice(0, 7)).split(' ')[0]}${when.start.slice(0, 4) === until.start.slice(0, 4) ? '' : ` ${when.start.slice(0, 4)}`} to ${monthName(until.start.slice(0, 7))}`;
  else if (range.start.slice(0, 7) === range.end.slice(0, 7)) text = `${Number(range.start.slice(8, 10))} to ${shortDay(range.end)}`;
  else text = `${shortDay(range.start)} to ${shortDay(range.end)}`;
  return data?.['due'] === true ? `${text} (due)` : text;
}

/** Whether text is one real day, `YYYY-MM-DD` (not a month). */
export const isDay = (text: unknown): text is string => typeof text === 'string' && DAY.test(text) && parseFactDate(text) !== undefined;

/** The calendar day (`YYYY-MM-DD`) of a moment in a time zone (an IANA name the caller has checked). R-028 D5. */
export function localDay(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

const WEEKDAYS = Object.freeze(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const);
/** The weekday of a day, `YYYY-MM-DD`: "Monday". */
export const weekdayOf = (day: string): string => WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()] ?? '';
