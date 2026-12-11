// Month links (R-028 D1, D7): trusted code links each dated fact to a category per month its date touches, `when-YYYY-MM`,
// named "June 2027", in the same atomic write as the fact. The model never names them (the guard refuses it). Pure.
import type { JsonValue, Mutation, Op } from '../graph_store/index.js';
import { factRange, isMonthCategoryId, monthCategoryId, monthName, monthsOf } from '../llm/index.js';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether an operation is a month category's upsert or a link to one (hidden from what a person is shown, D11, D12). */
export function isMonthOp(op: unknown): boolean {
  if (!isObject(op)) return false;
  if (op['op'] === 'upsertNode') return op['partition'] === 'category' && typeof op['id'] === 'string' && isMonthCategoryId(op['id']);
  if (op['op'] === 'link') return typeof op['category'] === 'string' && isMonthCategoryId(op['category']);
  return false;
}

/**
 * The mutation with a month link for each dated new fact (an item upsert that is not a superseded mark), and an upsert of each
 * month category it needs (merge, so an existing one keeps its data). The new operations follow the model's, categories before
 * links. A fact with no valid date gets none.
 */
export function withMonthLinks(mutation: Mutation): Mutation {
  const months = new Set<string>();
  const links: Op[] = [];
  for (const op of mutation.ops) {
    if (op.op !== 'upsertNode' || op.partition !== 'item') continue;
    const data = isObject(op.data) ? (op.data as Record<string, JsonValue>) : undefined;
    if (data?.['state'] === 'superseded') continue;
    const range = factRange(data);
    if (range === undefined) continue;
    for (const month of monthsOf(range)) {
      months.add(month);
      links.push({ op: 'link', item: op.id, category: monthCategoryId(month), ensureNodes: false } as Op);
    }
  }
  if (links.length === 0) return mutation;
  const categories = [...months].sort().map((month) => ({ op: 'upsertNode', partition: 'category', id: monthCategoryId(month), mode: 'merge', data: { name: monthName(month) } }) as Op);
  return { ...mutation, ops: [...mutation.ops, ...categories, ...links] };
}
