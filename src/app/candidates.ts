import { err, ok, query, type GraphError, type GraphOptions, type JsonObject, type Query, type Result, type StorageAdapter } from '../graph_store/index.js';
import { audienceKey } from './audience.js';
import { levelKey } from './editions.js';
import { isCurrentFact } from './fact-state.js';
import { factTypeOf, isOpenFact, typeCategoryId, type FactType } from '../llm/index.js';

// Candidate items (R-014 D7): the existing items of ONE scope that a new note may be replacing. Found by the controller, not the
// model, with a deterministic word-overlap search, so the model can only ever be shown (and so only ever name) what is here.
// Reads only, through the public `query`.

/** An existing item as the categoriser is shown it. */
export interface Candidate {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** The fact's key (R-015), when it has one. */
  readonly key?: string;
  /** True when the fact was marked confirmed (R-027 D8): replacing it is a conflict to ask about (D14). Not shown to the model. */
  readonly confirmed?: true;
  /** Who the fact is for (R-030), as `audienceKey` says it; absent for organisers and in a brain without audiences. Not shown to the model. */
  readonly audience?: string;
  /** Its level in a brain that repeats (R-029 D8), as `levelKey` says it; absent for a fact with none. Not shown to the model. */
  readonly level?: string;
  /** True for an open task, question or payment (R-031 D11): replacing it takes it out of the open index. Not shown to the model. */
  readonly open?: true;
}

/** An open task, question or payment a new note may settle (R-031 D13): what the model is shown of it, and what decides whether it may. */
export interface OpenCandidate {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly type: FactType;
  /** Its level in a brain that repeats (R-029), as `levelKey` says it; absent for a fact with none. */
  readonly level?: string;
}

/** The most open facts a note is judged against (R-031 D21), newest first. */
export const MAX_OPEN_SHOWN = 40;

/** A superseded fact that has a key (R-027 D14 b): an earlier value of that key, which a new note must not quietly bring back. */
export interface EarlierFact {
  readonly id: string;
  readonly key: string;
  readonly summary: string;
  readonly audience?: string;
  readonly level?: string;
}

export interface CandidateOptions {
  /** Most candidates returned. Default 12. */
  readonly maxCandidates?: number;
  /** Characters over all candidates' titles and summaries. Default 3,000. */
  readonly maxChars?: number;
  /** At most this many items of the scope are read. Default 2,000. */
  readonly maxRead?: number;
}

export const DEFAULT_CANDIDATE_OPTIONS = Object.freeze({ maxCandidates: 12, maxChars: 3000, maxRead: 2000 });

const TITLE_CLIP = 100;
const SUMMARY_CLIP = 300;
const KEY_CLIP = 80;
const PAGE = 500;
/** Facts read from each category the note's words match (R-027 D19). */
const CATEGORY_ITEMS = 200;

// Words too common to say two notes are about the same thing.
const STOP_TEXT = ` ${
  'a an the and or but if of on in at to from by for with about as is are was were be been am do does did have has had i me my we our you your he she it its his her they them their this that these those there here ' +
  'not no so than then too very can could will would should may might just also now again still more most some any all each into out up down over under after before'
} `;
const isStopWord = (word: string): boolean => STOP_TEXT.includes(` ${word} `);

