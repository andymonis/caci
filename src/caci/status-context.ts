import type { JsonObject, StorageAdapter } from '../graph_store/index.js';
import { err, ok, query, type Result } from '../graph_store/index.js';
import { isCurrentFact, wordsOf } from '../app/index.js';
import type { StatusEntry } from '../llm/index.js';
import { factDateText, isMonthCategoryId } from '../llm/index.js';
import type { Provenance, ResolvedScope } from '../scopes/index.js';
import type { CaciError } from './errors.js';

// The context of a status request (R-011): what the person can read, as numbered entries, newest first, within a
// size budget. Every scope is read on its own through the public `query` and never merged; an entry keeps the
// provenance of the scope it came from (kept beside the entries, never sent to the model as anything but a label).
// Nothing is written and nothing is kept.

export interface StatusContextLimits {
  /** Characters (entry text plus where it came from) over all entries. Default 12,000. */
  readonly maxTotalChars?: number;
  /** One entry's text is cut to this many characters. Default 600. */
  readonly maxEntryChars?: number;
  /** The newest this many items of each scope are candidates. Default 200. */
  readonly maxPerScope?: number;
  /** At most this many items of one scope are read at all. Default 2,000. */
  readonly maxReadPerScope?: number;
  /** Graphs read at the same time. Default 4. */
  readonly maxConcurrentReads?: number;
}

export const DEFAULT_STATUS_CONTEXT_LIMITS = Object.freeze({ maxTotalChars: 12_000, maxEntryChars: 600, maxPerScope: 200, maxReadPerScope: 2000, maxConcurrentReads: 4 });

export interface StatusContext {
  /** The numbered entries (position + 1 is the number): for a question, the facts found for it first (R-027 D18), then the newest. */
  readonly entries: readonly StatusEntry[];
  /** Where each entry came from, in the same order. */
  readonly provenance: readonly Provenance[];
  /** The graph id of each entry's item, in the same order (never sent to the model; the controller turns it into a fact reference). */
  readonly ids: readonly string[];
  /** Items read and not used (too old for the budget or beyond the per-scope cap). Facts the asker has resolved are not counted here. */
  readonly entriesLeftOut: number;
  /** Facts left out because the asker has resolved them (R-025 D11), counted apart from `entriesLeftOut`. */
  readonly entriesResolved: number;
  /** True when the resolved facts could not be looked up, so nothing was left out for that reason (R-025 VR-NFR-03). */
  readonly resolutionsUnavailable: boolean;
}

/**
 * Says which of these fact ids (of one scope) the asker has resolved (R-025). May throw when the answer cannot be had: the context is then
 * built without the filter and says so. Called with at most 500 ids.
 */
export type ResolvedLookup = (scope: ResolvedScope, ids: readonly string[]) => Promise<ReadonlySet<string>>;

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
const STAMP_KEYS = ['contributedBy', 'contributedAt', 'title', 'summary', 'when', 'until', 'due'] as const;

const clip = (text: string, max: number): string => [...text].slice(0, max).join('');
const oneLine = (text: string): string => text.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
const isMissingGraph = (e: CaciError): boolean => e.source === 'graph' && e.error.code === 'GRAPH_NOT_FOUND';
/** Plain code-unit order, so nothing depends on the machine's locale. */
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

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
}

/** At most this many earlier versions go with a fact into the context (R-027 D11). */
const MAX_EARLIER = 3;

/**
 * The earlier versions of a fact, newest first: the facts it superseded, and the facts those superseded, as far as they were
 * read. `byReplacer` maps a fact's id to the facts it replaced.
 */
function earlierOf(id: string, byReplacer: ReadonlyMap<string, readonly Earlier[]>): Earlier[] {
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
  return out.sort((a, b) => (b.until ?? -1) - (a.until ?? -1) || byText(a.id, b.id)).slice(0, MAX_EARLIER);
}

/** One line for the earlier versions: `earlier: "about 8am" until 2027-02-08; "…" until …`. */
const earlierText = (list: readonly Earlier[]): string =>
  `earlier: ${list.map((e) => `"${clip(e.text, 120)}"${e.until === undefined ? '' : ` until ${new Date(e.until).toISOString().slice(0, 10)}`}`).join('; ')}`;

