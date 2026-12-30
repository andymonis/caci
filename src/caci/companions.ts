import { isCurrentFact, levelKey, madeAt } from '../app/index.js';
import { err, ok, query, type JsonObject, type NodesOutput, type Result, type StorageAdapter, type SubgraphOutput } from '../graph_store/index.js';
import { factRange, factTypeOf, isIndexCategoryId } from '../llm/index.js';
import type { ResolvedScope } from '../scopes/index.js';
import type { CaciError } from './errors.js';

// An event brings its time and place (R-031 D33). A day, its time and its place are facts of their own, so "the quiz is on Sunday 21 March"
// is half an answer. They are found by the subject of the key ("quiz / date", "quiz / start time", "quiz / venue"), not by the note they came
// from, as a corrected day comes from a later one. Everything is read through the person's own view of the brain, and bounded.

export interface KeyedFact {
  readonly id: string;
  readonly data: JsonObject | undefined;
}

/** What a key's last part says a fact is: the day of something, its time or its place. Only a short part counts: "told about new time" is no time. */
type Part = 'day' | 'time' | 'place';
const ENDINGS = Object.freeze({
  day: 'day', date: 'day', days: 'day', dates: 'day',
  time: 'time', times: 'time',
  place: 'place', venue: 'place', location: 'place', address: 'place', room: 'place', ward: 'place', hall: 'place',
} as const satisfies Record<string, Part>);

/** A key as its subject and what it says of it, or `undefined`: "hydra ride / start time" is the time of "hydra ride"; "thursday yoga / day and time" is its day. */
export function partOf(data: JsonObject | undefined): { readonly subject: string; readonly part: Part } | undefined {
  const key = data?.['key'];
  if (typeof key !== 'string') return undefined;
  const parts = key.toLowerCase().split('/').map((p) => p.replace(/\s+/g, ' ').trim());
  const last = parts.pop() ?? '';
  const subject = parts.join(' / ');
  if (subject === '') return undefined;
  if (last === 'day and time' || last === 'date and time') return { subject, part: 'day' };
  const words = last.split(' ');
  const ending = words.at(-1) as string;
  const part = words.length <= 2 && Object.hasOwn(ENDINGS, ending) ? ENDINGS[ending as keyof typeof ENDINGS] : undefined;
  return part === undefined ? undefined : { subject, part };
}

/** Whether a fact is the day of an event, which its time and place go with. A dated fact filed before there were types counts too. */
export function statesADay(data: JsonObject | undefined): boolean {
  const type = factTypeOf(data);
  return partOf(data)?.part === 'day' && (type === 'event' || (type === 'note' && factRange(data) !== undefined));
}

const MONTHS = Object.freeze(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']);
/** The days a text names, as `MM-DD`: "10 March", "March 10th". */
function daysNamed(data: JsonObject | undefined): string[] {
  const text = `${String(data?.['title'] ?? '')} ${String(data?.['summary'] ?? '')}`.toLowerCase();
  const month = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
  const of = (day: string, name: string): string => `${String(MONTHS.indexOf(name) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
  return [...[...text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${month}\\b`, 'g'))].map((m) => of(m[1] as string, m[2] as string)), ...[...text.matchAll(new RegExp(`\\b${month} (\\d{1,2})(?:st|nd|rd|th)?\\b`, 'g'))].map((m) => of(m[2] as string, m[1] as string))];
}
const holds = (data: JsonObject | undefined, day: string): boolean => {
  const range = factRange(data);
  return range !== undefined && [range.start.slice(0, 4), range.end.slice(0, 4)].some((year) => `${year}-${day}` >= range.start && `${year}-${day}` <= range.end);
};

/** At most this many facts of each part go with an event. */
const PER_PART = 2;

/**
 * The time and place of one event among some facts of its brain, the time first. Of the same subject; of the same edition, else standing
 * (an edition's own time holds instead of the usual one); in force on the day; and, when a subject has several days, not a time that names another of them.
 */
