// The editions of a brain that repeats (R-029 D5, D6, D10, D12): pure helpers shared by the categoriser's prompt, its guard and
// the demo model. In such a brain each fact is either standing (true of every edition until changed, `standing: true`, perhaps
// with `from`) or about one edition. The model names the edition in `occurrence` only when the note names it; otherwise trusted
// code gives it the edition worked out from the note's date. Labels are `YYYY`, `YYYY-MM` or `YYYY-MM-DD` (the class's day).

import { isDay, isMonthCategoryId, parseFactDate } from './fact-dates.js';
import { isTypeCategoryId } from './fact-types.js';

/** How a brain repeats, for the categoriser: a brain that does not repeat has no edition context at all. */
export type RepeatKind = 'weekly' | 'monthly' | 'yearly';

/** What the categoriser is told about a repeating brain, and what its guard checks the reply against. */
export interface EditionContext {
  readonly repeats: RepeatKind;
  /** The edition trusted code works out for this note (its date, R-029 D7): told to the model so it can read "last year" or "next week". */
  readonly current: string;
  /** For a weekly brain, its class day, `monday` to `sunday`; every weekly label must fall on it. */
  readonly weekday?: string;
}

/** The prefix of the hidden index categories (D12), one for standing facts and one per year: the system's, never the model's. */
export const EDITION_CATEGORY_PREFIX = 'edition-';
/** Whether a category id is one of the hidden index categories of editions (D12). */
export const isEditionCategoryId = (id: string): boolean => id.startsWith(EDITION_CATEGORY_PREFIX);
/** Whether a category id is the system's index (a month, R-028 D11, or an edition, D12): hidden from people and from the model. */
export const isIndexCategoryId = (id: string): boolean => isMonthCategoryId(id) || isEditionCategoryId(id) || isTypeCategoryId(id);
/** The id of the index category a fact is linked to (D12): one for standing facts, one per calendar year of the edition's label. */
export const editionCategoryId = (level: { readonly standing?: true; readonly edition?: string }): string => `${EDITION_CATEGORY_PREFIX}${level.standing === true ? 'standing' : (level.edition ?? '').slice(0, 4)}`;
const KINDS: readonly string[] = Object.freeze(['weekly', 'monthly', 'yearly']);
const DAYS: readonly string[] = Object.freeze(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
const YEAR = /^(\d{4})$/;
const MONTH = /^\d{4}-\d{2}$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const capital = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
const weekdayIndex = (day: string): number => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;

/** The JSON Schema pattern of a label in this kind of brain (D6). */
export function occurrencePattern(repeats: RepeatKind): string {
  return repeats === 'yearly' ? '^\\d{4}$' : repeats === 'monthly' ? '^\\d{4}-\\d{2}$' : '^\\d{4}-\\d{2}-\\d{2}$';
}

/** Why `label` is not an edition of this brain, in words a repair can use; `undefined` when it is one. */
export function occurrenceProblem(edition: Pick<EditionContext, 'repeats' | 'weekday'>, label: unknown): string | undefined {
  if (edition.repeats === 'yearly') {
    const year = typeof label === 'string' ? YEAR.exec(label) : null;
    return year !== null && Number(year[1]) >= 1900 && Number(year[1]) <= 2199 ? undefined : 'must be a year, like "2027"';
  }
  if (edition.repeats === 'monthly') return typeof label === 'string' && MONTH.test(label) && parseFactDate(label) !== undefined ? undefined : 'must be a month, like "2027-06"';
  if (!isDay(label)) return 'must be the day of the class, like "2027-01-07"';
  const day = edition.weekday;
  return day === undefined || weekdayIndex(label) === DAYS.indexOf(day) ? undefined : `must be a ${capital(day)}, the day of the class`;
}

/** The line that tells the model how the brain repeats and which edition this note is in (written by code, never by a person). */
export function editionLine(edition: EditionContext): string {
  if (edition.repeats === 'yearly') return `This brain repeats every year. This note's edition is ${edition.current}. An edition is written as its year, like ${edition.current}.`;
  if (edition.repeats === 'monthly') return `This brain repeats every month. This note's edition is ${edition.current}. An edition is written as its month, like ${edition.current}.`;
  const day = edition.weekday === undefined ? 'its class day' : `${capital(edition.weekday)}s`;
  return `This brain repeats every week, on ${day}. This note's edition is the class on ${edition.current}. An edition is written as the day of its class, like ${edition.current}.`;
}

/** Why a value is not an edition context, for the input checks; `undefined` when it is one. */
export function editionContextProblem(value: unknown): string | undefined {
  if (!isObject(value)) return 'must be { repeats, current } and, for a weekly brain, weekday';
  const extra = Object.keys(value).find((k) => k !== 'repeats' && k !== 'current' && k !== 'weekday');
  if (extra !== undefined) return `unknown field "${extra}"`;
  if (typeof value.repeats !== 'string' || !KINDS.includes(value.repeats)) return 'repeats must be "weekly", "monthly" or "yearly"';
  if (value.repeats === 'weekly' ? typeof value.weekday !== 'string' || !DAYS.includes(value.weekday) : value.weekday !== undefined) return 'weekday must be "monday" to "sunday" for a weekly brain, and left out otherwise';
  const problem = occurrenceProblem(value as unknown as EditionContext, value.current);
  return problem === undefined ? undefined : `current ${problem}`;
}

/**
 * Problems with the edition fields of one upsert's `data` (D5, D6, D10): only on a fact, only in a repeating brain; `standing` only
 * true, `occurrence` a label of this brain, never both, and `from` (a day or a month) only with `standing`.
 */
export function factEditionProblems(where: string, partition: unknown, data: Readonly<Record<string, unknown>>, edition: EditionContext | undefined): string[] {
  const present = ['standing', 'occurrence', 'from'].filter((f) => f in data);
  if (present.length === 0) return [];
  if (edition === undefined) return present.map((f) => `${where}: data.${f} is not used in this brain; leave it out`);
  if (partition !== 'item') return present.map((f) => `${where}: data.${f} is only for facts (items), not categories`);
  const problems: string[] = [];
  if ('standing' in data && data.standing !== true) problems.push(`${where}: data.standing may only be true; leave it out for a fact about one edition`);
  if ('occurrence' in data) {
    const problem = occurrenceProblem(edition, data.occurrence);
    if (problem !== undefined) problems.push(`${where}: data.occurrence ${problem}`);
    if ('standing' in data) problems.push(`${where}: a fact is either standing or about one occurrence, not both`);
  }
  if ('from' in data) {
    if (!('standing' in data)) problems.push(`${where}: data.from is only for a standing fact`);
    if (typeof data.from !== 'string' || !(isDay(data.from) || (MONTH.test(data.from) && parseFactDate(data.from) !== undefined))) problems.push(`${where}: data.from must be a day "2027-03-01" or a month "2027-03"`);
  }
  return problems;
}

/** For a status (R-029 D11): one readable brain that repeats, how, and which editions the request is about (the ones it names, else the current one). */
export interface StatusEdition {
  /** Where its entries come from, as the entries say it (`circle "Name"`). Untrusted text. */
  readonly where: string;
  readonly repeats: RepeatKind;
  /** Labels, in this brain's form: the editions the request names, or the current one. 1 to 3. */
  readonly asked: readonly string[];
}

const KIND_WORDS: Readonly<Record<RepeatKind, string>> = Object.freeze({ weekly: 'every week', monthly: 'every month', yearly: 'every year' });
const editionWords = (repeats: RepeatKind, label: string): string => (repeats === 'weekly' ? `the class on ${label}` : `the ${label} edition`);

/** The line that tells the model about one repeating brain: `circle "Hydra Ride" repeats every year; this request is about the 2028 edition.` */
export function statusEditionLine(edition: StatusEdition): string {
  const about = edition.asked.map((label) => editionWords(edition.repeats, label));
  const list = about.length <= 1 ? (about[0] ?? '') : `${about.slice(0, -1).join(', ')} and ${about.at(-1) as string}`;
  return `${edition.where.replace(/[\r\n]+/g, ' ')} repeats ${KIND_WORDS[edition.repeats]}; this request is about ${list}.`;
}

/** Why a value is not a status edition, for the input checks; `undefined` when it is one. */
export function statusEditionProblem(value: unknown): string | undefined {
  if (!isObject(value)) return 'must be { where, repeats, asked }';
  const extra = Object.keys(value).find((k) => k !== 'where' && k !== 'repeats' && k !== 'asked');
  if (extra !== undefined) return `unknown field "${extra}"`;
  if (typeof value.where !== 'string' || value.where.trim() === '' || value.where.length > 200) return 'where must be 1 to 200 characters';
  if (typeof value.repeats !== 'string' || !KINDS.includes(value.repeats)) return 'repeats must be "weekly", "monthly" or "yearly"';
  if (!Array.isArray(value.asked) || value.asked.length < 1 || value.asked.length > 3) return 'asked must be a list of 1 to 3 labels';
  for (const label of value.asked as unknown[]) {
    const problem = occurrenceProblem({ repeats: value.repeats as RepeatKind }, label);
    if (problem !== undefined) return `asked ${problem}`;
  }
  return undefined;
}
