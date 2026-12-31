import { readCompanions } from './companions.js';
import type { JsonObject, StorageAdapter } from '../graph_store/index.js';
import { err, ok, query, type Result } from '../graph_store/index.js';
import { isCurrentFact, levelKey, sameLevel, wordsOf } from '../app/index.js';
import type { FactType, OpenCount, StatusEntry } from '../llm/index.js';
import { closingOf, editionCategoryId, factDateText, factRange, factTypeOf, isClosedFact, isDue, isIndexCategoryId, isOpenFact, monthCategoryId, monthsOf, overlaps, typeCategoryId, type DateRange, type RepeatKind } from '../llm/index.js';
import type { Provenance, ResolvedScope } from '../scopes/index.js';
import type { CaciError } from './errors.js';

// The context of a status request (R-011): what the person can read, as numbered entries, newest first, within a
// size budget. Every scope is read on its own through the public `query` and never merged; an entry keeps the
// provenance of the scope it came from (kept beside the entries, never sent to the model as anything but a label).
// Nothing is written and nothing is kept.

export interface StatusContextLimits {
  /** Characters (entry text plus where it came from) over all entries of a question. Default 60,000 (B4; it was 12,000 from the Haiku days). */
  readonly maxTotalChars?: number;
  /** The same for a check, the Pulse included (B4): its window already chooses the facts, so it may send more. Default 60,000 (B4). */
  readonly maxCheckChars?: number;
  /** Of a check's budget, at most this much for facts with no date (B4): they come after the window's own and are mostly noise to it. Default 12,000. */
  readonly maxCheckUndatedChars?: number;
  /** One entry's text is cut to this many characters. Default 600. */
  readonly maxEntryChars?: number;
  /** The newest this many items of each scope are candidates. Default 200. */
  readonly maxPerScope?: number;
  /** At most this many items of one scope are read at all. Default 2,000. */
  readonly maxReadPerScope?: number;
  /** Graphs read at the same time. Default 4. */
  readonly maxConcurrentReads?: number;
  /** A check (R-028 D8) keeps a due fact this many days after its date, until it is resolved. Default 90. */
  readonly dueLookbackDays?: number;
  /** A check reads at most this many facts of one month, newest first. Default 500. */
  readonly maxPerMonth?: number;
}

export const DEFAULT_STATUS_CONTEXT_LIMITS = Object.freeze({ maxTotalChars: 60_000, maxCheckChars: 60_000, maxCheckUndatedChars: 12_000, maxEntryChars: 600, maxPerScope: 200, maxReadPerScope: 2000, maxConcurrentReads: 4, dueLookbackDays: 90, maxPerMonth: 500 });

/** A fact's own words, one line each (R-025 A6); empty when it has none. */
export interface FactWords {
  readonly title: string;
  readonly summary: string;
}

/** What kind of thing a cited fact is (R-031 D17), so a screen offers only the buttons that mean something. */
export interface FactKind {
  readonly type: FactType;
  /** Still to be done, answered or paid. */
  readonly open?: true;
  /** Closed for everyone (D12): done, answered or settled. */
  readonly closed?: true;
  /** The edition it is about, in a circle that repeats. */
  readonly edition?: string;
}

/** A fact's kind, from its data. */
export const factKindOf = (data: JsonObject | undefined): FactKind =>
  Object.freeze({ type: factTypeOf(data), ...(isOpenFact(data) ? { open: true as const } : {}), ...(isClosedFact(data) ? { closed: true as const } : {}), ...(typeof data?.['edition'] === 'string' ? { edition: data['edition'] } : {}) });

/** The longest title and summary an answer carries for a cited fact (R-025 A6): the same as the change log keeps. */
export const FACT_TITLE_MAX = 200;
export const FACT_SUMMARY_MAX = 400;

export interface StatusContext {
  /** The numbered entries (position + 1 is the number): for a question, the facts found for it first (R-027 D18), then the newest. */
  readonly entries: readonly StatusEntry[];
  /** Where each entry came from, in the same order. */
  readonly provenance: readonly Provenance[];
  /** The graph id of each entry's item, in the same order (never sent to the model; the controller turns it into a fact reference). */
  readonly ids: readonly string[];
  /** Each entry's title and summary as a person reads them, in the same order (R-025 A6): for the page, beside the fact's reference. */
  readonly words: readonly FactWords[];
  /** What kind of thing each entry is, in the same order (R-031 D17). */
  readonly kinds: readonly FactKind[];
  /** For a check (R-031 D21): each brain with facts still open, how many the asker may read and has not hidden, and how many of them are entries here. */
  readonly open: readonly OpenCount[];
  /** Items read and not used (too old for the budget or beyond the per-scope cap). Facts the asker has resolved are not counted here. */
  readonly entriesLeftOut: number;
  /** Facts left out because the asker has resolved them (R-025 D11), counted apart from `entriesLeftOut`. */
  readonly entriesResolved: number;
  /** True when the resolved facts could not be looked up, so nothing was left out for that reason (R-025 VR-NFR-03). */
  readonly resolutionsUnavailable: boolean;
  /** For a check (R-028 D8): dated facts left out because their date is outside the window and they are not overdue. 0 otherwise. */
  readonly entriesOutsideWindow: number;
  /** For a check: how many month reads stopped at `maxPerMonth` (so older facts of that month were not read). 0 otherwise. */
  readonly monthsCapped: number;
}

/** A scope that repeats (R-029): the edition a request is about when it names none, as `defaultEdition` gives it for now. */
export interface ScopeEdition {
  readonly current: string;
  /** How it repeats; weekly and monthly ask about the current edition only, as a question's years are not their labels. Default yearly. */
  readonly repeats?: RepeatKind;
  /** Today in the asker's zone, `YYYY-MM-DD`: the day a yearly brain's standing `from` is judged by (D10). */
  readonly today?: string;
}

/** The editions a request is about, as labels in the brain's form (R-029 D11): a yearly brain's asked years, else the current edition. */
export function askedEditions(edition: ScopeEdition, question?: string): string[] {
  return (edition.repeats ?? 'yearly') === 'yearly' ? askedYears(edition.current, question) : [edition.current];
}

/** The day a standing fact's `from` is judged by (D10): a weekly class's own day, the first of a month, else today. */
function askedDay(edition: ScopeEdition): string | undefined {
  if (edition.repeats === 'weekly') return edition.current;
  if (edition.repeats === 'monthly') return `${edition.current}-01`;
  return edition.today;
}

