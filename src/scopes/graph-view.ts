import type { AdapterTx, EdgeRecord, JsonObject, NodeRecord, Page, Paged, Partition, StorageAdapter } from '../graph_store/index.js';

// One circle brain as one person may see it (R-030 D15). Everything above reads through the ordinary `query`, so what this leaves out was
// never there for it: not in a page, a count, a ranking, a category list or a model request. It can only read.

/** How many records are asked for at once while looking for the ones to show. */
const CHUNK = 256;

const refuse = async (): Promise<never> => {
  throw new Error('a view of a graph can only be read');
};

/**
 * One full page of what `keep` lets through, from a listing that may hold more. The cursor given back is always the listing's own, taken
 * right after the last record shown, and there is one only when something to show follows it; so neither a short page nor an empty next
 * page says that records were left out.
 */
async function shownPage<T>(fetch: (page: Page) => Promise<Paged<T>>, keep: (items: readonly T[]) => Promise<readonly boolean[]>, page: Page): Promise<Paged<T>> {
  const shown: T[] = [];
  let cursor = page.cursor;
  let after: string | null = null; // the cursor right after the last record shown, once the page is full
  for (;;) {
    const chunk = await fetch({ ...page, limit: Math.max(page.limit, CHUNK), cursor });
    const kept = await keep(chunk.items);
    for (const [i, item] of chunk.items.entries()) {
      if (kept[i] !== true) continue;
      if (shown.length === page.limit) return { items: shown, nextCursor: after };
      shown.push(item);
      if (shown.length < page.limit) continue;
      // full: ask again for exactly this much, to get the cursor that stands right here
      after = i === chunk.items.length - 1 ? chunk.nextCursor : (await fetch({ ...page, limit: i + 1, cursor })).nextCursor;
    }
    if (chunk.nextCursor === null) return { items: shown, nextCursor: null };
    cursor = chunk.nextCursor;
  }
}

/**
 * A read-only view of one graph that leaves out the facts `canSee` refuses, every link to them, and every category that holds no fact the
 * person may see (an empty one too: its name may be what is left of a hidden fact). A closed fact does not say what settled it when that is hidden. Any other graph does not exist in it. Make one for
 * each request: it remembers which facts and categories are shown for as long as it lives.
 */
export function viewOfGraph(adapter: StorageAdapter, graphId: string, canSee: (data: JsonObject | undefined) => boolean): StorageAdapter {
  const items = new Map<string, boolean>();
  const categories = new Map<string, boolean>();

  const reader = (tx: AdapterTx): AdapterTx => {
    /** Which of these facts are shown; one that is gone is not. */
    const seenItems = async (ids: readonly string[]): Promise<boolean[]> => {
      const unknown = [...new Set(ids.filter((id) => !items.has(id)))];
      if (unknown.length > 0) {
        for (const id of unknown) items.set(id, false);
        for (const node of await tx.getNodes('item', unknown)) items.set(node.id, canSee(node.data));
      }
      return ids.map((id) => items.get(id) === true);
    };
    const seenCategory = async (id: string): Promise<boolean> => {
      const known = categories.get(id);
      if (known !== undefined) return known;
      let seen: boolean;
      let cursor: string | null = null;
      let limit = 16; // the first few links usually settle it; only a category of hidden facts is read to its end
      do {
        const edges: Paged<EdgeRecord> = await tx.edgesOf('category', id, { limit, cursor });
        limit = Math.min(limit * 4, CHUNK);
        seen = (await seenItems(edges.items.map((e) => e.item))).includes(true);
        cursor = edges.nextCursor;
      } while (!seen && cursor !== null);
      categories.set(id, seen);
      return seen;
    };
    const seenNodes = async (p: Partition, nodes: readonly NodeRecord[]): Promise<boolean[]> => {
      if (p === 'item') {
        // always judged by the data that would be shown, and remembered, so that a link to this fact costs no further read
        return nodes.map((n) => {
          const seen = canSee(n.data);
          items.set(n.id, seen);
          return seen;
        });
      }
      const seen: boolean[] = [];
      for (const n of nodes) seen.push(await seenCategory(n.id));
      return seen;
    };
    /** A closed fact's link to the one that settled it needs sight of both (R-031 D23): without it, the link is not there. */
    const unlinked = async (nodes: readonly NodeRecord[]): Promise<NodeRecord[]> => {
      const linked = nodes.flatMap((n) => (typeof n.data?.['settledBy'] === 'string' ? [n.data['settledBy']] : []));
      if (linked.length === 0) return [...nodes];
      const seen = await seenItems(linked);
      const hidden = new Set(linked.filter((_, i) => seen[i] !== true));
      return nodes.map((n) => (typeof n.data?.['settledBy'] === 'string' && hidden.has(n.data['settledBy']) ? { ...n, data: Object.fromEntries(Object.entries(n.data).filter(([key]) => key !== 'settledBy')) } : n));
    };
    const pageOf = async (paged: Promise<Paged<NodeRecord>>): Promise<Paged<NodeRecord>> => {
      const { items: nodes, nextCursor } = await paged;
      return { items: await unlinked(nodes), nextCursor };
    };
    const { itemsByCategories } = tx;
    return Object.freeze({
      getNodes: async (p, ids) => {
        const nodes = await tx.getNodes(p, ids);
        const seen = await seenNodes(p, nodes);
        return unlinked(nodes.filter((_, i) => seen[i] === true));
      },
      listNodes: (p, page) => pageOf(shownPage((inner) => tx.listNodes(p, inner), (nodes) => seenNodes(p, nodes), page)),
      // a fact that is shown shows all its categories (each holds at least this fact); a category shows its links to shown facts only
      edgesOf: async (p, id, page) => {
        if (p === 'item') return (await seenItems([id]))[0] === true ? tx.edgesOf(p, id, page) : { items: [], nextCursor: null };
        return shownPage((inner) => tx.edgesOf(p, id, inner), (edges) => seenItems(edges.map((e) => e.item)), page);
      },
      ...(itemsByCategories === undefined ? {} : { itemsByCategories: (clause, page) => pageOf(shownPage((inner) => itemsByCategories.call(tx, clause, inner), (nodes) => seenNodes('item', nodes), page)) }),
      putNodes: refuse,
      deleteNodes: refuse,
      putEdges: refuse,
      deleteEdges: refuse,
    } satisfies AdapterTx);
  };

  return Object.freeze({
    name: `${adapter.name} (one person's view)`,
    capabilities: adapter.capabilities,
    transaction: <T>(id: string, fn: (tx: AdapterTx) => Promise<T>): Promise<T> => (id === graphId ? adapter.transaction(id, (tx) => fn(reader(tx))) : Promise.reject(new Error('this view is of another graph'))),
    graphs: Object.freeze({
      exists: async (id: string) => id === graphId && (await adapter.graphs.exists(id)),
      list: async (page: Page) => ({ items: page.cursor === null && (await adapter.graphs.exists(graphId)) ? [graphId] : [], nextCursor: null }),
      create: refuse,
      drop: refuse,
    }),
  });
}
