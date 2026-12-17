import type { JsonValue, Mutation, Op } from '../graph_store/index.js';
import { editionCategoryId, isEditionCategoryId, type RepeatKind } from '../llm/index.js';

// Each new fact's edition, in a brain that repeats (R-029 D5, D7, D12). The model may say a fact is standing (`standing`, perhaps
// `from`) or name the edition the note gives (`occurrence`); this takes those words off the facts as choices, gives every other fact
// the edition worked out from the note's date (marked assumed), and writes the choices back with a link to a hidden index category,
// so a person can change them before approving and the preview can be made again. Pure.

/** What the filing step is told about a brain that repeats: how, the edition worked out from the note's date, and those it has. */
export interface EditionFiling {
  readonly repeats: RepeatKind;
  /** For a weekly brain, its class day (`monday` to `sunday`). */
  readonly weekday?: string;
  /** The edition of this note when its words do not name one (`defaultEdition`, R-029 D7). */
  readonly current: string;
  /** The yearly editions the brain has, by label; an edition a fact needs that is not here is started when the note is approved. */
  readonly known: readonly string[];
}

/** One new fact's level, as a person sees and may change it before approving. */
export interface FactEditionChoice {
  /** The fact's id in the proposal. */
  readonly item: string;
  /** True of every edition until changed. */
  readonly standing?: true;
  /** For a standing fact: the day or month it starts, when that is later. */
  readonly from?: string;
  /** For a fact about one edition: its label. */
  readonly edition?: string;
  /** The note does not name the edition: it was worked out from the note's date (D7). */
  readonly assumed?: true;
}

const isObject = (v: unknown): v is Record<string, JsonValue> => typeof v === 'object' && v !== null && !Array.isArray(v);
type ItemUpsert = Extract<Op, { op: 'upsertNode' }>;
const isNewFact = (op: Op): op is ItemUpsert => op.op === 'upsertNode' && op.partition === 'item' && !(isObject(op.data) && op.data['state'] === 'superseded');

/**
 * A fact's level as one word to compare (R-029 D8): `standing`, `edition:` and its label, or `undefined` for a fact with neither
 * (any fact in a brain that does not repeat, and one filed before the brain did, D13).
 */
export function levelKey(data: unknown): string | undefined {
  if (!isObject(data)) return undefined;
  if (data['standing'] === true) return 'standing';
  return typeof data['edition'] === 'string' ? `edition:${data['edition']}` : undefined;
}

/**
 * Whether a new fact may replace, or conflict with, an existing one (D8): only at the same level, standing with standing and an
 * edition with the same edition. An existing fact with no level may be replaced as before (D13); in a brain that does not repeat
 * no fact has one, so nothing changes there (ED-04).
 */
export const sameLevel = (existing: string | undefined, proposed: string | undefined): boolean => existing === undefined || existing === proposed;

/** Whether an operation is an edition index category's upsert or a link to one (hidden from what a person is shown, like the months). */
export function isEditionOp(op: unknown): boolean {
  if (!isObject(op)) return false;
  if (op['op'] === 'upsertNode') return op['partition'] === 'category' && typeof op['id'] === 'string' && isEditionCategoryId(op['id']);
  if (op['op'] === 'link') return typeof op['category'] === 'string' && isEditionCategoryId(op['category']);
  return false;
}

/** The model's words taken off each new fact (the guard has checked them), and each fact's level: standing, the edition named, or this note's. */
export function takeEditions(mutation: Mutation, filing: EditionFiling): { readonly mutation: Mutation; readonly choices: FactEditionChoice[] } {
  const choices: FactEditionChoice[] = [];
  const ops = mutation.ops.map((op) => {
    if (!isNewFact(op)) return op;
    const { standing, occurrence, from, ...data } = isObject(op.data) ? op.data : {};
    if (standing === true) choices.push(Object.freeze({ item: op.id, standing: true as const, ...(typeof from === 'string' ? { from } : {}) }));
    else if (typeof occurrence === 'string') choices.push(Object.freeze({ item: op.id, edition: occurrence }));
    else choices.push(Object.freeze({ item: op.id, edition: filing.current, assumed: true as const }));
    return { ...op, data } as Op;
  });
  return { mutation: { ...mutation, ops }, choices };
}

