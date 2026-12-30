// Type links (R-031 D21): trusted code links each new fact to the hidden index category of its type, and each open one to the open index, in
// the same atomic write as the fact. The model never names them (the guard refuses it). Pure.
import type { JsonValue, Mutation, Op } from '../graph_store/index.js';
import { isTypeCategoryId, typeCategoriesOf, typeCategoryId } from '../llm/index.js';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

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
