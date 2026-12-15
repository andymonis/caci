import { isCurrentFact } from '../app/index.js';
import { factDateText, isMonthCategoryId } from '../llm/index.js';
import { describeGraph, err, ok, query, type GraphError, type JsonObject, type NodesOutput, type Result, type StorageAdapter, type SubgraphOutput } from '../graph_store/index.js';
import type { Provenance } from '../scopes/index.js';
import { caciError, type CaciError } from './errors.js';
import type { ResolvedScope } from '../scopes/index.js';

/** Largest `data` of one node that is returned whole, in characters of JSON. */
export const MAX_DATA_CHARS = 4096;
/** A string value cut to this many characters when its node's data is over the cap. */
const CUT_STRING = 300;
const MAX_ID_CHARS = 256;
export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 100;
/** Categories of one item listed in one answer. */
const ITEM_CATEGORIES = 200;
const MAX_NAME = 100;

export interface PageInput {
  readonly limit?: unknown;
  readonly cursor?: unknown;
}

export interface GraphSummary {
  /** Whose brain this is, for a circle (absent for the personal brain, as before R-009). */
  readonly scope?: Provenance;
  readonly itemCount: number;
  readonly categoryCount: number;
  readonly edgeCount: number;
}

export interface CategoryView {
  readonly id: string;
  /** From the category's data, when it has a text `name`. */
  readonly name?: string;
  /** How many items are filed under it. */
  readonly itemCount: number;
  /** True when the count is a lower bound because a size cap cut the count short. */
  readonly itemCountCapped?: true;
}

export interface CategoryPage {
  readonly scope?: Provenance;
  readonly items: readonly CategoryView[];
  readonly nextCursor: string | null;
}

export interface ItemView {
  readonly id: string;
  readonly data: JsonObject;
  /** True when the data was over the size cap and was shortened. */
  readonly dataTruncated?: true;
}

export interface CategoryItemsPage {
  readonly scope?: Provenance;
  readonly category: { readonly id: string; readonly name?: string };
  readonly items: readonly ItemView[];
  readonly nextCursor: string | null;
}

export interface ItemDetail {
  readonly scope?: Provenance;
  readonly item: ItemView;
  readonly categories: ReadonlyArray<{ readonly id: string; readonly name?: string; readonly weight: number }>;
  /** True when the item is filed under more categories than are listed here. */
  readonly moreCategories?: true;
  /** The fact's date in words (R-028 D11): "6 Jun 2027", "June 2027", "1 Feb 2027 (due)". Absent when it has none. */
  readonly date?: string;
}

/** `{ limit, cursor }` as the store wants it, or the error naming the field. */
export function pageOf(input: PageInput | undefined): Result<{ limit: number; cursor: string | null }, CaciError> {
  const limit = input?.limit === undefined ? DEFAULT_PAGE : input.limit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) return err(caciError('INVALID_INPUT', `limit must be a whole number from 1 to ${MAX_PAGE}`, { field: 'limit' }));
  const cursor = input?.cursor === undefined ? null : input.cursor;
  if (cursor !== null && (typeof cursor !== 'string' || cursor === '' || cursor.length > 2048)) return err(caciError('INVALID_INPUT', 'cursor must be the nextCursor of an earlier page', { field: 'cursor' }));
  return ok({ limit, cursor });
}

const clip = (text: string, max: number): string => [...text].slice(0, max).join('');
const nameOf = (data: JsonObject | undefined): string | undefined => (typeof data?.name === 'string' && data.name !== '' ? clip(data.name, MAX_NAME) : undefined);

/** Data over the cap is shortened (long text cut, then everything dropped if it is still too big) and flagged. */
export function capData(data: JsonObject | undefined): { data: JsonObject; truncated: boolean } {
  const whole = data ?? {};
  if (JSON.stringify(whole).length <= MAX_DATA_CHARS) return { data: whole, truncated: false };
  const cut: JsonObject = {};
  for (const [key, value] of Object.entries(whole)) cut[key] = typeof value === 'string' ? clip(value, CUT_STRING) : value;
  return { data: JSON.stringify(cut).length <= MAX_DATA_CHARS ? cut : {}, truncated: true };
}

const itemView = (id: string, data: JsonObject | undefined): ItemView => {
  const capped = capData(data);
  return Object.freeze({ id, data: capped.data, ...(capped.truncated ? { dataTruncated: true as const } : {}) });
};