/**
 * A fact's level as the entry shows it (R-029 D9 to D11): its edition, or standing; a standing fact says when its `from` is still to
 * come on the day asked about (the earlier value holds until then), and when the asked edition has its own fact for the same key.
 */
function levelText(data: JsonObject | undefined, day: string | undefined, ownFor: string | undefined): string | undefined {
  const level = levelKey(data);
  if (level === undefined) return undefined;
  if (level !== 'standing') return `level: edition ${level.slice('edition:'.length)}`;
  const from = typeof data?.['from'] === 'string' ? data['from'] : undefined;
  // a day compares with a month as text: "2027-02-04" < "2027-03" <= "2027-03-04"
  const notYet = from !== undefined && day !== undefined && day < from;
  return `level: standing${from === undefined ? '' : ` from ${from}`}${notYet ? ` (not yet on ${day}: until then the earlier value holds)` : ''}${ownFor === undefined ? '' : ` (for ${ownFor} its own entry holds instead)`}`;
}

/** The most years of editions one request reads through their index categories (R-029 D12). */
export const MAX_ASKED_YEARS = 3;
/** Facts read from one index category, newest first (R-027 D17: bounded). */
export const INDEX_READ = 500;

/**
 * The calendar years a request is about (R-029 D11, D12): "the current one unless the question names another". The years the words
 * name ("2027"), and the year before or after the current one for "last year" or "next year", in that order and at most
 * `MAX_ASKED_YEARS`; when they name none, the current edition's year.
 */
export function askedYears(current: string, question?: string): string[] {
  const base = Number(current.slice(0, 4));
  const years: string[] = [];
  const text = question ?? '';
  for (const m of text.matchAll(/\b(19|20|21)\d{2}\b/gu)) years.push(m[0]);
  if (/\b(last|previous) year\b/iu.test(text)) years.push(String(base - 1));
  if (/\bnext year\b/iu.test(text)) years.push(String(base + 1));
  return years.length === 0 ? [String(base)] : [...new Set(years)].slice(0, MAX_ASKED_YEARS);
}

/** Where a fact stands in a repeating brain's order (D11): 0 an asked edition (by its whole label), 1 standing, 2 anything else (and every fact elsewhere). */
function levelRank(data: JsonObject | undefined, asked: readonly string[] | undefined): number {
  if (asked === undefined) return 2;
  const level = levelKey(data);
  if (level === 'standing') return 1;
  return level !== undefined && asked.includes(level.slice('edition:'.length)) ? 0 : 2;
}

/** The window of a check (R-028 D8): its first and last day, `YYYY-MM-DD`, in the asker's zone (R-018 D6, D7). */
export interface CheckWindow {
  readonly fromDay: string;
  readonly toDay: string;
}

/**
 * Says which of these fact ids (of one scope) the asker has resolved (R-025). May throw when the answer cannot be had: the context is then
 * built without the filter and says so. Called with at most 500 ids.
 */
export type ResolvedLookup = (scope: ResolvedScope, ids: readonly string[]) => Promise<ReadonlySet<string>>;

/** A check reads at most this many open facts of one brain through their index, newest first (R-031 D21). */
export const MAX_OPEN_PER_SCOPE = 100;
const PAGE = 500;
const BATCH = 50;
const RESOLVED_BATCH = 500;
/** Retrieval (R-027 D18): categories matched, facts read from each, and the most categories listed to match against. */
const RETRIEVE_CATEGORIES = 8;
const RETRIEVE_PER_CATEGORY = 200;
const RETRIEVE_CATEGORY_READ = 5000;
const NAME_CLIP = 60;
const EXTRA_KEYS = 5;
/** Fields shown in their own way, not as `key: value` extras: the stamps, the text, and the date (R-028 D10). */
const STAMP_KEYS = ['contributedBy', 'contributedAt', 'title', 'summary', 'when', 'until', 'due', 'closedAt', 'settledBy'] as const;
/** The most of a settling fact's words that go with the fact it closed (R-031 D22). */
const SETTLED_CHARS = 200;

const clip = (text: string, max: number): string => [...text].slice(0, max).join('');
const oneLine = (text: string): string => text.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
const isMissingGraph = (e: CaciError): boolean => e.source === 'graph' && e.error.code === 'GRAPH_NOT_FOUND';
/** Plain code-unit order, so nothing depends on the machine's locale. */
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** The day `days` after (or before) a day, `YYYY-MM-DD`, in calendar arithmetic. */
const dayAdd = (day: string, days: number): string => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + days)).toISOString().slice(0, 10);

/** The time an item was made: a circle item's `contributedAt`, else the time inside a minted id (`note-<9 base-36 digits>-...`), else unknown. */
export function timeOf(id: string, data: JsonObject | undefined, now: number): number | undefined {
  const stamp = data?.contributedAt;
  if (typeof stamp === 'number' && Number.isSafeInteger(stamp) && stamp > 0 && stamp <= now + 86_400_000) return stamp;
  const m = /^[a-z]+-([0-9a-z]{9})-/.exec(id);
  if (m !== null) {
    const ms = Number.parseInt(m[1] as string, 36);
    if (Number.isSafeInteger(ms) && ms >= Date.UTC(2020, 0, 1) && ms <= now + 86_400_000) return ms;
  }
  return undefined;
}

/** An earlier version of a fact (R-027 D11): what it said, and when a later fact replaced it. */
interface Earlier {
  readonly id: string;
  readonly text: string;
  readonly until: number | undefined;
  /** Its level in a brain that repeats (R-029), as `levelKey` says it. */
  readonly level?: string;
}

/** An earlier version as it is kept: what it said, when it was replaced, and its level (R-029). */
function earlierFrom(n: { readonly id: string; readonly data?: JsonObject }, said: string, at: unknown): Earlier {
  const level = levelKey(n.data);
  return { id: n.id, text: said, until: typeof at === 'number' && Number.isSafeInteger(at) ? at : undefined, ...(level === undefined ? {} : { level }) };
}

/** At most this many earlier versions go with a fact into the context (R-027 D11). */
const MAX_EARLIER = 3;

/**
 * The earlier versions of a fact, newest first: the facts it superseded, and the facts those superseded, as far as they were
 * read. `byReplacer` maps a fact's id to the facts it replaced.
 */