const NUMBER_WORDS: Readonly<Record<string, string>> = Object.freeze({ one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12' });

/** The distinct meaningful words of some text: lower case, numbers as digits, a trailing plural s removed, common words and single letters left out. */
export function wordsOf(text: string): Set<string> {
  const normal = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ');
  const out = new Set<string>();
  for (const raw of normal.split(' ')) {
    if (raw === '') continue;
    let word = NUMBER_WORDS[raw] ?? raw;
    if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) word = word.slice(0, -1);
    if (isStopWord(word) || (word.length === 1 && !/\d/.test(word))) continue;
    out.add(word);
  }
  return out;
}

const clip = (text: string, max: number): string => {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length <= max ? chars.join('') : chars.slice(0, max).join('');
};

/** The time an item was made: a circle item's `contributedAt`, else the time inside a minted id (`note-<9 base-36 digits>-...`), else 0 (oldest). */
export function madeAt(id: string, data: JsonObject | undefined): number {
  const stamp = data?.contributedAt;
  if (typeof stamp === 'number' && Number.isSafeInteger(stamp) && stamp > 0) return stamp;
  const m = /^[a-z]+-([0-9a-z]{9})-/.exec(id);
  if (m !== null) {
    const ms = Number.parseInt(m[1] as string, 36);
    if (Number.isSafeInteger(ms) && ms >= Date.UTC(2020, 0, 1)) return ms;
  }
  return 0;
}

interface Scored extends Omit<Candidate, 'confirmed' | 'audience' | 'level' | 'open'> {
  readonly audience: string | undefined;
  readonly level: string | undefined;
  readonly open: boolean;
  readonly confirmed: boolean;
  readonly shared: number;
  /** 1 when every word of the item's stored key is in the note (R-015 D5), else 0. */
  readonly keyHit: number;
  readonly at: number;
}

/** The text of an item that is matched: its title and summary, and any other text it holds (but not who made it, who it is for, or its type, R-031: a word such as "payment" there says nothing about its subject). */
function matchText(data: JsonObject | undefined): string {
  if (data === undefined) return '';
  return Object.entries(data)
    .filter(([key, value]) => key !== 'contributedBy' && key !== 'audience' && key !== 'entry' && key !== 'type' && typeof value === 'string')
    .map(([, value]) => value as string)
    .join(' ');
}

export interface ItemRow {
  readonly id: string;
  readonly data?: JsonObject;
}

/**
 * Ranks items by the number of meaningful words they share with the note (most first), then newest first, then by id in code
 * unit order. An item sharing no word is never returned. At most `maxCandidates`, within `maxChars` (the first that does not fit
 * stops the list, so what is returned is always the best ranked).
 */
export function rankCandidates(note: string, items: Iterable<ItemRow>, options: CandidateOptions = {}): Candidate[] {
  const maxCandidates = options.maxCandidates ?? DEFAULT_CANDIDATE_OPTIONS.maxCandidates;
  const maxChars = options.maxChars ?? DEFAULT_CANDIDATE_OPTIONS.maxChars;
  const wanted = wordsOf(note);
  if (maxCandidates < 1) return [];
  const scored: Scored[] = [];
  for (const item of items) {
    if (!isCurrentFact(item.data)) continue; // a superseded fact is history, never replaced again (R-027 D10)
    let shared = 0;
    for (const word of wordsOf(matchText(item.data))) if (wanted.has(word)) shared++;
    if (shared === 0) continue;
    const key = typeof item.data?.key === 'string' ? clip(item.data.key, KEY_CLIP) : '';
    const keyWords = wordsOf(key);
    const keyHit = keyWords.size > 0 && [...keyWords].every((w) => wanted.has(w)) ? 1 : 0;
    scored.push({
      id: item.id,
      ...(key === '' ? {} : { key }),
      keyHit,
      title: clip(typeof item.data?.title === 'string' ? item.data.title : '', TITLE_CLIP),
      summary: clip(typeof item.data?.summary === 'string' ? item.data.summary : '', SUMMARY_CLIP),
      shared,
      at: madeAt(item.id, item.data),
      confirmed: item.data?.['confirmed'] === true,
      audience: audienceKey(item.data),
      level: levelKey(item.data),
      open: isOpenFact(item.data),
    });
  }
  scored.sort((a, b) => b.keyHit - a.keyHit || b.shared - a.shared || b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: Candidate[] = [];
  let used = 0;
  for (const s of scored.slice(0, maxCandidates)) {
    const size = [...s.title].length + [...s.summary].length + [...(s.key ?? '')].length;
    if (used + size > maxChars) break;
    used += size;
    out.push({ id: s.id, title: s.title, summary: s.summary, ...(s.key === undefined ? {} : { key: s.key }), ...(s.confirmed ? { confirmed: true as const } : {}), ...(s.audience === undefined ? {} : { audience: s.audience }), ...(s.level === undefined ? {} : { level: s.level }), ...(s.open ? { open: true as const } : {}) });
  }
  return out;
}

/**
 * Reads the newest items of one graph (up to `maxRead`, newest first through `query`, R-027 D17) and ranks them against the
 * note. Item ids sort in creation order, so past `maxRead` facts the oldest are the ones not read. Writes nothing.
 */
export async function readCandidates(adapter: StorageAdapter, graphId: string, note: string, options: CandidateOptions = {}, graphOptions?: GraphOptions): Promise<Result<Candidate[], GraphError>> {
  const r = await readCandidatesAndHistory(adapter, graphId, note, options, graphOptions);
  return r.ok ? ok(r.value.candidates) : r;
}

/**
 * As `readCandidates`, and also the superseded facts with a key among the items read (R-027 D14 b), so a note that brings
 * back an earlier value can be told apart from a real change. Writes nothing.
 */
export async function readCandidatesAndHistory(adapter: StorageAdapter, graphId: string, note: string, options: CandidateOptions = {}, graphOptions?: GraphOptions, categories: readonly string[] = []): Promise<Result<{ candidates: Candidate[]; history: EarlierFact[]; counts: ReadonlyMap<string, number> }, GraphError>> {
  const maxRead = options.maxRead ?? DEFAULT_CANDIDATE_OPTIONS.maxRead;
  const rows: ItemRow[] = [];
  let cursor: string | null = null;
  do {
    const q: Query = { version: 1, graphId, from: { all: true }, traverse: { depth: 0 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: Math.min(PAGE, maxRead - rows.length), cursor, order: 'desc' } };
    const r = await query(adapter, q, graphOptions);
    if (!r.ok) return r;
    if (!('nodes' in r.value)) return err({ code: 'STORAGE_ERROR', message: 'an items listing did not return nodes' });
    for (const node of r.value.nodes) {
      if (rows.length >= maxRead) continue;
      rows.push(node.data === undefined ? { id: node.id } : { id: node.id, data: node.data });
    }
    cursor = rows.length >= maxRead ? null : r.value.nextCursor;
  } while (cursor !== null);
  // R-027 D19: also the facts filed under the categories the note's words match, however old, so an old fact about the same
  // subject is still offered for replacement; and how many facts each holds (up to the read), for the category list
  const counts = new Map<string, number>();
  const have = new Set(rows.map((row) => row.id));
  for (const category of categories) {
    const r = await query(adapter, { version: 1, graphId, from: { partition: 'category', ids: [category] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: CATEGORY_ITEMS, cursor: null, order: 'desc' } }, graphOptions);
    if (!r.ok) return r;
    if (!('nodes' in r.value)) return err({ code: 'STORAGE_ERROR', message: 'an items listing did not return nodes' });
    counts.set(category, r.value.nodes.filter((n) => isCurrentFact(n.data)).length);
    for (const node of r.value.nodes) {
      if (have.has(node.id)) continue;
      have.add(node.id);
      rows.push(node.data === undefined ? { id: node.id } : { id: node.id, data: node.data });
    }
  }
  const history: EarlierFact[] = [];
  for (const row of rows) {
    if (isCurrentFact(row.data) || typeof row.data?.key !== 'string' || typeof row.data?.summary !== 'string') continue;
    const audience = audienceKey(row.data);
    const level = levelKey(row.data);
    history.push({ id: row.id, key: clip(row.data.key, KEY_CLIP), summary: clip(row.data.summary, SUMMARY_CLIP), ...(audience === undefined ? {} : { audience }), ...(level === undefined ? {} : { level }) });
  }
  return ok({ candidates: rankCandidates(note, rows, options), history, counts });
}

/** An open fact as it is shown; built again later, it tells whether the fact has changed since. */
export function openCandidate(id: string, data: JsonObject | undefined): OpenCandidate {
  const level = levelKey(data);
  const text = (name: string, max: number): string => (typeof data?.[name] === 'string' ? clip(data[name], max) : '');
  return { id, title: text('title', TITLE_CLIP), summary: text('summary', SUMMARY_CLIP), type: factTypeOf(data), ...(level === undefined ? {} : { level }) };
}

/** The newest facts still open in one graph (R-031 D21), through their index, so an old one is found however many facts were filed since. Writes nothing. */
export async function readOpenFacts(adapter: StorageAdapter, graphId: string, graphOptions?: GraphOptions): Promise<Result<OpenCandidate[], GraphError>> {
  const found: OpenCandidate[] = [];
  let cursor: string | null = null;
  do {
    const r = await query(adapter, { version: 1, graphId, from: { partition: 'category', ids: [typeCategoryId('open')] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: PAGE, cursor, order: 'desc' } } as Query, graphOptions);
    if (!r.ok) return r;
    if (!('nodes' in r.value)) return err({ code: 'STORAGE_ERROR', message: 'an open facts listing did not return nodes' });
    for (const node of r.value.nodes) {
      // the data decides, not the index
      if (node.partition !== 'item' || !isCurrentFact(node.data) || !isOpenFact(node.data) || found.length >= MAX_OPEN_SHOWN) continue;
      found.push(openCandidate(node.id, node.data));
    }
    cursor = found.length >= MAX_OPEN_SHOWN ? null : r.value.nextCursor;
  } while (cursor !== null);
  return ok(found);
}