/** A graph store failure, as this controller reports it: a bad cursor is the caller's input; everything else keeps its source. */
function failed(error: GraphError): CaciError {
  if (error.code === 'VALIDATION_ERROR' && error.path?.join('.') === 'page.cursor') return caciError('INVALID_INPUT', 'cursor is not one this service gave for this request', { field: 'cursor' });
  return { source: 'graph', error };
}

/** An id that can be looked up: text, not empty. One too long to exist is simply not found. */
const checkId = (id: unknown): Result<string, CaciError> =>
  typeof id === 'string' && id !== '' ? ok(id) : err(caciError('INVALID_INPUT', 'id must be text', { field: 'id' }));

/** The most facts shown about one entry. */
const ENTRY_FACTS = 100;
const base = { version: 1 } as const;

/** The brain a read is of, and what the person asking reads it through (R-030 D15). There is no way to browse a graph by its id alone. */
export type Where = Pick<ResolvedScope, 'graphId' | 'reader'>;

/** Counts, categories, a category's items and one item: all reads of the one brain given, through the public `query` and the asker's reader. */
export function createBrowser(adapter: StorageAdapter) {
  const read = async (where: Where, input: Record<string, unknown>): Promise<Result<unknown, CaciError>> => {
    const r = await query(where.reader(adapter), { ...base, graphId: where.graphId, ...input });
    return r.ok ? ok(r.value) : err(failed(r.error));
  };

  /**
   * How many current facts a category holds (R-027 D10: superseded facts are history and not counted), reading its items a page
   * at a time; capped at the store's reached-node limit, which is then reported as a lower bound.
   */
  async function currentCount(where: Where, categoryId: string): Promise<Result<{ count: number; truncated: boolean }, CaciError>> {
    let count = 0;
    let truncated = false;
    let cursor: string | null = null;
    do {
      const r = await read(where, { from: { partition: 'category', ids: [categoryId] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: 1000, cursor } });
      if (!r.ok) return r;
      const out = r.value as NodesOutput;
      count += out.nodes.filter((n) => n.partition === 'item' && isCurrentFact(n.data)).length;
      truncated ||= out.truncated;
      cursor = out.nextCursor;
    } while (cursor !== null);
    return ok({ count, truncated });
  }

  async function exists(where: Where, partition: 'item' | 'category', id: string): Promise<Result<boolean, CaciError>> {
    if (id.length > MAX_ID_CHARS) return ok(false);
    const r = await read(where, { from: { partition, ids: [id] }, traverse: { depth: 0 }, return: { shape: 'ids' } });
    if (!r.ok) return r;
    return ok((r.value as { ids: unknown[] }).ids.length > 0);
  }

  return {
    /** Whether an item with this id is in the graph (an id too long to exist is simply not there). */
    hasItem: (where: Where, id: string): Promise<Result<boolean, CaciError>> => exists(where, 'item', id),

    async summary(where: Where): Promise<Result<GraphSummary, CaciError>> {
      const r = await describeGraph(where.reader(adapter), where.graphId);
      if (!r.ok) return err({ source: 'graph', error: r.error });
      // the month categories (R-028 D11) are the system's date index, not subjects: they are not counted
      let months = 0;
      let after: string | null = null;
      do {
        const listed = await read(where, { from: { all: true }, filter: { partition: 'category' }, return: { shape: 'ids' }, page: { limit: 1000, cursor: after } });
        if (!listed.ok) return listed;
        const out = listed.value as { ids: Array<{ id: string }>; nextCursor: string | null };
        months += out.ids.filter((x) => isMonthCategoryId(x.id)).length;
        after = out.nextCursor;
      } while (after !== null);
      // the item count is of current facts (R-027 D10); superseded facts are kept as history and not counted
      let current = 0;
      let cursor: string | null = null;
      do {
        const listed = await read(where, { from: { all: true }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: 1000, cursor } });
        if (!listed.ok) return listed;
        const out = listed.value as NodesOutput;
        current += out.nodes.filter((n) => isCurrentFact(n.data)).length;
        cursor = out.nextCursor;
      } while (cursor !== null);
      return ok(Object.freeze({ itemCount: current, categoryCount: r.value.categoryCount - months, edgeCount: r.value.edgeCount }));
    },

    async categories(where: Where, input: PageInput | undefined): Promise<Result<CategoryPage, CaciError>> {
      const page = pageOf(input);
      if (!page.ok) return page;
      const listed = await read(where, { from: { all: true }, filter: { partition: 'category' }, return: { shape: 'nodes', includeData: true }, page: page.value });
      if (!listed.ok) return listed;
      const { nodes, nextCursor } = listed.value as NodesOutput;
      const items: CategoryView[] = [];
      // a month category (R-028 D11) is left out, so a page may hold fewer than its limit
      for (const node of nodes.filter((n) => !isMonthCategoryId(n.id))) {
        const counted = await currentCount(where, node.id);
        if (!counted.ok) return counted;
        const { count, truncated } = counted.value;
        const name = nameOf(node.data);
        items.push(Object.freeze({ id: node.id, ...(name === undefined ? {} : { name }), itemCount: count, ...(truncated ? { itemCountCapped: true as const } : {}) }));
      }
      return ok(Object.freeze({ items, nextCursor }));
    },

    async categoryItems(where: Where, categoryId: unknown, input: PageInput | undefined): Promise<Result<CategoryItemsPage, CaciError>> {
      const id = checkId(categoryId);
      if (!id.ok) return id;
      const page = pageOf(input);
      if (!page.ok) return page;
      if (id.value.length > MAX_ID_CHARS) return err(caciError('NOT_FOUND', 'no such category')); // too long to exist
      if (isMonthCategoryId(id.value)) return err(caciError('NOT_FOUND', 'no such category')); // the system's date index (R-028 D11)
      const found = await read(where, { from: { partition: 'category', ids: [id.value] }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } });
      if (!found.ok) return found;
      const category = (found.value as NodesOutput).nodes.find((n) => n.partition === 'category' && n.id === id.value);
      if (category === undefined) return err(caciError('NOT_FOUND', 'no such category'));
      const listed = await read(where, { from: { partition: 'category', ids: [id.value] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: page.value });
      if (!listed.ok) return listed;
      const { nodes, nextCursor } = listed.value as NodesOutput;
      const name = nameOf(category.data);
      // superseded facts are history (R-027 D10): left out of the listing, so a page may hold fewer than its limit
      return ok(Object.freeze({ category: Object.freeze({ id: category.id, ...(name === undefined ? {} : { name }) }), items: nodes.filter((n) => isCurrentFact(n.data)).map((n) => itemView(n.id, n.data)), nextCursor }));
    },

    /**
     * The current facts about one entry (R-030), newest first, at most `ENTRY_FACTS`: those that hold its handle. Read through the asker's
     * view like everything else, so an entry that is not theirs, or that does not exist, has none.
     */
    async entryFacts(where: Where, handle: string): Promise<Result<readonly ItemView[], CaciError>> {
      const items: ItemView[] = [];
      let cursor: string | null = null;
      do {
        const r = await read(where, { from: { all: true }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: 1000, cursor, order: 'desc' } });
        if (!r.ok) return r;
        const out = r.value as NodesOutput;
        for (const n of out.nodes) if (items.length < ENTRY_FACTS && n.data?.['audience'] === 'entry' && n.data['entry'] === handle && isCurrentFact(n.data)) items.push(itemView(n.id, n.data));
        cursor = items.length < ENTRY_FACTS ? out.nextCursor : null;
      } while (cursor !== null);
      return ok(Object.freeze(items));
    },

    async item(where: Where, itemId: unknown): Promise<Result<ItemDetail, CaciError>> {
      const id = checkId(itemId);
      if (!id.ok) return id;
      const there = await exists(where, 'item', id.value);
      if (!there.ok) return there;
      if (!there.value) return err(caciError('NOT_FOUND', 'no such item'));
      const r = await read(where, { from: { partition: 'item', ids: [id.value] }, traverse: { depth: 1 }, return: { shape: 'subgraph', includeData: true }, page: { limit: ITEM_CATEGORIES + 1, cursor: null } });
      if (!r.ok) return r;
      const out = r.value as SubgraphOutput;
      const item = out.nodes.find((n) => n.partition === 'item' && n.id === id.value);
      if (item === undefined) return err(caciError('NOT_FOUND', 'no such item'));
      const names = new Map(out.nodes.filter((n) => n.partition === 'category').map((n) => [n.id, nameOf(n.data)] as const));
      const mine = out.edges.filter((e) => e.item === id.value && !isMonthCategoryId(e.category));
      const categories = mine
        .slice(0, ITEM_CATEGORIES)
        .map((e) => {
          const name = names.get(e.category);
          return Object.freeze({ id: e.category, ...(name === undefined ? {} : { name }), weight: e.weight });
        });
      const date = factDateText(item.data);
      return ok(Object.freeze({ item: itemView(item.id, item.data), categories, ...(mine.length > ITEM_CATEGORIES || out.nextCursor !== null || out.truncated ? { moreCategories: true as const } : {}), ...(date === undefined ? {} : { date }) }));
    },
  };
}
