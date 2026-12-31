import type { Mutation, Op } from '../graph_store/index.js';
import { audienceKey } from './audience.js';
import { levelKey, sameLevel } from './editions.js';
import { wordsOf, type Candidate, type EarlierFact } from './candidates.js';

// Conflicts (R-027 D5, D14): a new note that would overwrite a confirmed fact, or bring back a value the brain has already
// superseded, is not written as the model proposed without the person choosing so. Found in code, with no model call. Pure.

/** `confirmed`: the note replaces a fact marked confirmed. `restates`: the note repeats a superseded value of a fact's key. */
export type ConflictKind = 'confirmed' | 'restates';

/** A fact the note proposes, as the conflict shows it. */
export interface ProposedFact {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly key?: string;
  /** Who the fact is for (R-030), as `audienceKey` says it; absent for organisers and in a brain without audiences. */
  readonly audience?: string;
  /** Its level in a brain that repeats (R-029 D8), as `levelKey` says it. */
  readonly level?: string;
}

export interface Conflict {
  readonly kind: ConflictKind;
  /** The fact the brain holds now, which the default keeps. */
  readonly current: Candidate;
  /** The note's fact that conflicts with it, which the default leaves out. */
  readonly proposed: ProposedFact;
}

const sameKey = (a: string | undefined, b: string | undefined): boolean => a !== undefined && b !== undefined && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The words of a fact's value: its summary's meaningful words, without the words of its key (the subject, not the value). */
function valueWords(summary: string, key: string | undefined): Set<string> {
  const keyWords = wordsOf(key ?? '');
  return new Set([...wordsOf(summary)].filter((w) => !keyWords.has(w)));
}

/**
 * Whether two summaries of one key state the same value. Numbers, times and dates decide when either has any ("8am" against
 * "about 8am" is the same; "8am" against "9am" is not); otherwise the remaining words must be the same.
 */
export function sameValue(a: string, b: string, key: string | undefined): boolean {
  const wa = valueWords(a, key);
  const wb = valueWords(b, key);
  const digits = (s: Set<string>) => new Set([...s].filter((w) => /\d/.test(w)));
  const da = digits(wa);
  const db = digits(wb);
  if (da.size > 0 || db.size > 0) return da.size === db.size && [...da].every((w) => db.has(w));
  return wa.size > 0 && wa.size === wb.size && [...wa].every((w) => wb.has(w));
}

/** The facts (item upserts) a mutation adds, leaving out the controller's marks on replaced facts. */
export function proposedFacts(mutation: Mutation): ProposedFact[] {
  const out: ProposedFact[] = [];
  for (const op of mutation.ops) {
    if (op.op !== 'upsertNode' || op.partition !== 'item') continue;
    const d = (op.data ?? {}) as Record<string, unknown>;
    if (d['state'] === 'superseded') continue;
    const audience = audienceKey(d);
    const level = levelKey(d);
    out.push({ id: op.id, title: typeof d['title'] === 'string' ? d['title'] : '', summary: typeof d['summary'] === 'string' ? d['summary'] : '', ...(typeof d['key'] === 'string' ? { key: d['key'] } : {}), ...(audience === undefined ? {} : { audience }), ...(level === undefined ? {} : { level }) });
  }
  return out;
}

/**
 * The conflicts of a proposal (D14): (a) each replaced fact that is confirmed, against the note's fact with its key (else the
 * note's first fact); (b) each note fact whose key a shown current fact has and whose value equals a superseded value of that
 * key but not the current one. None when the note asserts its facts with a leading `!` (D6). Each current fact at most once.
 */
export function findConflicts(input: { readonly facts: readonly ProposedFact[]; readonly replaced: readonly Candidate[]; readonly candidates: readonly Candidate[]; readonly history: readonly EarlierFact[]; readonly asserted?: boolean }): Conflict[] {
  if (input.asserted === true || input.facts.length === 0) return [];
  const out: Conflict[] = [];
  const taken = new Set<string>();
  for (const current of input.replaced) {
    if (current.confirmed !== true || taken.has(current.id)) continue;
    // only facts for the same people (R-030 D11), at the same level (R-029 D8), can be about the same thing; without audiences
    // and in a brain that does not repeat that is every fact
    const same = input.facts.filter((f) => f.audience === current.audience && sameLevel(current.level, f.level));
    const proposed = same.find((f) => sameKey(f.key, current.key)) ?? same[0];
    if (proposed === undefined) continue;
    out.push({ kind: 'confirmed', current, proposed });
    taken.add(current.id);
  }
  for (const proposed of input.facts) {
    const current = input.candidates.find((c) => c.audience === proposed.audience && sameLevel(c.level, proposed.level) && sameKey(c.key, proposed.key));
    if (current === undefined || taken.has(current.id)) continue;
    if (sameValue(current.summary, proposed.summary, proposed.key)) continue;
    if (!input.history.some((h) => h.audience === proposed.audience && sameLevel(h.level, proposed.level) && sameKey(h.key, proposed.key) && sameValue(h.summary, proposed.summary, proposed.key))) continue;
    out.push({ kind: 'restates', current, proposed });
    taken.add(current.id);
  }
  return out;
}

const isMark = (op: Op): boolean => op.op === 'upsertNode' && op.partition === 'item' && (op.data as Record<string, unknown> | undefined)?.['state'] === 'superseded';

/**
 * The proposal with every conflict resolved in favour of the current fact (D15, the default): each conflicting new fact and its
 * links are left out, the current fact is not marked superseded, a mark that named a left-out fact is dropped (so that fact's
 * old value stays current), and a category no remaining link uses is not created.
 */
export function keepCurrent(mutation: Mutation, conflicts: readonly Conflict[]): Mutation {
  if (conflicts.length === 0) return mutation;
  const dropped = new Set(conflicts.map((c) => c.proposed.id));
  const kept = new Set(conflicts.map((c) => c.current.id));
  const ops = mutation.ops.filter((op) => {
    if (op.op === 'upsertNode' && op.partition === 'item') {
      if (isMark(op)) return !kept.has(op.id) && !dropped.has(String((op.data as Record<string, unknown>)['supersededBy']));
      return !dropped.has(op.id);
    }
    if (op.op === 'link') return !dropped.has(op.item);
    return true;
  });
  // a fact that stays current stays in the open index (R-031 D21)
  const marked = new Set(ops.filter(isMark).map((op) => (op as { id: string }).id));
  const linked = new Set(ops.filter((op) => op.op === 'link').map((op) => (op as { category: string }).category));
  return { ...mutation, ops: ops.filter((op) => !(op.op === 'upsertNode' && op.partition === 'category' && !linked.has(op.id)) && !(op.op === 'unlink' && !marked.has(op.item))) };
}

const oneLine = (text: string): string => text.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().replace(/[.]+$/u, '');

/** The conflicts in plain words, numbered, for the preview text: what the brain holds, and what the note says. */
export function describeConflicts(conflicts: readonly Conflict[]): string {
  return [
    'Conflicts: approving keeps what the brain already holds, unless you choose the new value.',
    ...conflicts.map((c, i) => `  ${i + 1}. The brain holds: ${oneLine(c.current.summary) || c.current.id}${c.kind === 'confirmed' ? ' (confirmed)' : ''}. This note says: ${oneLine(c.proposed.summary) || c.proposed.id}${c.kind === 'restates' ? ' (an earlier value)' : ''}.`),
  ].join('\n');
}
