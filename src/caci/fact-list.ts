import { createHash } from 'node:crypto';
import { isCurrentFact, madeAt } from '../app/index.js';
import { err, ok, query, type JsonObject, type NodesOutput, type Result, type StorageAdapter } from '../graph_store/index.js';
import { factDateText, factRange, factTypeOf, FACT_TYPES, isClosedFact, isFactType, isOpenFact, isTimeZone, localDay, typeCategoryId, type FactType } from '../llm/index.js';
import type { Provenance, ResolvedScope } from '../scopes/index.js';
import { readCompanions } from './companions.js';
import { caciError, type CaciError } from './errors.js';

// The list by type (R-031 D18, TY-08): every fact of one type a person may read, in one brain or in all of theirs, from the hidden index
// category of the type. A plain read: no model, the same answer every time, and complete, whatever the brain's size. It is read through
// the person's own view of each brain, so what is not for them is neither listed nor counted.

/** The types that have a list: a note is anything else, and has none. */
export type ListedType = Exclude<FactType, 'note'>;

export interface ListedFact {
  readonly scope: Provenance;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly type: ListedType;
  /** True for a task or a question still open, and a payment still to be paid. */
  readonly open?: true;
  /** Closed for everyone (D12), so not open; a payment already paid was never asked for. */
  readonly closed?: true;
  /** The fact's date in words, when it has one. */
  readonly date?: string;
  /** In a brain that repeats: the one edition it is about. */
  readonly edition?: string;
  /** For an event: its time and its place, which are facts of their own (D33), the time first. */
  readonly details?: ReadonlyArray<{ readonly id: string; readonly summary: string }>;
  /** The person asking has hidden it from their own checks (R-025). Nobody else's is ever said. */
  readonly hidden?: true;
  /** For a payment in a circle that repeats: it is about every edition, not one (D32). */
  readonly standing?: true;
}

export interface FactListView {
  readonly type: ListedType;
  readonly items: readonly ListedFact[];
  /** How many there are in all, of those the person may read. */
  readonly total: number;
  readonly nextCursor: string | null;
  /** True only when a brain holds more facts of the type than one read may reach, so some are missing. */
  readonly cut?: true;
}

export interface FactListInput {
  readonly type: ListedType;
  readonly all: boolean;
  readonly timeZone: string;
  readonly limit: number;
  readonly cursor?: string;
}

export const FACT_LIST_DEFAULT = 20;
export const FACT_LIST_MAX = 100;
const TITLE_CHARS = 200;
const SUMMARY_CHARS = 1000;
/** Far more facts of one type than a brain is expected to hold; the store's own default, 10,000, could be reached by history alone. */
const REACH = Object.freeze({ limits: Object.freeze({ maxReachedNodes: 200_000 }) });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const LISTED = FACT_TYPES.filter((t): t is ListedType => t !== 'note');

/** `{ type, all?, timeZone?, limit?, cursor? }` (the scope is the caller's to read): any other field is refused by name. */
export function readFactListInput(input: unknown): Result<FactListInput, CaciError> {
  const bad = (field: string, message: string): Result<never, CaciError> => err(caciError('INVALID_INPUT', message, { field }));
  if (!isObject(input)) return bad('type', 'send { type, scope }');
  for (const key of Object.keys(input)) if (!['type', 'scope', 'all', 'timeZone', 'limit', 'cursor'].includes(key)) return bad(key, `${key} is not accepted here`);
  if (!isFactType(input.type) || input.type === 'note') return bad('type', `type must be one of ${LISTED.join(', ')}`);
  if (input.all !== undefined && typeof input.all !== 'boolean') return bad('all', 'all must be true or false');
  if (input.timeZone !== undefined && !isTimeZone(input.timeZone)) return bad('timeZone', 'timeZone must be a time zone name such as "Europe/London" or "UTC"');
  const limit = input.limit === undefined ? FACT_LIST_DEFAULT : input.limit;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > FACT_LIST_MAX) return bad('limit', `limit must be a whole number from 1 to ${FACT_LIST_MAX}`);
  if (input.cursor !== undefined && (typeof input.cursor !== 'string' || input.cursor === '' || input.cursor.length > 2048)) return bad('cursor', 'cursor must be the nextCursor of an earlier page');
  return ok({ type: input.type, all: input.all === true, timeZone: typeof input.timeZone === 'string' ? input.timeZone : 'UTC', limit, ...(input.cursor === undefined ? {} : { cursor: input.cursor as string }) });
}