function earlierOf(id: string, byReplacer: ReadonlyMap<string, readonly Earlier[]>, level?: string): Earlier[] {
  const out: Earlier[] = [];
  const seen = new Set([id]);
  let frontier = [id];
  while (frontier.length > 0 && out.length < 50) {
    const next: string[] = [];
    for (const f of frontier) for (const e of byReplacer.get(f) ?? []) if (!seen.has(e.id)) {
      seen.add(e.id);
      out.push(e);
      next.push(e.id);
    }
    frontier = next;
  }
  const sorted = out.sort((a, b) => (b.until ?? -1) - (a.until ?? -1) || byText(a.id, b.id));
  // R-029 (failure 3): versions of another edition do not take the places of this fact's own; they follow, as many again at most
  const own = sorted.filter((e) => sameLevel(e.level, level));
  return [...own.slice(0, MAX_EARLIER), ...sorted.filter((e) => !own.includes(e)).slice(0, MAX_EARLIER)];
}

/** One line for the earlier versions: `earlier: "about 8am" until 2027-02-08; "…" until …`. */
const earlierText = (list: readonly Earlier[]): string =>
  `earlier: ${list.map((e) => `"${clip(e.text, 120)}"${e.until === undefined ? '' : ` until ${new Date(e.until).toISOString().slice(0, 10)}`}`).join('; ')}`;

const lineOf = (value: unknown, max: number): string => (typeof value === 'string' ? clip(oneLine(value), max) : '');
/** A fact's title and summary for the page: from the data already read, never a new read. */
const wordsFor = (data: JsonObject | undefined): FactWords => Object.freeze({ title: lineOf(data?.title, FACT_TITLE_MAX), summary: lineOf(data?.summary, FACT_SUMMARY_MAX) });

/** What an entry says of a closed fact (R-031 D22): that it is closed, when, and in words what settled it when the asker may read that too. */
function closedText(data: JsonObject | undefined, settled: string | undefined): string | undefined {
  const closing = closingOf(data);
  if (closing === undefined) return undefined;
  return `closed for everyone${closing.at === undefined ? '' : ` on ${new Date(closing.at).toISOString().slice(0, 10)}`}, no longer to be done, answered or paid${settled === undefined ? '' : `; settled by: "${settled}"`}`;
}

function textOf(data: JsonObject | undefined, categories: readonly string[], maxChars: number, earlier: readonly Earlier[] = [], level?: string, settled?: string): string {
  const parts: string[] = [];
  const title = typeof data?.title === 'string' ? oneLine(data.title) : '';
  const summary = typeof data?.summary === 'string' ? oneLine(data.summary) : '';
  if (title !== '' && summary !== '') parts.push(`${clip(title, 120)}: ${clip(summary, 300)}`);
  else if (title !== '' || summary !== '') parts.push(clip(title || summary, 300));
  // R-028 D10: the date in words, from the data, so the model need not read it from the summary
  const date = factDateText(data);
  if (date !== undefined) parts.push(`when: ${date}`);
  const closed = closedText(data, settled);
  if (closed !== undefined) parts.push(closed);
  // R-029: the level, said once; its fields are then not repeated among the rest (a fact without a level shows as before)
  if (level !== undefined) parts.push(level);
  if (earlier.length > 0) parts.push(earlierText(earlier));
  let extras = 0;
  for (const [key, value] of Object.entries(data ?? {})) {
    if ((STAMP_KEYS as readonly string[]).includes(key) || extras >= EXTRA_KEYS) continue;
    if (key === 'state' && closed !== undefined) continue;
    if (level !== undefined && (key === 'standing' || key === 'edition' || key === 'from')) continue;
    const shown = typeof value === 'string' ? oneLine(value) : JSON.stringify(value) ?? '';
    if (shown === '') continue;
    parts.push(`${clip(oneLine(key), 30)}: ${clip(shown, 100)}`);
    extras++;
  }
  if (categories.length > 0) parts.push(`filed under ${categories.slice(0, 8).map((c) => clip(oneLine(c), 40)).join(', ')}`);
  return clip(parts.join('; ') || '(no text)', maxChars);
}

interface Candidate {
  readonly scopeIndex: number;
  readonly id: string;
  readonly when: number | undefined;
  readonly data: JsonObject | undefined;
}

type NodesOut = { nodes: Array<{ partition: string; id: string; data?: JsonObject }>; nextCursor: string | null };
type SubgraphOut = { nodes: Array<{ partition: string; id: string; data?: JsonObject }>; edges: Array<{ item: string; category: string }>; nextCursor: string | null; truncated?: boolean };

