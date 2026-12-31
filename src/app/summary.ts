import { err, ok, type Mutation, type Result } from '../graph_store/index.js';
import { factDateText, factTypeOf, isIndexCategoryId, type FactType } from '../llm/index.js';
import { droppedValues } from './dropped.js';
import { appError, type AppError } from './errors.js';

/** Which of a mutation's nodes are already in the graph. The controller finds out with `query()`. */
export interface ExistingNodes {
  readonly items: readonly string[];
  readonly categories: readonly string[];
}

/** A note this proposal would remove because the new note replaces it (R-014). */
export interface RemovedItem {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** The times, amounts of money and phone numbers it held of a kind none of the note's facts holds (R-015, T-453). Absent for none. */
  readonly drops?: readonly string[];
}

/** A fact (item) this proposal creates, as the person will read it (R-015). */
export interface AddedFact {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** The fact's date in words (R-028 D12), when it has one: "6 Jun 2027", "June 2027", "1 Feb 2027 (due)". */
  readonly date?: string;
  /** What kind of thing it is (R-031), when it is not a note. */
  readonly type?: Exclude<FactType, 'note'>;
  /** For a payment: the money is still to be paid. */
  readonly open?: true;
}

export interface Link {
  readonly item: string;
  readonly category: string;
}

/** What approving a proposal would change, worked out before anything is written. */
export interface ProposalSummary {
  /** Items the proposal creates. */
  readonly newItems: readonly string[];
  /** The new items with the title and summary they would be given, in order. */
  readonly facts: readonly AddedFact[];
  /** Items that already exist and would have their data changed. */
  readonly updatedItems: readonly string[];
  readonly newCategories: readonly string[];
  /** Categories that already exist and would have their data changed. */
  readonly updatedCategories: readonly string[];
  /** Existing categories the proposal links to. */
  readonly reusedCategories: readonly string[];
  /** Each distinct link, in the order the proposal gives them. */
  readonly newLinks: readonly Link[];
  /**
   * The facts this note replaces. Since R-027 (D9) they are kept as earlier versions, marked superseded, not deleted; the field
   * keeps its name because the routes and pages read it. Always empty unless the caller offered facts that may be replaced.
   */
  readonly removed: readonly RemovedItem[];
  /** Things that would make the write fail. A person should not approve a proposal that has any. */
  readonly problems: readonly string[];
  /** Things worth knowing that would not stop the write. */
  readonly notes: readonly string[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isIds = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');
const invalid = (message: string): Result<never, AppError> => err(appError('INVALID_INPUT', `summary: ${message}`));
const add = (list: string[], id: string): void => void (list.includes(id) || list.push(id));

/**
 * Works out what a mutation made of `upsertNode` and `link` operations would do to a graph where
 * `existing` nodes are already present. Pure and deterministic; never throws. The operations are
 * read in order, as `write` applies them, so a link to a category that is created only later in
 * the same mutation is reported as a problem, because the write would fail on it.
 *
 * `offered` are the notes that may be removed (R-014): with it, a `deleteNode` of one of those items is understood and listed
 * in `removed`; a `deleteNode` of anything else is a problem. Without it, any `deleteNode` is refused as before.
 */
export function summarise(mutation: Mutation, existing: ExistingNodes, offered?: readonly RemovedItem[]): Result<ProposalSummary, AppError> {
  try {
    if (!isObject(mutation) || !Array.isArray(mutation.ops)) return invalid('the mutation must have a list of operations');
    if (!isObject(existing) || !isIds(existing.items) || !isIds(existing.categories)) return invalid('existing must be { items, categories }, each a list of ids');
    const items = new Set(existing.items);
    const categories = new Set(existing.categories);

    const newItems: string[] = [];
    const facts: AddedFact[] = [];
    const updatedItems: string[] = [];
    const newCategories: string[] = [];
    const updatedCategories: string[] = [];
    const reusedCategories: string[] = [];
    const newLinks: Link[] = [];
    const removed: RemovedItem[] = [];
    const problems: string[] = [];
    const notes: string[] = [];
    // What exists at each point of the write: the graph's nodes plus whatever earlier operations created.
    const itemsNow = new Set(items);
    const categoriesNow = new Set(categories);
    const linked = new Set<string>();

    for (const [index, op] of mutation.ops.entries()) {
      if (!isObject(op) || typeof op.op !== 'string') return invalid(`ops[${index}] is not an operation`);
      if (op.op === 'upsertNode') {
        if (typeof op.id !== 'string' || (op.partition !== 'item' && op.partition !== 'category')) return invalid(`ops[${index}] is not a valid upsertNode`);
        // marking a replaced fact superseded (R-027 D9): only a fact that was offered for replacement may be marked
        if (isObject(op.data) && op.data.state === 'superseded') {
          const match = op.partition === 'item' && offered !== undefined ? offered.find((o) => o.id === op.id) : undefined;
          if (match === undefined) problems.push(`ops[${index}]: marking ${quote(op.id)} as an earlier version is not allowed because it is not one of the notes offered for replacement`);
          else if (!removed.some((r) => r.id === match.id)) removed.push({ id: match.id, title: match.title, summary: match.summary });
          continue;
        }
        // a month category (R-028 D11, D12) is the system's index: it exists for the links below but is not listed
        if (op.partition === 'category' && isIndexCategoryId(op.id)) {
          categoriesNow.add(op.id);
          continue;
        }
        const [known, now, created, updated] =
          op.partition === 'item' ? [items, itemsNow, newItems, updatedItems] : [categories, categoriesNow, newCategories, updatedCategories];
        add(known.has(op.id) ? updated : created, op.id);
        if (op.partition === 'item' && !known.has(op.id) && !facts.some((f) => f.id === op.id)) {
          const data = isObject(op.data) ? op.data : {};
          const date = factDateText(data);
          const type = factTypeOf(data);
          facts.push({ id: op.id, title: typeof data.title === 'string' ? data.title : '', summary: typeof data.summary === 'string' ? data.summary : '', ...(date === undefined ? {} : { date }), ...(type === 'note' ? {} : { type }), ...(type === 'payment' && data.open === true ? { open: true as const } : {}) });
        }
        now.add(op.id);
      } else if (op.op === 'link') {
        if (typeof op.item !== 'string' || typeof op.category !== 'string') return invalid(`ops[${index}] is not a valid link`);
        const { item, category } = op;
        if (!itemsNow.has(item)) {
          problems.push(`ops[${index}]: the link from ${quote(item)} would fail because that item does not exist and is not created before this link`);
        }
        if (!categoriesNow.has(category)) {
          problems.push(`ops[${index}]: the link to ${quote(category)} would fail because that category does not exist and is not created before this link`);
        }
        if (isIndexCategoryId(category)) continue; // the system's month index (R-028 D12): checked above, never listed
        if (categories.has(category)) add(reusedCategories, category);
        const key = JSON.stringify([item, category]);
        if (linked.has(key)) {
          notes.push(`ops[${index}]: the link from ${quote(item)} to ${quote(category)} appears more than once; the last one wins`);
        } else {
          linked.add(key);
          newLinks.push({ item, category });
        }
        if (items.has(item)) notes.push(`ops[${index}]: ${quote(item)} already exists, so this link may replace one it already has`);
      } else if (op.op === 'unlink' && typeof op.category === 'string' && isIndexCategoryId(op.category)) {
        // a replaced fact leaves the open index (R-031 D21): the system's own, never listed, and only for a fact that was offered
        if (offered?.some((o) => o.id === op.item) !== true) problems.push(`ops[${index}]: taking ${quote(op.item)} out of an index is not allowed because it is not one of the notes offered for replacement`);
      } else if (op.op === 'deleteNode' && offered !== undefined) {
        if (typeof op.id !== 'string' || (op.partition !== 'item' && op.partition !== 'category')) return invalid(`ops[${index}] is not a valid deleteNode`);
        const match = op.partition === 'item' ? offered.find((o) => o.id === op.id) : undefined;
        if (match === undefined) problems.push(`ops[${index}]: removing ${quote(op.id)} is not allowed because it is not one of the notes offered for replacement`);
        else if (!removed.some((r) => r.id === match.id)) removed.push({ id: match.id, title: match.title, summary: match.summary });
      } else {
        return invalid(`ops[${index}]: the operation ${quote(op.op)} cannot be summarised (only upsertNode and link can)`);
      }
    }
    const said = facts.map((f) => `${f.title}\n${f.summary}`);
    const withDrops = (r: RemovedItem): RemovedItem => {
      const drops = droppedValues(`${r.title}\n${r.summary}`, said);
      return drops.length === 0 ? r : { ...r, drops: Object.freeze(drops) };
    };
    return ok(Object.freeze({ newItems, facts, updatedItems, newCategories, updatedCategories, reusedCategories, newLinks, removed: removed.map(withDrops), problems, notes }));
  } catch {
    return invalid('could not be read');
  }
}

/** Ids from the model may hold anything, so odd ones are shown quoted and escaped, never raw. */
function quote(id: string): string {
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(id) ? id : JSON.stringify(id);
}

const oneLine = (text: string): string => text.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
const list = (ids: readonly string[]): string => (ids.length === 0 ? 'none' : ids.map(quote).join(', '));

/** The summary as short plain text for a person. Deterministic. */
export function describeSummary(summary: ProposalSummary): string {
  const lines = [
    `New items: ${list(summary.newItems)}`,
    `New categories: ${list(summary.newCategories)}`,
    `Existing categories used: ${list(summary.reusedCategories)}`,
    `Links: ${summary.newLinks.length === 0 ? 'none' : summary.newLinks.map((l) => `${quote(l.item)} → ${quote(l.category)}`).join(', ')}`,
  ];
  if (summary.facts.length > 1) lines.push(`This note adds ${summary.facts.length} facts:`, ...summary.facts.map((f) => `  - ${oneLine(f.title) || quote(f.id)}${f.summary === '' ? '' : `: ${oneLine(f.summary)}`}`));
  // R-028 D12: the date the model read for each fact, so a person checks it before approving
  const dated = summary.facts.filter((f) => f.date !== undefined);
  if (dated.length > 0) lines.push('Dates:', ...dated.map((f) => `  - ${oneLine(f.title) || quote(f.id)}: ${f.date as string}`));
  // R-031 D16: and what kind of thing it read each fact as; a note needs no word
  const typed = summary.facts.filter((f) => f.type !== undefined);
  if (typed.length > 0) lines.push('Types:', ...typed.map((f) => `  - ${oneLine(f.title) || quote(f.id)}: ${f.type as string}${f.type === 'payment' ? (f.open === true ? ', to be paid' : ', already paid') : ''}`));
  if (summary.updatedItems.length > 0) lines.push(`Existing items that would change: ${list(summary.updatedItems)}`);
  if (summary.updatedCategories.length > 0) lines.push(`Existing categories that would change: ${list(summary.updatedCategories)}`);
  if (summary.removed.length > 0) {
    lines.push('This note replaces these; they will be kept as earlier versions when you approve:', ...summary.removed.map((r) => `  - ${oneLine(r.title) || quote(r.id)}${r.summary === '' ? '' : `: ${oneLine(r.summary)}`}${r.drops === undefined ? '' : `\n    This drops: ${r.drops.map(oneLine).join(', ')}`}`));
  }
  if (summary.problems.length > 0) lines.push('Problems (this would fail if approved):', ...summary.problems.map((p) => `  - ${p}`));
  if (summary.notes.length > 0) lines.push('Notes:', ...summary.notes.map((n) => `  - ${n}`));
  return lines.join('\n');
}