function textOf(data: JsonObject | undefined, categories: readonly string[], maxChars: number, earlier: readonly Earlier[] = []): string {
  const parts: string[] = [];
  const title = typeof data?.title === 'string' ? oneLine(data.title) : '';
  const summary = typeof data?.summary === 'string' ? oneLine(data.summary) : '';
  if (title !== '' && summary !== '') parts.push(`${clip(title, 120)}: ${clip(summary, 300)}`);
  else if (title !== '' || summary !== '') parts.push(clip(title || summary, 300));
  // R-028 D10: the date in words, from the data, so the model need not read it from the summary
  const date = factDateText(data);
  if (date !== undefined) parts.push(`when: ${date}`);
  if (earlier.length > 0) parts.push(earlierText(earlier));
  let extras = 0;
  for (const [key, value] of Object.entries(data ?? {})) {
    if ((STAMP_KEYS as readonly string[]).includes(key) || extras >= EXTRA_KEYS) continue;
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

  const read = async (graphId: string, input: Record<string, unknown>): Promise<Result<unknown, CaciError>> => {
    const r = await query(adapter, { version: 1, graphId, ...input });
    return r.ok ? ok(r.value) : err({ source: 'graph', error: r.error });
  };

  /**
   * The newest items of one scope, with the number read (to say how many were left out). Items are listed newest first
   * (R-027 D17: ids sort in creation order), so past `maxReadPerScope` facts it is the oldest that are not read.
   */
  async function candidates(r: ResolvedScope, scopeIndex: number, now: number, resolvedLookup?: ResolvedLookup): Promise<Result<{ items: Candidate[]; read: number; resolved: number; unavailable: boolean; earlier: Map<string, Earlier[]> }, CaciError>> {
    const items: Candidate[] = [];
    const earlier = new Map<string, Earlier[]>();
    let cursor: string | null = null;
    for (let pages = 0; pages < Math.ceil(settings.maxReadPerScope / PAGE) + 1 && items.length < settings.maxReadPerScope; pages++) {
      const listed = await read(r.graphId, { from: { all: true }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: PAGE, order: 'desc', ...(cursor === null ? {} : { cursor }) } });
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
          if (typeof by === 'string' && said !== '') earlier.set(by, [...(earlier.get(by) ?? []), { id: n.id, text: said, until: typeof at === 'number' && Number.isSafeInteger(at) ? at : undefined }]);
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
    return ok({ items: newest, read: open.length, resolved, unavailable, earlier });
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
      const listed = await read(r.graphId, { from: { all: true }, filter: { partition: 'category' }, return: { shape: 'nodes', includeData: true }, page: { limit: PAGE, ...(cursor === null ? {} : { cursor }) } });
      if (!listed.ok) return listed;
      const out = listed.value as NodesOut;
      for (const n of out.nodes) {
        if (isMonthCategoryId(n.id)) continue; // the system's date index (R-028 D11) is not a subject to match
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
      const listed = await read(r.graphId, { from: { partition: 'category', ids: [c.id] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: RETRIEVE_PER_CATEGORY, order: 'desc' } });
      if (!listed.ok) return listed;
      for (const n of (listed.value as NodesOut).nodes) {
        if (n.partition !== 'item') continue;
        if (!isCurrentFact(n.data)) {
          const by = n.data?.['supersededBy'];
          const at = n.data?.['supersededAt'];
          const said = typeof n.data?.['summary'] === 'string' ? oneLine(n.data['summary']) : typeof n.data?.['title'] === 'string' ? oneLine(n.data['title']) : '';
          if (typeof by === 'string' && said !== '' && !(earlier.get(by) ?? []).some((e) => e.id === n.id)) earlier.set(by, [...(earlier.get(by) ?? []), { id: n.id, text: said, until: typeof at === 'number' && Number.isSafeInteger(at) ? at : undefined }]);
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

  /** Category names (or ids) for the given items, from edges read through named seeds. */
  async function categoriesOf(graphId: string, ids: readonly string[]): Promise<Result<Map<string, string[]>, CaciError>> {
    const found = new Map<string, string[]>();
    for (let at = 0; at < ids.length; at += BATCH) {
      let cursor: string | null = null;
      for (let pages = 0; pages < 10; pages++) {
        const r = await read(graphId, { from: { partition: 'item', ids: ids.slice(at, at + BATCH) }, traverse: { depth: 1 }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000, ...(cursor === null ? {} : { cursor }) } });
        if (!r.ok) return r;
        const out = r.value as SubgraphOut;
        const names = new Map(out.nodes.filter((n) => n.partition === 'category').map((n) => [n.id, typeof n.data?.name === 'string' && n.data.name !== '' ? n.data.name : n.id] as const));
        for (const e of out.edges) if (!isMonthCategoryId(e.category)) found.set(e.item, [...(found.get(e.item) ?? []), names.get(e.category) ?? e.category]);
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
    async read(readable: readonly ResolvedScope[], now: number, resolvedLookup?: ResolvedLookup, question?: string): Promise<Result<StatusContext, CaciError>> {
      const perScope: Array<{ items: Candidate[]; read: number; resolved: number; unavailable: boolean; earlier: Map<string, Earlier[]> } | undefined> = [];
      for (let at = 0; at < readable.length; at += settings.maxConcurrentReads) {
        const chunk = readable.slice(at, at + settings.maxConcurrentReads);
        const results = await Promise.all(chunk.map((r, k) => candidates(r, at + k, now, resolvedLookup)));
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
      let found: Array<Candidate & { readonly score: number; readonly hits: number }> = [];
      if (question !== undefined) {
        for (const [index, r] of readable.entries()) {
          const scope = perScope[index];
          if (scope === undefined) continue;
          const got = await related(r, index, question, now, scope.earlier, resolvedLookup);
          if (!got.ok) return got;
          found.push(...got.value);
        }
        found = found.sort((a, b) => b.score - a.score || b.hits - a.hits || (b.when ?? -1) - (a.when ?? -1) || a.scopeIndex - b.scopeIndex || byText(a.id, b.id));
      }
      const first = new Set(found.map((c) => `${c.scopeIndex}:${c.id}`));
      const all: Candidate[] = [...found, ...newest.filter((c) => !first.has(`${c.scopeIndex}:${c.id}`))];

      // Take the facts found for the question, then the newest, until the budget is spent. Category names are read only for the
      // items that were taken.
      const chosen: Candidate[] = [];
      let used = 0;
      for (const c of all) {
        const where = whereOf((readable[c.scopeIndex] as ResolvedScope).provenance);
        const size = textOf(c.data, [], settings.maxEntryChars, earlierOf(c.id, perScope[c.scopeIndex]?.earlier ?? new Map())).length + where.length + 30; // 30 for the category names that may be added
        if (used + size > settings.maxTotalChars) break;
        used += size;
        chosen.push(c);
      }
      const entries: StatusEntry[] = [];
      const provenance: Provenance[] = [];
      const ids: string[] = [];
      const names = new Map<number, Map<string, string[]>>();
      for (const index of new Set(chosen.map((c) => c.scopeIndex))) {
        const got = await categoriesOf((readable[index] as ResolvedScope).graphId, chosen.filter((c) => c.scopeIndex === index).map((c) => c.id));
        if (!got.ok) return got;
        names.set(index, got.value);
      }
      for (const c of chosen) {
        const scope = readable[c.scopeIndex] as ResolvedScope;
        const history = earlierOf(c.id, perScope[c.scopeIndex]?.earlier ?? new Map());
        entries.push(Object.freeze({ where: whereOf(scope.provenance), text: textOf(c.data, names.get(c.scopeIndex)?.get(c.id) ?? [], settings.maxEntryChars, history), ...(c.when === undefined ? {} : { when: c.when }) }));
        provenance.push(scope.provenance);
        ids.push(c.id);
      }
      return ok(Object.freeze({ entries: Object.freeze(entries), provenance: Object.freeze(provenance), ids: Object.freeze(ids), entriesLeftOut: Math.max(0, totalRead - chosen.length), entriesResolved: perScope.reduce((n, s) => n + (s?.resolved ?? 0), 0), resolutionsUnavailable: perScope.some((s) => s?.unavailable === true) }));
    },
  };
}

/** How an entry's scope is named to the model: `personal`, or `circle "Name"` with the name cut and quoted as text. */
export function whereOf(scope: Provenance): string {
  return scope.kind === 'personal' ? 'personal' : `circle ${JSON.stringify(clip(oneLine(scope.circleName), NAME_CLIP))}`;
}