/** A fact's place in the list: its first day ('' when undated), when it was made, its brain and its id. Dated first, soonest first; then the newest. */
interface Place {
  readonly day: string;
  readonly at: number;
  readonly where: string;
  readonly id: string;
}
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
function byPlace(a: Place, b: Place): number {
  if ((a.day === '') !== (b.day === '')) return a.day === '' ? 1 : -1;
  return byText(a.day, b.day) || b.at - a.at || byText(a.where, b.where) || byText(b.id, a.id);
}

const keyOf = (r: ResolvedScope): string => (r.scope.kind === 'personal' ? 'personal' : `circle:${r.scope.circleId}`);
/** A cursor holds the last place given, so a fact filed meanwhile neither repeats nor hides one; it is bound to the person and the question. */
const encode = (fp: string, p: Place): string => Buffer.from(JSON.stringify([1, fp, p.day, p.at, p.where, p.id]), 'utf8').toString('base64url');
function decode(cursor: string, fp: string): Place | undefined {
  try {
    const p = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[];
    if (!Array.isArray(p) || typeof p[2] !== 'string' || typeof p[3] !== 'number' || typeof p[4] !== 'string' || typeof p[5] !== 'string') return undefined;
    const place = { day: p[2], at: p[3], where: p[4], id: p[5] };
    return encode(fp, place) === cursor ? place : undefined; // one spelling only, and only for this question
  } catch {
    return undefined;
  }
}