/**
 * The mutation with each chosen fact's level written into its data (`standing` and `from`, or `edition`) and a link to its index
 * category (D12), each category upserted once (merge, so an existing one keeps its data). The new operations follow the others,
 * categories before links.
 */
export function withEditions(mutation: Mutation, choices: readonly FactEditionChoice[]): Mutation {
  const byItem = new Map(choices.map((c) => [c.item, c]));
  const categories = new Map<string, string>();
  const links: Op[] = [];
  const ops = mutation.ops.map((op) => {
    if (!isNewFact(op)) return op;
    const choice = byItem.get(op.id);
    if (choice === undefined) return op;
    const data = { ...(isObject(op.data) ? op.data : {}) };
    delete data.standing;
    delete data.from;
    delete data.edition;
    if (choice.standing === true) Object.assign(data, { standing: true }, choice.from === undefined ? {} : { from: choice.from });
    else if (choice.edition !== undefined) data['edition'] = choice.edition;
    else return { ...op, data } as Op;
    const category = editionCategoryId(choice);
    categories.set(category, choice.standing === true ? 'Standing' : (choice.edition as string).slice(0, 4));
    links.push({ op: 'link', item: op.id, category, ensureNodes: false } as Op);
    return { ...op, data } as Op;
  });
  if (links.length === 0) return { ...mutation, ops };
  const upserts = [...categories].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([id, name]) => ({ op: 'upsertNode', partition: 'category', id, mode: 'merge', data: { name } }) as Op);
  return { ...mutation, ops: [...ops, ...upserts, ...links] };
}

/** The yearly editions these facts need that the brain does not have yet, in order: started only when the note is approved (D7, ED-AC-09). */
export function editionsToStart(choices: readonly FactEditionChoice[], filing: EditionFiling): string[] {
  if (filing.repeats !== 'yearly') return [];
  const known = new Set(filing.known);
  return [...new Set(choices.flatMap((c) => (c.edition !== undefined && !known.has(c.edition) ? [c.edition] : [])))].sort();
}

/** The levels in plain words for the preview: one line per fact, and the editions that approving starts. */
export function describeEditions(choices: readonly FactEditionChoice[], titleOf: (item: string) => string, starts: readonly string[]): string {
  const lines = choices.map((c) => {
    const level = c.standing === true ? `standing${c.from === undefined ? '' : `, from ${c.from}`}` : `${c.edition ?? '?'}${c.assumed === true ? ' (from the note\'s date)' : ''}`;
    return `  - ${titleOf(c.item)}: ${level}`;
  });
  return `Editions:\n${lines.join('\n')}${starts.length === 0 ? '' : `\nApproving starts the ${starts.join(' and ')} edition${starts.length === 1 ? '' : 's'}.`}`;
}

const dayShift = (day: string, days: number): string => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const monthShift = (month: string, by: number): string => {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${String(Math.floor(n / 12)).padStart(4, '0')}-${String((n % 12) + 1).padStart(2, '0')}`;
};

/**
 * The editions a person may choose for a fact in the preview (R-029 D5), oldest first: for a yearly brain those it has and those the
 * note offers to start; for a weekly one this note's class and the classes a week either side; for a monthly one its month and the
 * months either side; and in every case the editions the facts have now.
 */
export function editionOptions(filing: EditionFiling, offered: readonly string[], choices: readonly FactEditionChoice[]): string[] {
  const near = filing.repeats === 'yearly' ? [...filing.known, ...offered] : filing.repeats === 'weekly' ? [-7, 0, 7].map((d) => dayShift(filing.current, d)) : [-1, 0, 1].map((m) => monthShift(filing.current, m));
  return [...new Set([...near, ...choices.flatMap((c) => (c.edition === undefined ? [] : [c.edition]))])].sort();
}
