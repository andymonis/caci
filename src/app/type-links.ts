// Type links (R-031 D21): trusted code links each new fact to the hidden index category of its type, and each open one to the open index, in
// the same atomic write as the fact. The model never names them (the guard refuses it). Pure.
import type { JsonValue, Mutation, Op } from '../graph_store/index.js';
import { canBeClosed, factTypeOf, isClosedFact, isTypeCategoryId, typeCategoriesOf, typeCategoryId, withoutClosing, withTidyType, type FactType } from '../llm/index.js';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** One new fact's type, as a person sees and may change it before approving (R-031 D16). */
export interface FactTypeChoice {
  /** The fact's id in the proposal. */
  readonly item: string;
  readonly type: FactType;
  /** For a payment: the money is still to be paid. */
  readonly open?: true;
}

const isNewFact = (op: Op): op is Extract<Op, { op: 'upsertNode' }> => op.op === 'upsertNode' && op.partition === 'item' && !(isObject(op.data) && op.data['state'] === 'superseded');

/** The type of each new fact, in the order of the facts. */
export const typesOf = (mutation: Mutation): FactTypeChoice[] =>
  mutation.ops.filter(isNewFact).map((op) => {
    const type = factTypeOf(op.data);
    return Object.freeze({ item: op.id, type, ...(type === 'payment' && isObject(op.data) && op.data['open'] === true ? { open: true as const } : {}) });
  });

/** The mutation with each chosen type written into its fact, as it is stored: a note has none, and only a payment can be `open`. */
export function withTypes(mutation: Mutation, choices: readonly FactTypeChoice[]): Mutation {
  const byItem = new Map(choices.map((c) => [c.item, c]));
  const ops = mutation.ops.map((op) => {
    const choice = isNewFact(op) ? byItem.get(op.id) : undefined;
    if (choice === undefined || !isNewFact(op)) return op;
    return { ...op, data: withTidyType({ ...(isObject(op.data) ? op.data : {}), type: choice.type, open: choice.open === true }) } as Op;
  });
  return { ...mutation, ops };
}

/**
 * The operations that give a filed fact another type (R-031 D16), in one write: the type merged into its data, so nothing else in it is
 * touched and a change made at the same moment is not undone, its links to the indexes it leaves removed, and those it joins made. A closed
 * fact stays closed, unless its new type has no such state.
 */
export function retypeOps(id: string, data: Readonly<Record<string, unknown>>, to: { readonly type: FactType; readonly open?: true }): Op[] {
  // a merge cannot take a field away, so what no longer holds is written as such; it reads the same as a fact without it
  const change: Record<string, JsonValue> = { type: to.type, ...(to.open === true ? { open: true } : 'open' in data ? { open: false } : {}) };
  const next = { ...data, ...change };
  const unclosed = isClosedFact(data) && !canBeClosed(next);
  const [before, after] = [typeCategoriesOf(data), typeCategoriesOf(unclosed ? withoutClosing(next) : next)];
  const has = (list: typeof before, category: string): boolean => list.some(([c]) => c === category);
  return [
    { op: 'upsertNode', partition: 'item', id, ...(unclosed ? { mode: 'replace', data: withoutClosing(next) } : { mode: 'merge', data: change }) } as Op,
    ...before.filter(([c]) => !has(after, c)).map(([category]) => ({ op: 'unlink', item: id, category }) as Op),
    ...after.map(([category, name]) => ({ op: 'upsertNode', partition: 'category', id: category, mode: 'merge', data: { name } }) as Op),
    ...after.map(([category]) => ({ op: 'link', item: id, category, ensureNodes: false }) as Op),
  ];
}

/**
 * The operations that close a filed fact (R-031 D12): its state and the time, `settledBy` when a note's fact settled it, and out of the open
 * index. Written by this code only; the guard refuses the three fields from the model.
 */
export const closeOps = (id: string, at: number, settledBy?: string): Op[] => [
  { op: 'upsertNode', partition: 'item', id, mode: 'merge', data: { state: 'closed', closedAt: at, ...(settledBy === undefined ? {} : { settledBy }) } } as Op,
  { op: 'unlink', item: id, category: typeCategoryId('open') } as Op,
];

/** The operations that open a closed fact again (R-031 D25): its data as it was, and back in the indexes of an open one. The fact that settled it is left alone. */
export function reopenOps(id: string, data: Readonly<Record<string, unknown>>): Op[] {
  const was = withoutClosing(data);
  const after = typeCategoriesOf(was);
  return [
    { op: 'upsertNode', partition: 'item', id, mode: 'replace', data: was } as Op,
    ...after.map(([category, name]) => ({ op: 'upsertNode', partition: 'category', id: category, mode: 'merge', data: { name } }) as Op),
    ...after.map(([category]) => ({ op: 'link', item: id, category, ensureNodes: false }) as Op),
  ];
}

/** Whether an operation is a type index category's upsert, or a link to or from one (hidden from what a person is shown, like the months). */
export function isTypeOp(op: unknown): boolean {
  if (!isObject(op)) return false;
  if (op['op'] === 'upsertNode') return op['partition'] === 'category' && typeof op['id'] === 'string' && isTypeCategoryId(op['id']);
  if (op['op'] === 'link' || op['op'] === 'unlink') return typeof op['category'] === 'string' && isTypeCategoryId(op['category']);
  return false;
}

/**
 * The mutation with the index links of each new fact (an item upsert that is not a superseded mark), an upsert of each index category it
 * needs (merge, so an existing one keeps its data), and an unlink from the open index for each open fact this note replaces (`leaving`, by
 * id): a replaced fact is history, so it is not open, though it keeps its type. The new operations follow the others, categories before links.
 */
export function withTypeLinks(mutation: Mutation, leaving: readonly string[] = []): Mutation {
  const categories = new Map<string, string>();
  const links: Op[] = [];
  for (const op of mutation.ops) {
    if (op.op !== 'upsertNode' || op.partition !== 'item') continue;
    const data = isObject(op.data) ? (op.data as Record<string, JsonValue>) : undefined;
    if (data?.['state'] === 'superseded') continue;
    for (const [id, name] of typeCategoriesOf(data)) {
      categories.set(id, name);
      links.push({ op: 'link', item: op.id, category: id, ensureNodes: false } as Op);
    }
  }
  const unlinks = leaving.map((item) => ({ op: 'unlink', item, category: typeCategoryId('open') }) as Op);
  if (links.length === 0 && unlinks.length === 0) return mutation;
  const upserts = [...categories].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([id, name]) => ({ op: 'upsertNode', partition: 'category', id, mode: 'merge', data: { name } }) as Op);
  return { ...mutation, ops: [...mutation.ops, ...upserts, ...links, ...unlinks] };
}