const clip = (value: unknown, max: number): string => (typeof value === 'string' ? [...value.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('') : '');

/** Which of these facts of one brain the person asking has hidden; it may fail, and then none is said to be. */
export type HiddenLookup = (scope: ResolvedScope, ids: readonly string[]) => Promise<ReadonlySet<string>>;

/** Whether this brain is a circle that repeats (R-029). */
export type RepeatsLookup = (scope: ResolvedScope) => Promise<boolean>;

/** A payment that holds for every edition of a circle that repeats (R-031 D32): hiding it once would hide it every time. */
export const isStandingPayment = (fact: { readonly type: string; readonly edition?: unknown }, repeats: boolean): boolean => repeats && fact.type === 'payment' && typeof fact.edition !== 'string';

/**
 * One page of the list over these brains. By default what is open: tasks and questions not closed, payments still to be paid, and events
 * that are not over (an event has no state; its date says, D11). `all` lists every one.
 */
export async function listFacts(adapter: StorageAdapter, userId: string, scopes: readonly ResolvedScope[], input: FactListInput, now: number, hidden?: HiddenLookup, repeats?: RepeatsLookup): Promise<Result<FactListView, CaciError>> {
  const { type, all } = input;
  const fp = createHash('sha256').update(JSON.stringify([userId, type, all, scopes.length === 1 ? keyOf(scopes[0] as ResolvedScope) : 'mine'])).digest('hex').slice(0, 32);
  let after: Place | undefined;
  if (input.cursor !== undefined) {
    after = decode(input.cursor, fp);
    if (after === undefined) return err(caciError('INVALID_INPUT', 'cursor is not one this service gave for this list', { field: 'cursor' }));
  }
  const today = localDay(now, input.timeZone);
  // the open index holds only what is open, so it stays small however long the history is
  const index = typeCategoryId(all || type === 'event' ? type : 'open');
  const found: Array<Place & { readonly scope: ResolvedScope; readonly data: JsonObject | undefined }> = [];
  let cut = false;
  for (const scope of scopes) {
    let cursor: string | null = null;
    do {
      const r = await query(scope.reader(adapter), { version: 1, graphId: scope.graphId, from: { partition: 'category', ids: [index] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: 1000, cursor } }, REACH);
      if (!r.ok) {
        if (scope.scope.kind === 'circle' && r.error.code === 'GRAPH_NOT_FOUND') break; // a circle nobody has filed into yet
        return err({ source: 'graph', error: r.error });
      }
      const out = r.value as NodesOutput;
      cut ||= out.truncated;
      for (const n of out.nodes) {
        // the data decides, not the index: a fact replaced or changed at the same moment may still be linked
        if (n.partition !== 'item' || !isCurrentFact(n.data) || factTypeOf(n.data) !== type) continue;
        const range = factRange(n.data);
        if (!all && (type === 'event' ? range !== undefined && range.end < today : !isOpenFact(n.data))) continue;
        found.push({ day: range?.start ?? '', at: madeAt(n.id, n.data), where: keyOf(scope), id: n.id, scope, data: n.data });
      }
      cursor = out.nextCursor;
    } while (cursor !== null);
  }
  found.sort(byPlace);
  const rest = after === undefined ? found : found.filter((f) => byPlace(f, after) > 0);
  const page = rest.slice(0, input.limit);
  const mine = new Set<string>();
  const repeating = new Set<ResolvedScope>();
  const details = new Map<string, ReadonlyArray<{ readonly id: string; readonly summary: string }>>();
  for (const scope of new Set(page.map((f) => f.scope))) {
    const here = page.filter((f) => f.scope === scope);
    if (hidden !== undefined) for (const id of await hidden(scope, here.map((f) => f.id))) mine.add(`${keyOf(scope)} ${id}`);
    if (type === 'payment' && (await repeats?.(scope)) === true) repeating.add(scope);
    if (type !== 'event') continue;
    const got = await readCompanions(adapter, scope, here, today);
    if (!got.ok) return got;
    const ids = [...new Set([...got.value.values()].flatMap((list) => list.map((f) => f.id)))];
    const left = hidden === undefined || ids.length === 0 ? new Set<string>() : await hidden(scope, ids);
    for (const [id, list] of got.value) {
      const shown = list.filter((f) => !left.has(f.id)).map((f) => Object.freeze({ id: f.id, summary: clip(f.data?.['summary'], SUMMARY_CHARS) || clip(f.data?.['title'], TITLE_CHARS) }));
      if (shown.length > 0) details.set(`${keyOf(scope)} ${id}`, Object.freeze(shown));
    }
  }
  const items = page.map((f) => {
    const date = factDateText(f.data);
    const edition = f.data?.['edition'];
    return Object.freeze({
      scope: f.scope.provenance,
      id: f.id,
      title: clip(f.data?.['title'], TITLE_CHARS),
      summary: clip(f.data?.['summary'], SUMMARY_CHARS),
      type,
      ...(isOpenFact(f.data) ? { open: true as const } : {}),
      ...(isClosedFact(f.data) ? { closed: true as const } : {}),
      ...(date === undefined ? {} : { date }),
      ...(typeof edition === 'string' ? { edition } : {}),
      ...(details.has(`${f.where} ${f.id}`) ? { details: details.get(`${f.where} ${f.id}`) as NonNullable<ListedFact['details']> } : {}),
      ...(mine.has(`${f.where} ${f.id}`) ? { hidden: true as const } : {}),
      ...(isStandingPayment({ type, edition }, repeating.has(f.scope)) ? { standing: true as const } : {}),
    });
  });
  return ok(Object.freeze({ type, items: Object.freeze(items), total: found.length, nextCursor: rest.length > page.length ? encode(fp, page.at(-1) as Place) : null, ...(cut ? { cut: true as const } : {}) }));
}
