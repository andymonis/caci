// What a note settles (R-031 D12, D13, D15, D23, TY-03 to TY-06): which open facts approving it would close, worked out by this code from the
// numbers the model named and the facts it replaces. The model never writes a closing. Pure.
import type { JsonObject, Mutation, Op } from '../graph_store/index.js';
import { isOpenFact } from '../llm/index.js';
import type { Candidate, OpenCandidate } from './candidates.js';
import { levelKey, sameLevel } from './editions.js';
import { closeOps } from './type-links.js';

/** An open fact a note settles, as a person sees it before approving. */
export interface Closing {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** The note's facts that may be named as having settled it, best first; the first that is written is. */
  readonly by: readonly string[];
  /** Every fact that settles it is held back by a conflict, so it closes only if the note's value is chosen there. */
  readonly onlyWithNew?: true;
}

type NewFact = { readonly id: string; readonly data?: unknown };
type Shown = Pick<OpenCandidate, 'id' | 'title' | 'summary' | 'level'>;

const keyOf = (data: unknown): string | undefined => (typeof data === 'object' && data !== null && typeof (data as { key?: unknown }).key === 'string' ? (data as { key: string }).key : undefined);
const open = (f: NewFact): boolean => isOpenFact(f.data as JsonObject | undefined);

/** The new fact that takes a replaced one's place: the one with its key, else for an open fact an open one (TY-06), else the first. */
export const replacerOf = <F extends NewFact>(c: Candidate, facts: readonly F[]): F | undefined =>
  (c.key === undefined ? undefined : facts.find((f) => keyOf(f.data) === c.key)) ?? (c.open === true ? facts.find(open) : undefined) ?? facts[0];

/** Whether a replacement would leave an open fact with nothing open in its place, which counts as closing it (D15). */
export const replacingCloses = (c: Candidate, facts: readonly NewFact[]): boolean => {
  const by = replacerOf(c, facts);
  return c.open === true && by !== undefined && !open(by);
};

/** Whether a new fact may close an open one (D23): one of its own edition or a standing one; any where neither has a level. */
const mayCloseIt = (openLevel: string | undefined, by: string | undefined): boolean => by === undefined || by === 'standing' || sameLevel(openLevel, by);

/** The closings of a proposal, and the facts named that are about another edition, which stay open. */
export function closingsOf(settles: readonly Shown[], facts: readonly NewFact[]): { readonly closes: Closing[]; readonly otherEdition: Shown[] } {
  const closes: Closing[] = [];
  const otherEdition: Shown[] = [];
  for (const c of settles) {
    if (closes.some((x) => x.id === c.id)) continue;
    const by = facts.filter((f) => mayCloseIt(c.level, levelKey(f.data)));
    if (by.length === 0) otherEdition.push(c);
    else closes.push(Object.freeze({ id: c.id, title: c.title, summary: c.summary, by: Object.freeze([...by.filter((f) => !open(f)), ...by.filter(open)].map((f) => f.id)) }));
  }
  return { closes, otherEdition };
}

const writtenFacts = (mutation: Mutation): Set<string> => new Set(mutation.ops.filter((op) => op.op === 'upsertNode' && op.partition === 'item' && (op.data as Record<string, unknown> | undefined)?.['state'] !== 'superseded').map((op) => (op as { id: string }).id));

/** The closings with those marked that this version of the proposal, which leaves some new facts out, does not make. */
export function markHeldBack(closes: readonly Closing[], mutation: Mutation): Closing[] {
  const there = writtenFacts(mutation);
  return closes.map((c) => (c.by.some((id) => there.has(id)) ? c : Object.freeze({ ...c, onlyWithNew: true as const })));
}

/** The closings a mutation really makes, and their operations, to go in the same write as its facts (TY-03). One with no fact to settle it is left out. */
export function closingWrites(closes: readonly Closing[], mutation: Mutation, at: number): { readonly closed: Closing[]; readonly ops: Op[] } {
  const there = writtenFacts(mutation);
  const closed: Closing[] = [];
  const ops: Op[] = [];
  for (const c of closes) {
    const by = c.by.find((id) => there.has(id));
    if (by === undefined) continue;
    closed.push(c);
    ops.push(...closeOps(c.id, at, by));
  }
  return { closed, ops };
}

const oneLine = (text: string): string => text.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
const named = (list: readonly Shown[]): string[] => list.map((c) => `  - ${oneLine(c.summary) || oneLine(c.title) || c.id}`);

/** The closings in plain words for the preview text; empty when there is nothing to say. */
export function describeClosings(closes: readonly Closing[], maySettle: readonly Shown[], otherEdition: readonly Shown[]): string {
  const lines: string[] = [];
  if (closes.length > 0) lines.push('This closes, for everyone:', ...closes.map((c) => `${named([c])[0] as string}${c.onlyWithNew === true ? ' (only if you choose the new value below)' : ''}`));
  if (maySettle.length > 0) lines.push('This may settle these; an owner or manager can mark them done:', ...named(maySettle));
  if (otherEdition.length > 0) lines.push('Left open, because they are about another edition:', ...named(otherEdition));
  return lines.length === 0 ? '' : `\n${lines.join('\n')}`;
}