export function createStatusContext(adapter: StorageAdapter, limits: StatusContextLimits = {}) {
  const settings = { ...DEFAULT_STATUS_CONTEXT_LIMITS, ...limits };
  for (const [name, value] of Object.entries(settings)) {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`createCaciController: status ${name} must be a positive whole number`);
  }

  /** Every read of a brain goes through the asker's own reader (R-030 D15), so what they may not see is not even counted here. */
  const read = async (where: ResolvedScope, input: Record<string, unknown>): Promise<Result<unknown, CaciError>> => {
    const r = await query(where.reader(adapter), { version: 1, graphId: where.graphId, ...input });
    return r.ok ? ok(r.value) : err({ source: 'graph', error: r.error });
  };

  /**
   * The newest items of one scope, with the number read (to say how many were left out). Items are listed newest first
   * (R-027 D17: ids sort in creation order), so past `maxReadPerScope` facts it is the oldest that are not read.
   */
  async function candidates(r: ResolvedScope, scopeIndex: number, now: number, resolvedLookup?: ResolvedLookup, undatedOnly = false, leaveClosed = false): Promise<Result<{ items: Candidate[]; read: number; resolved: number; unavailable: boolean; earlier: Map<string, Earlier[]>; datedSkipped: Set<string>; readIds: ReadonlySet<string> }, CaciError>> {
    const items: Candidate[] = [];
    // a check (R-028 D9) takes its dated facts from the months; here, a dated fact is skipped and remembered
    const datedSkipped = new Set<string>();
    const earlier = new Map<string, Earlier[]>();
    let cursor: string | null = null;
    for (let pages = 0; pages < Math.ceil(settings.maxReadPerScope / PAGE) + 1 && items.length < settings.maxReadPerScope; pages++) {
      const listed = await read(r, { from: { all: true }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: PAGE, order: 'desc', ...(cursor === null ? {} : { cursor }) } });
      if (!listed.ok) return listed;
      const out = listed.value as NodesOut;
      // a superseded fact (R-027 D10) is history: it is neither sent as an entry nor counted as left out; it goes with the fact
      // that replaced it, as an earlier version (D11)
      for (const n of out.nodes) {
        if (n.partition !== 'item') continue;
        if (!isCurrentFact(n.data)) {
          const by = n.data?.['supersededBy'];
          const at = n.data?.['supersededAt'];
          const said = typeof n.data?.['summary'] === 'string' ? oneLine(n.data['summary']) : typeof n.data?.['title'] === 'string' ? oneLine(n.data['title']) : '';
          if (typeof by === 'string' && said !== '') earlier.set(by, [...(earlier.get(by) ?? []), earlierFrom(n, said, at)]);
          continue;
        }
        if (leaveClosed && isClosedFact(n.data)) continue; // finished for everyone (R-031 D22): neither sent nor counted, like history
        if (undatedOnly && factRange(n.data) !== undefined) {
          datedSkipped.add(n.id);
          continue;
        }
        if (items.length < settings.maxReadPerScope) items.push({ scopeIndex, id: n.id, when: timeOf(n.id, n.data, now), data: n.data });
      }
      if (out.nextCursor === null) break;
      cursor = out.nextCursor;
    }
    // facts the asker has resolved are left out before the newest are chosen, so they never take a place from one that is still open (R-025 D11)
    let open = items;
    let resolved = 0;
    let unavailable = false;
    if (resolvedLookup !== undefined && items.length > 0) {
      try {
        const done = new Set<string>();
        for (let at = 0; at < items.length; at += RESOLVED_BATCH) for (const id of await resolvedLookup(r, items.slice(at, at + RESOLVED_BATCH).map((c) => c.id))) done.add(id);
        open = items.filter((c) => !done.has(c.id));
        resolved = items.length - open.length;
      } catch {
        unavailable = true;
      }
    }
    const newest = [...open].sort((a, b) => (b.when ?? -1) - (a.when ?? -1) || byText(a.id, b.id)).slice(0, settings.maxPerScope);
    return ok({ items: newest, read: open.length, resolved, unavailable, earlier, datedSkipped, readIds: new Set(open.map((c) => c.id)) });
  }

  /**
   * The dated facts of one scope for a check (R-028 D8): the window's months and the lookback's are read (each a month category,
   * newest first, at most `maxPerMonth` facts); a fact whose date overlaps the window is in it, a due fact that ended before the
   * window and within the lookback is overdue, and any other dated fact is outside. Facts the asker has resolved are left out of the
   * first two. Superseded facts met on the way become earlier versions. Reads only, and never more than the months.
   */
  async function inWindow(r: ResolvedScope, scopeIndex: number, now: number, window: CheckWindow, earlier: Map<string, Earlier[]>, resolvedLookup?: ResolvedLookup): Promise<Result<{ overdue: Array<Candidate & { range: DateRange }>; within: Array<Candidate & { range: DateRange }>; outside: Set<string>; found: Set<string>; capped: number }, CaciError>> {
    const span: DateRange = { start: window.fromDay, end: window.toDay };
    const lookbackStart = dayAdd(window.fromDay, -settings.dueLookbackDays);
    const months = [...new Set([...monthsOf({ start: lookbackStart, end: window.fromDay }), ...monthsOf(span)])];
    const found = new Map<string, Candidate & { range: DateRange; due: boolean }>();
    const outside = new Set<string>();
    let capped = 0;
    for (const month of months) {
      const listed = await read(r, { from: { partition: 'category', ids: [monthCategoryId(month)] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: settings.maxPerMonth, order: 'desc' } });
      if (!listed.ok) return listed;
      const out = listed.value as NodesOut;
      if (out.nextCursor !== null) capped++;
      for (const n of out.nodes) {
        if (n.partition !== 'item' || found.has(n.id)) continue;
        if (!isCurrentFact(n.data)) {
          const by = n.data?.['supersededBy'];
          const at = n.data?.['supersededAt'];
          const said = typeof n.data?.['summary'] === 'string' ? oneLine(n.data['summary']) : typeof n.data?.['title'] === 'string' ? oneLine(n.data['title']) : '';
          if (typeof by === 'string' && said !== '' && !(earlier.get(by) ?? []).some((e) => e.id === n.id)) earlier.set(by, [...(earlier.get(by) ?? []), earlierFrom(n, said, at)]);
          continue;
        }
        const range = factRange(n.data);
        if (range === undefined || isClosedFact(n.data)) continue; // a closed fact is in no check (R-031 D22)
        if (overlaps(range, span) || (isDue(n.data) && range.end < window.fromDay && range.end >= lookbackStart)) found.set(n.id, { scopeIndex, id: n.id, when: timeOf(n.id, n.data, now), data: n.data, range, due: isDue(n.data) });
        else outside.add(n.id);
      }
    }
    let ids = [...found.keys()];
    if (resolvedLookup !== undefined && ids.length > 0) {
      try {
        const done = new Set<string>();
        for (let at = 0; at < ids.length; at += RESOLVED_BATCH) for (const id of await resolvedLookup(r, ids.slice(at, at + RESOLVED_BATCH))) done.add(id);
        ids = ids.filter((id) => !done.has(id));
      } catch {
        // as for the newest facts: without the lookup nothing is left out for that reason
      }
    }
    const byDate = (a: { range: DateRange; id: string }, b: { range: DateRange; id: string }): number => byText(a.range.start, b.range.start) || byText(a.range.end, b.range.end) || byText(a.id, b.id);
    const kept = ids.map((id) => found.get(id) as Candidate & { range: DateRange; due: boolean });
    return ok({ overdue: kept.filter((c) => !overlaps(c.range, span)).sort(byDate), within: kept.filter((c) => overlaps(c.range, span)).sort(byDate), outside, found: new Set(found.keys()), capped });
  }

  /**
   * What is still open in one scope, for a check (R-031 D21), through the index of open facts: how many there are, and the newest of those
   * the check may use, so an old task is not lost behind newer facts. In a check with a window that is the undated ones: a day is judged by the
   * months, which end an overdue one after a while (R-028 D8). What the asker hid is not counted.
   */
  async function stillOpen(r: ResolvedScope, scopeIndex: number, now: number, window: CheckWindow | undefined, resolvedLookup?: ResolvedLookup): Promise<Result<{ total: number; items: Candidate[]; more: number }, CaciError>> {
    let all: Candidate[] = [];
    let cursor: string | null = null;
    do {
      const listed = await read(r, { from: { partition: 'category', ids: [typeCategoryId('open')] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: PAGE, order: 'desc', ...(cursor === null ? {} : { cursor }) } });
      if (!listed.ok) return listed;
      const out = listed.value as NodesOut;
      // the data decides, not the index, as for the lists
      for (const n of out.nodes) if (n.partition === 'item' && isCurrentFact(n.data) && isOpenFact(n.data)) all.push({ scopeIndex, id: n.id, when: timeOf(n.id, n.data, now), data: n.data });
      cursor = out.nextCursor;
    } while (cursor !== null);
    if (resolvedLookup !== undefined && all.length > 0) {
      try {
        const done = new Set<string>();
        for (let at = 0; at < all.length; at += RESOLVED_BATCH) for (const id of await resolvedLookup(r, all.slice(at, at + RESOLVED_BATCH).map((c) => c.id))) done.add(id);
        all = all.filter((c) => !done.has(c.id));
      } catch {
        // as for the newest facts: without the lookup nothing is left out for that reason
      }
    }
    const usable = all.filter((c) => window === undefined || factRange(c.data) === undefined).sort((a, b) => (b.when ?? -1) - (a.when ?? -1) || byText(b.id, a.id));
    return ok({ total: all.length, items: usable.slice(0, MAX_OPEN_PER_SCOPE), more: Math.max(0, usable.length - MAX_OPEN_PER_SCOPE) });
  }

  /**
   * Retrieval through the graph for a question (R-027 D18): the question's words are matched to the scope's category names and
   * ids; the current facts filed under the best categories are read and ranked by words shared with the question, then by how
   * many of the matched categories they are filed under, then newest. Superseded facts met on the way are kept as earlier
   * versions. Facts the asker has resolved are left out. Reads only, and never the whole brain: the category list and at most
   * `RETRIEVE_PER_CATEGORY` facts of each of `RETRIEVE_CATEGORIES` categories.
   */
  async function related(r: ResolvedScope, scopeIndex: number, question: string, now: number, earlier: Map<string, Earlier[]>, resolvedLookup?: ResolvedLookup): Promise<Result<Array<Candidate & { readonly score: number; readonly hits: number }>, CaciError>> {
    const wanted = wordsOf(question);
    if (wanted.size === 0) return ok([]);
    const scored: Array<{ id: string; score: number }> = [];
    let cursor: string | null = null;
    let seen = 0;
    do {
      const listed = await read(r, { from: { all: true }, filter: { partition: 'category' }, return: { shape: 'nodes', includeData: true }, page: { limit: PAGE, ...(cursor === null ? {} : { cursor }) } });
      if (!listed.ok) return listed;
      const out = listed.value as NodesOut;
      for (const n of out.nodes) {
        if (isIndexCategoryId(n.id)) continue; // the system's date index (R-028 D11) is not a subject to match
        const name = typeof n.data?.['name'] === 'string' ? n.data['name'] : '';
        const score = [...wordsOf(`${name} ${n.id.replace(/[-_]/g, ' ')}`)].filter((w) => wanted.has(w)).length;
        if (score > 0) scored.push({ id: n.id, score });
      }
      seen += out.nodes.length;
      cursor = seen >= RETRIEVE_CATEGORY_READ ? null : out.nextCursor;
    } while (cursor !== null);
    const best = scored.sort((a, b) => b.score - a.score || byText(a.id, b.id)).slice(0, RETRIEVE_CATEGORIES);
    const facts = new Map<string, { data: JsonObject | undefined; hits: number }>();
    for (const c of best) {
      const listed = await read(r, { from: { partition: 'category', ids: [c.id] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: RETRIEVE_PER_CATEGORY, order: 'desc' } });
      if (!listed.ok) return listed;
      for (const n of (listed.value as NodesOut).nodes) {
        if (n.partition !== 'item') continue;
        if (!isCurrentFact(n.data)) {
          const by = n.data?.['supersededBy'];
          const at = n.data?.['supersededAt'];
          const said = typeof n.data?.['summary'] === 'string' ? oneLine(n.data['summary']) : typeof n.data?.['title'] === 'string' ? oneLine(n.data['title']) : '';
          if (typeof by === 'string' && said !== '' && !(earlier.get(by) ?? []).some((e) => e.id === n.id)) earlier.set(by, [...(earlier.get(by) ?? []), earlierFrom(n, said, at)]);
          continue;
        }
        const known = facts.get(n.id);
        facts.set(n.id, { data: n.data, hits: (known?.hits ?? 0) + 1 });
      }
    }
    let ids = [...facts.keys()];
    if (resolvedLookup !== undefined && ids.length > 0) {
      try {
        const done = await resolvedLookup(r, ids.slice(0, RESOLVED_BATCH));
        ids = ids.filter((id) => !done.has(id));
      } catch {
        // as for the newest facts: without the lookup nothing is left out for that reason
      }
    }
    const textWords = (data: JsonObject | undefined): Set<string> => wordsOf(['title', 'summary', 'key'].map((k) => (typeof data?.[k] === 'string' ? data[k] : '')).join(' '));
    return ok(
      ids
        .map((id) => {
          const f = facts.get(id) as { data: JsonObject | undefined; hits: number };
          return { scopeIndex, id, when: timeOf(id, f.data, now), data: f.data, score: [...textWords(f.data)].filter((w) => wanted.has(w)).length, hits: f.hits };
        })
        .sort((a, b) => b.score - a.score || b.hits - a.hits || (b.when ?? -1) - (a.when ?? -1) || byText(a.id, b.id)),
    );
  }

  /**
   * The facts of a repeating scope read through its index categories (R-029 D12): the asked years' editions and the standing facts,
   * each newest first and at most `INDEX_READ`, so an old fact that still holds, or another year's, is not lost behind the newest 200
   * of a subject (failure 4). Superseded facts become earlier versions; facts the asker has resolved are left out. Reads only.
   */
  async function indexed(r: ResolvedScope, scopeIndex: number, years: readonly string[], now: number, earlier: Map<string, Earlier[]>, resolvedLookup?: ResolvedLookup, leaveClosed = false): Promise<Result<Candidate[], CaciError>> {
    const found = new Map<string, Candidate>();
    for (const category of [...years.map((year) => editionCategoryId({ edition: year })), editionCategoryId({ standing: true })]) {
      const listed = await read(r, { from: { partition: 'category', ids: [category] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: INDEX_READ, order: 'desc' } });
      if (!listed.ok) return listed;
      for (const n of (listed.value as NodesOut).nodes) {
        if (n.partition !== 'item' || found.has(n.id)) continue;
        if (!isCurrentFact(n.data)) {
          const by = n.data?.['supersededBy'];
          const said = typeof n.data?.['summary'] === 'string' ? oneLine(n.data['summary']) : typeof n.data?.['title'] === 'string' ? oneLine(n.data['title']) : '';
          if (typeof by === 'string' && said !== '' && !(earlier.get(by) ?? []).some((e) => e.id === n.id)) earlier.set(by, [...(earlier.get(by) ?? []), earlierFrom(n, said, n.data?.['supersededAt'])]);
          continue;
        }
        if (leaveClosed && isClosedFact(n.data)) continue;
        found.set(n.id, { scopeIndex, id: n.id, when: timeOf(n.id, n.data, now), data: n.data });
      }
    }
    let ids = [...found.keys()];
    if (resolvedLookup !== undefined && ids.length > 0) {
      try {
        const done = new Set<string>();
        for (let at = 0; at < ids.length; at += RESOLVED_BATCH) for (const id of await resolvedLookup(r, ids.slice(at, at + RESOLVED_BATCH))) done.add(id);
        ids = ids.filter((id) => !done.has(id));
      } catch {
        // as for the newest facts: without the lookup nothing is left out for that reason
      }
    }
    return ok(ids.map((id) => found.get(id) as Candidate));
  }

  /** What settled the closed facts among these, in words (R-031 D22), by the settling fact's id: read as the asker, so one they may not see says nothing (D23). */
  async function settledWords(where: ResolvedScope, facts: readonly Candidate[]): Promise<Result<Map<string, string>, CaciError>> {
    const found = new Map<string, string>();
    const ids = [...new Set(facts.flatMap((c) => closingOf(c.data)?.by ?? []))];
    for (let at = 0; at < ids.length; at += BATCH) {
      const r = await read(where, { from: { partition: 'item', ids: ids.slice(at, at + BATCH) }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } });
      if (!r.ok) return r;
      for (const n of (r.value as NodesOut).nodes) {
        const said = lineOf(n.data?.['summary'], SETTLED_CHARS) || lineOf(n.data?.['title'], SETTLED_CHARS);
        if (said !== '') found.set(n.id, said);
      }
    }
    return ok(found);
  }

  /** Category names (or ids) for the given items, from edges read through named seeds. */
  async function categoriesOf(where: ResolvedScope, ids: readonly string[]): Promise<Result<Map<string, string[]>, CaciError>> {
    const found = new Map<string, string[]>();
    for (let at = 0; at < ids.length; at += BATCH) {
      let cursor: string | null = null;
      for (let pages = 0; pages < 10; pages++) {
        const r = await read(where, { from: { partition: 'item', ids: ids.slice(at, at + BATCH) }, traverse: { depth: 1 }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000, ...(cursor === null ? {} : { cursor }) } });
        if (!r.ok) return r;
        const out = r.value as SubgraphOut;
        const names = new Map(out.nodes.filter((n) => n.partition === 'category').map((n) => [n.id, typeof n.data?.name === 'string' && n.data.name !== '' ? n.data.name : n.id] as const));
        for (const e of out.edges) if (!isIndexCategoryId(e.category)) found.set(e.item, [...(found.get(e.item) ?? []), names.get(e.category) ?? e.category]);
        if (out.nextCursor === null) break;
        cursor = out.nextCursor;
      }
    }
    for (const [id, list] of found) found.set(id, [...new Set(list)].sort(byText));
    return ok(found);
  }

  return {
    /** Builds the context from the scopes the person may read right now, in the order given (their own brain first). */
    /**
     * `question`, for a request in the person's own words (not a check), turns on retrieval through the graph (R-027 D18): the
     * facts found for it come first, and the newest facts fill what budget is left.
     */
    /**
     * `window`, for a check (R-028 D8, D9), reads the dated facts through the window's months: overdue dues first, then the facts in
     * the window by date, then undated facts newest first; any other dated fact is left out and counted. With no dated facts the
     * context is the same as without a window.
     */
    /**
     * `editions`, in the order of `readable`, says which scopes repeat and their current edition (R-029): their asked years' and
     * standing facts are read through the index categories and come before the newest, the asked edition first (D11, D12).
     */
    async read(readable: readonly ResolvedScope[], now: number, resolvedLookup?: ResolvedLookup, question?: string, window?: CheckWindow, editions: ReadonlyArray<ScopeEdition | undefined> = []): Promise<Result<StatusContext, CaciError>> {
      const perScope: Array<{ items: Candidate[]; read: number; resolved: number; unavailable: boolean; earlier: Map<string, Earlier[]>; datedSkipped: Set<string>; readIds: ReadonlySet<string> } | undefined> = [];
      for (let at = 0; at < readable.length; at += settings.maxConcurrentReads) {
        const chunk = readable.slice(at, at + settings.maxConcurrentReads);
        const results = await Promise.all(chunk.map((r, k) => candidates(r, at + k, now, resolvedLookup, window !== undefined, question === undefined)));
        for (const [k, result] of results.entries()) {
          const r = chunk[k] as ResolvedScope;
          if (result.ok) perScope[at + k] = result.value;
          else if (r.scope.kind === 'circle' && isMissingGraph(result.error)) perScope[at + k] = undefined; // a circle without its graph contributes nothing
          else return result;
        }
      }
      const newest = perScope.flatMap((s) => s?.items ?? []);
      const totalRead = perScope.reduce((n, s) => n + (s?.read ?? 0), 0);
      newest.sort((a, b) => (b.when ?? -1) - (a.when ?? -1) || a.scopeIndex - b.scopeIndex || byText(a.id, b.id));
      // R-029 D12: a repeating scope's asked years and standing facts, through its index categories
      // the index is read by calendar year (D12); the order compares whole labels, so last week's class is not this week's
      const labelsOf = editions.map((e) => (e === undefined ? undefined : askedEditions(e, question)));
      const yearsOf = labelsOf.map((labels) => (labels === undefined ? undefined : [...new Set(labels.map((label) => label.slice(0, 4)))]));
      const rankOf = (c: Candidate): number => levelRank(c.data, labelsOf[c.scopeIndex]);
      const fromIndex: Candidate[] = [];
      for (const [index, r] of readable.entries()) {
        const years = yearsOf[index];
        const scope = perScope[index];
        if (years === undefined || scope === undefined) continue;
        const got = await indexed(r, index, years, now, scope.earlier, resolvedLookup, question === undefined);
        if (!got.ok) {
          if (r.scope.kind === 'circle' && isMissingGraph(got.error)) continue;
          return got;
        }
        // at most as many as a scope's newest (`maxPerScope`) of the asked editions, and as many again of the standing facts, each
        // newest first, so the index widens what can be chosen without making every answer much longer to read
        const newestFirst = (a: Candidate, b: Candidate): number => (b.when ?? -1) - (a.when ?? -1) || byText(a.id, b.id);
        fromIndex.push(...got.value.filter((c) => rankOf(c) === 0).sort(newestFirst).slice(0, settings.maxPerScope), ...got.value.filter((c) => rankOf(c) === 1).sort(newestFirst).slice(0, settings.maxPerScope));
      }
      let found: Array<Candidate & { readonly score: number; readonly hits: number }> = [];
      if (question !== undefined) {
        for (const [index, r] of readable.entries()) {
          const scope = perScope[index];
          if (scope === undefined) continue;
          const got = await related(r, index, question, now, scope.earlier, resolvedLookup);
          if (!got.ok) return got;
          found.push(...got.value);
        }
        // the index's facts are ranked with those found by words (R-029 D11): what the question's words match first, then the asked
        // edition, standing facts and the rest; a scope that does not repeat has one rank, so its order is as before
        const wanted = wordsOf(question);
        const textWords = (data: JsonObject | undefined): Set<string> => wordsOf(['title', 'summary', 'key'].map((k) => (typeof data?.[k] === 'string' ? data[k] : '')).join(' '));
        const there = new Set(found.map((c) => `${c.scopeIndex}:${c.id}`));
        for (const c of fromIndex) if (!there.has(`${c.scopeIndex}:${c.id}`)) found.push({ ...c, score: [...textWords(c.data)].filter((w) => wanted.has(w)).length, hits: 0 });
        found = found.sort((a, b) => Number(a.score === 0) - Number(b.score === 0) || rankOf(a) - rankOf(b) || b.score - a.score || b.hits - a.hits || (b.when ?? -1) - (a.when ?? -1) || a.scopeIndex - b.scopeIndex || byText(a.id, b.id));
      } else {
        // a check or a plain status: the asked edition's facts, then the standing ones, each newest first, before the newest of all
        found = fromIndex.map((c) => ({ ...c, score: 0, hits: 0 })).sort((a, b) => rankOf(a) - rankOf(b) || (b.when ?? -1) - (a.when ?? -1) || a.scopeIndex - b.scopeIndex || byText(a.id, b.id));
      }
      // a check, or a status nobody typed (R-031 D21): what is still open, through its own index, however old it is
      const open: Candidate[] = [];
      const openTotals = new Map<number, number>();
      let openRead = 0;
      if (question === undefined) {
        for (const [index, r] of readable.entries()) {
          const scope = perScope[index];
          if (scope === undefined) continue;
          const got = await stillOpen(r, index, now, window, resolvedLookup);
          if (!got.ok) {
            if (r.scope.kind === 'circle' && isMissingGraph(got.error)) continue;
            return got;
          }
          if (got.value.total > 0) openTotals.set(index, got.value.total);
          open.push(...got.value.items);
          openRead += got.value.items.filter((c) => !scope.readIds.has(c.id)).length + got.value.more;
        }
        open.sort((a, b) => (b.when ?? -1) - (a.when ?? -1) || a.scopeIndex - b.scopeIndex || byText(a.id, b.id));
      }
      // a check (R-028 D8, D9): the dated facts of its window come first, read through the months
      let dated: Candidate[] = [];
      let outsideWindow = 0;
      let monthsCapped = 0;
      let datedRead = 0;
      if (window !== undefined) {
        const overdue: Array<Candidate & { range: DateRange }> = [];
        const within: Array<Candidate & { range: DateRange }> = [];
        for (const [index, r] of readable.entries()) {
          const scope = perScope[index];
          if (scope === undefined) continue;
          const got = await inWindow(r, index, now, window, scope.earlier, resolvedLookup);
          if (!got.ok) {
            if (r.scope.kind === 'circle' && isMissingGraph(got.error)) continue;
            return got;
          }
          overdue.push(...got.value.overdue);
          within.push(...got.value.within);
          monthsCapped += got.value.capped;
          outsideWindow += new Set([...got.value.outside, ...[...scope.datedSkipped].filter((id) => !got.value.found.has(id))]).size;
        }
        const byDate = (a: Candidate & { range: DateRange }, b: Candidate & { range: DateRange }): number => byText(a.range.start, b.range.start) || a.scopeIndex - b.scopeIndex || byText(a.id, b.id);
        // an event brings its time and place (R-031 D33), right after it and within the window's own budget, as they have no date to be read by
        const companions = new Map<string, Candidate[]>();
        for (const [index, r] of readable.entries()) {
          const events = within.filter((c) => c.scopeIndex === index).sort(byDate);
          if (events.length === 0) continue;
          const got = await readCompanions(adapter, r, events, window.fromDay);
          if (!got.ok) return got;
          const wanted = [...new Set([...got.value.values()].flatMap((list) => list.map((f) => f.id)))];
          let hidden: ReadonlySet<string> = new Set();
          if (resolvedLookup !== undefined && wanted.length > 0) {
            try {
              hidden = await resolvedLookup(r, wanted.slice(0, RESOLVED_BATCH));
            } catch {
              // as for the newest facts: without the lookup nothing is left out for that reason
            }
          }
          for (const [id, list] of got.value) companions.set(`${index}:${id}`, list.filter((f) => !hidden.has(f.id) && !isClosedFact(f.data)).map((f) => ({ scopeIndex: index, id: f.id, when: timeOf(f.id, f.data, now), data: f.data })));
        }
        const placed = new Set([...overdue, ...within].map((c) => `${c.scopeIndex}:${c.id}`));
        dated = [...overdue.sort(byDate)];
        for (const c of within.sort(byDate)) {
          dated.push(c);
          for (const f of companions.get(`${c.scopeIndex}:${c.id}`) ?? []) {
            if (placed.has(`${f.scopeIndex}:${f.id}`)) continue; // said once, with the first event it goes with
            placed.add(`${f.scopeIndex}:${f.id}`);
            dated.push(f);
          }
        }
        datedRead = overdue.length + within.length;
      }
      const first = new Set([...dated, ...open, ...found].map((c) => `${c.scopeIndex}:${c.id}`));
      // a check takes its dated facts from the months only: an index fact with a date outside the window stays out, as before
      const inChecks = (c: Candidate): boolean => window === undefined || factRange(c.data) === undefined;
      const isDated = new Set(dated.map((c) => `${c.scopeIndex}:${c.id}`));
      const isOpen = new Set(open.map((c) => `${c.scopeIndex}:${c.id}`));
      const all: Candidate[] = [...dated, ...open.filter((c) => !isDated.has(`${c.scopeIndex}:${c.id}`)), ...found.filter((c) => !isDated.has(`${c.scopeIndex}:${c.id}`) && !isOpen.has(`${c.scopeIndex}:${c.id}`) && inChecks(c)), ...newest.filter((c) => !first.has(`${c.scopeIndex}:${c.id}`))];

      // Take the facts found for the question, then the newest, until the budget is spent. Category names are read only for the
      // items that were taken.
      const chosen: Candidate[] = [];
      const budget = window === undefined ? settings.maxTotalChars : settings.maxCheckChars;
      let used = 0;
      let undatedUsed = 0;
      for (const c of all) {
        const where = whereOf((readable[c.scopeIndex] as ResolvedScope).provenance);
        const edition = editions[c.scopeIndex];
        const size = textOf(c.data, [], settings.maxEntryChars, earlierOf(c.id, perScope[c.scopeIndex]?.earlier ?? new Map(), levelKey(c.data)), edition === undefined ? undefined : levelText(c.data, askedDay(edition), undefined)).length + (closingOf(c.data)?.by === undefined ? 0 : SETTLED_CHARS + 20) + where.length + (edition === undefined ? 30 : 70); // 30 for the category names that may be added, 40 more for a level's notes
        if (used + size > budget) break;
        if (window !== undefined && !isDated.has(`${c.scopeIndex}:${c.id}`) && !isOpen.has(`${c.scopeIndex}:${c.id}`)) {
          if (undatedUsed + size > settings.maxCheckUndatedChars) break; // the undated come last, so nothing after this one is taken
          undatedUsed += size;
        }
        used += size;
        chosen.push(c);
      }
      const entries: StatusEntry[] = [];
      const provenance: Provenance[] = [];
      const ids: string[] = [];
      const words: FactWords[] = [];
      const kinds: FactKind[] = [];
      const names = new Map<number, Map<string, string[]>>();
      const settled = new Map<number, Map<string, string>>();
      for (const index of new Set(chosen.map((c) => c.scopeIndex))) {
        const mine = chosen.filter((c) => c.scopeIndex === index);
        const got = await categoriesOf(readable[index] as ResolvedScope, mine.map((c) => c.id));
        if (!got.ok) return got;
        names.set(index, got.value);
        const by = await settledWords(readable[index] as ResolvedScope, mine);
        if (!by.ok) return by;
        settled.set(index, by.value);
      }
      // D9: a standing fact whose key a fact of the asked edition also has is that edition's no longer; said on the standing entry
      const keyOf = (c: Candidate): string | undefined => (typeof c.data?.['key'] === 'string' && c.data['key'].trim() !== '' ? `${c.scopeIndex}:${c.data['key'].trim().toLowerCase()}` : undefined);
      const askedOwn = new Map<string, string>();
      for (const c of chosen) {
        const key = keyOf(c);
        const level = levelKey(c.data);
        if (key !== undefined && level !== undefined && level !== 'standing' && rankOf(c) === 0 && !askedOwn.has(key)) askedOwn.set(key, level.slice('edition:'.length));
      }
      for (const c of chosen) {
        const scope = readable[c.scopeIndex] as ResolvedScope;
        const history = earlierOf(c.id, perScope[c.scopeIndex]?.earlier ?? new Map(), levelKey(c.data));
        const edition = editions[c.scopeIndex];
        const key = keyOf(c);
        const level = edition === undefined ? undefined : levelText(c.data, askedDay(edition), key === undefined ? undefined : askedOwn.get(key));
        entries.push(Object.freeze({ where: whereOf(scope.provenance), text: textOf(c.data, names.get(c.scopeIndex)?.get(c.id) ?? [], settings.maxEntryChars, history, level, settled.get(c.scopeIndex)?.get(closingOf(c.data)?.by ?? '')), ...(c.when === undefined ? {} : { when: c.when }) }));
        provenance.push(scope.provenance);
        ids.push(c.id);
        words.push(wordsFor(c.data));
        kinds.push(factKindOf(c.data));
      }
      return ok(Object.freeze({ entries: Object.freeze(entries), provenance: Object.freeze(provenance), ids: Object.freeze(ids), words: Object.freeze(words), kinds: Object.freeze(kinds), open: Object.freeze([...openTotals].map(([index, total]) => Object.freeze({ where: whereOf((readable[index] as ResolvedScope).provenance), total, shown: chosen.filter((c) => c.scopeIndex === index && isOpenFact(c.data)).length }))), entriesLeftOut: Math.max(0, totalRead + datedRead + openRead - chosen.length), entriesResolved: perScope.reduce((n, s) => n + (s?.resolved ?? 0), 0), resolutionsUnavailable: perScope.some((s) => s?.unavailable === true), entriesOutsideWindow: outsideWindow, monthsCapped }));
    },
  };
}

/** How an entry's scope is named to the model: `personal`, or `circle "Name"` with the name cut and quoted as text. */
export function whereOf(scope: Provenance): string {
  return scope.kind === 'personal' ? 'personal' : `circle ${JSON.stringify(clip(oneLine(scope.circleName), NAME_CLIP))}`;
}