export function companionsOf(event: KeyedFact, facts: readonly KeyedFact[], today: string): KeyedFact[] {
  if (!statesADay(event.data)) return [];
  const { subject } = partOf(event.data) as { subject: string };
  const level = levelKey(event.data);
  const day = factRange(event.data)?.start ?? today;
  const same = facts.filter((f) => f.id !== event.id && isCurrentFact(f.data) && partOf(f.data)?.subject === subject);
  const others = same.filter((f) => statesADay(f.data));
  const fits = same.filter((f) => {
    if (partOf(f.data)?.part === 'day' || factTypeOf(f.data) !== 'note') return false;
    const own = levelKey(f.data);
    if (own !== level && !(own === 'standing' && level !== undefined) && own !== undefined) return false;
    // a dated one is about its own day only, and a standing one that starts later does not hold yet
    const range = factRange(f.data);
    if (range !== undefined && (range.start > day || range.end < day)) return false;
    if (typeof f.data?.['from'] === 'string' && f.data['from'] > day) return false;
    const named = daysNamed(f.data);
    return named.length === 0 || named.some((d) => holds(event.data, d)) || !named.some((d) => others.some((o) => holds(o.data, d)));
  });
  const newest = (a: KeyedFact, b: KeyedFact): number => madeAt(b.id, b.data) - madeAt(a.id, a.data) || (a.id < b.id ? 1 : -1);
  return (['time', 'place'] as const).flatMap((part) => {
    const of = fits.filter((f) => partOf(f.data)?.part === part).sort(newest);
    const own = of.filter((f) => levelKey(f.data) === level);
    return (own.length > 0 ? own : of).slice(0, PER_PART);
  });
}

/** At most this many events are looked into in one read, and this many facts of each of so many subjects, newest first. */
const MAX_EVENTS = 100;
const MAX_CATEGORIES = 60;
const PAGE = 500;
const MAX_PAGES = 4;

/** The time and place of each of these events of one brain, by the event's id, from the subjects they are filed under. */
export async function readCompanions(adapter: StorageAdapter, where: Pick<ResolvedScope, 'graphId' | 'reader'>, events: readonly KeyedFact[], today: string): Promise<Result<ReadonlyMap<string, readonly KeyedFact[]>, CaciError>> {
  const out = new Map<string, readonly KeyedFact[]>();
  const wanted = events.filter((e) => statesADay(e.data)).slice(0, MAX_EVENTS);
  if (wanted.length === 0) return ok(out);
  const read = async (input: Record<string, unknown>): Promise<Result<unknown, CaciError>> => {
    const r = await query(where.reader(adapter), { version: 1, graphId: where.graphId, ...input });
    return r.ok ? ok(r.value) : err({ source: 'graph', error: r.error });
  };
  const categories = new Set<string>();
  let cursor: string | null = null;
  do {
    const r = await read({ from: { partition: 'item', ids: wanted.map((e) => e.id) }, traverse: { depth: 1 }, return: { shape: 'subgraph', includeData: false }, page: { limit: 1000, cursor } });
    if (!r.ok) return r;
    const page = r.value as SubgraphOutput;
    for (const e of page.edges) if (!isIndexCategoryId(e.category) && categories.size < MAX_CATEGORIES) categories.add(e.category);
    cursor = page.nextCursor;
  } while (cursor !== null && categories.size < MAX_CATEGORIES);
  const facts = new Map<string, KeyedFact>();
  for (const category of categories) {
    cursor = null;
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const r = await read({ from: { partition: 'category', ids: [category] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: PAGE, cursor, order: 'desc' } });
      if (!r.ok) return r;
      const page = r.value as NodesOutput;
      for (const n of page.nodes) if (n.partition === 'item' && partOf(n.data) !== undefined) facts.set(n.id, { id: n.id, data: n.data });
      cursor = page.nextCursor;
      if (cursor === null) break;
    }
  }
  const all = [...facts.values()];
  for (const event of wanted) {
    const found = companionsOf(event, all, today);
    if (found.length > 0) out.set(event.id, found);
  }
  return ok(out);
}
