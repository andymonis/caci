import { describe, expect, it } from 'vitest';
import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';
import { createSqliteAdapter } from '../graph_store/adapters/sqlite/index.js';
import { createGraph, describeGraph, listGraphs, query, write, type AdapterTx, type EdgeRecord, type JsonObject, type NodeRecord, type Paged, type Partition, type StorageAdapter } from '../graph_store/index.js';
import { runAdapterConformance } from '../graph_store/testing/index.js';
import { viewOfGraph } from './index.js';

const G = 'circle-c0000000000000001';
const visible = (data: JsonObject | undefined): boolean => data?.['seen'] === true;

// ---- the adapter contract, with everything visible

/** Reads go through a view that shows everything; a transaction that writes runs on the store itself, since a view cannot write. */
function readsThroughView(inner: StorageAdapter): StorageAdapter {
  const stop = async (): Promise<never> => {
    throw new Error('writes');
  };
  return {
    ...inner,
    transaction: async (id, fn) => {
      try {
        return await viewOfGraph(inner, id, () => true).transaction(id, (tx) => fn({ ...tx, putNodes: stop, deleteNodes: stop, putEdges: stop, deleteEdges: stop }));
      } catch (cause) {
        let wrote = false;
        const spy = (tx: AdapterTx): AdapterTx =>
          new Proxy(tx, {
            get: (target, key) => {
              if (/^(?:put|delete)/.test(String(key))) wrote = true;
              const value: unknown = Reflect.get(target, key);
              return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
            },
          });
        const done = await inner.transaction(id, (tx) => fn(spy(tx)));
        if (!wrote) throw cause; // it was a read, so its failure is the view's
        return done;
      }
    },
  };
}

/**
 * The cases a view cannot share with a store, because they look at links whose fact does not exist or at a category that holds no
 * fact, and a view leaves both out on purpose. What they check about pages and order is in the comparison below.
 */
const NOT_FOR_A_VIEW = new Set([
  'AC-01: linking in graph A is invisible in graph B, even with identical node ids',
  'FR-01: describeGraph counts follow writes, unlinks and cascade deletes',
  'FR-04: nodes are stored per partition, so an item and a category can share an id',
  'FR-03: deleteNodes removes only the named nodes and ignores ids that do not exist',
  'FR-08: concurrent transactions on one graph are serialised, so no update is lost',
  'FR-05: an edge is found from either end, ordered by the other end\'s id',
  'FR-05: putEdges is an idempotent upsert: one edge, the latest weight wins, even 0',
  'FR-05: putEdges replaces the whole edge record, and the last duplicate in one call wins',
  'FR-05: edge data is copied on the way in and on the way out, never shared',
  'FR-05: deleteEdges removes an edge from both ends, keeps the others, and ignores unknown keys',
  'FR-14: edgesOf pages 120 edges as 3 pages of unique ids in order, from either end',
  'FR-14: edgesOf does not skip or repeat edges added or removed between pages, and ends with a null cursor',
  'R-027 D16: edgesOf with direction desc pages from either end in reverse order of the other end',
]);
describe('a view that shows everything reads as the store does', () => {
  const left = new Set(NOT_FOR_A_VIEW);
  let ran = 0;
  runAdapterConformance(() => readsThroughView(createMemoryAdapter()), {
    describe,
    it: (name, body) => {
      if (left.delete(name)) return;
      ran++;
      it(name, body);
    },
  });
  it('leaves out only the cases named above', () => {
    expect([...left]).toEqual([]);
    expect(ran).toBeGreaterThan(70);
  });
});

// ---- the comparison: a view is the graph that never held the hidden facts

interface Graph {
  readonly items: ReadonlyMap<string, boolean>;
  readonly categories: readonly string[];
  readonly edges: readonly EdgeRecord[];
}
const random = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};
function makeGraph(next: () => number, itemCount: number, categoryCount: number, shownShare: number): Graph {
  const items = new Map<string, boolean>();
  for (let i = 0; i < itemCount; i++) items.set(`i${String(i).padStart(4, '0')}`, next() < shownShare);
  const categories = Array.from({ length: categoryCount }, (_, i) => `c${String(i).padStart(2, '0')}`);
  const edges: EdgeRecord[] = [];
  for (const item of items.keys()) for (const category of categories) if (next() < (category < 'c03' ? 0.5 : 0.04)) edges.push({ item, category, weight: 1 + Math.floor(next() * 3) });
  return { items, categories, edges };
}
async function fill(adapter: StorageAdapter, graph: Graph, only: 'all' | 'shown'): Promise<void> {
  const shown = (item: string): boolean => only === 'all' || graph.items.get(item) === true;
  const edges = graph.edges.filter((e) => shown(e.item));
  const holds = new Set(edges.map((e) => e.category));
  await createGraph(adapter, G);
  await adapter.transaction(G, async (tx) => {
    await tx.putNodes([...graph.items].filter(([id]) => shown(id)).map(([id, seen]): NodeRecord => ({ partition: 'item', id, data: { title: id, seen } })));
    await tx.putNodes(graph.categories.filter((c) => only === 'all' || holds.has(c)).map((id): NodeRecord => ({ partition: 'category', id, data: { name: id } })));
    await tx.putEdges([...edges]);
  });
}
const reads = <T>(adapter: StorageAdapter, fn: (tx: AdapterTx) => Promise<T>): Promise<T> => adapter.transaction(G, fn);
async function pagesOf<T>(adapter: StorageAdapter, fetch: (tx: AdapterTx, page: { limit: number; cursor: string | null; direction?: 'asc' | 'desc' }) => Promise<Paged<T>>, limit: number, direction?: 'asc' | 'desc'): Promise<Paged<T>[]> {
  const out: Paged<T>[] = [];
  let cursor: string | null = null;
  do {
    const at: string | null = cursor;
    const page: Paged<T> = await reads(adapter, (tx) => fetch(tx, { limit, cursor: at, ...(direction === undefined ? {} : { direction }) }));
    out.push(page);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return out;
}

const STORES = { memory: () => createMemoryAdapter(), sqlite: () => createSqliteAdapter() } as const;
for (const [kind, make] of Object.entries(STORES)) {
  describe(`a view is the graph that never held the hidden facts (${kind})`, () => {
    const pair = async (graph: Graph) => {
      const [whole, truth] = [make(), make()];
      await fill(whole, graph, 'all');
      await fill(truth, graph, 'shown');
      return { whole, truth, view: () => viewOfGraph(whole, G, visible) };
    };

    it('for every primitive, page size and direction, cursors included', async () => {
      for (const [seed, items, share] of [[1, 12, 0.5], [2, 40, 0.1], [3, 40, 0.9], [4, 25, 0], [5, 25, 1], [6, 700, 0.03]] as const) {
        const graph = makeGraph(random(seed), items, 8, share);
        const { truth, view } = await pair(graph);
        for (const direction of [undefined, 'desc'] as const) {
          for (const limit of items > 100 ? [5, 300] : [1, 2, 3, 7, 50]) {
            const label = `seed ${seed}, limit ${limit}, ${direction ?? 'asc'}`;
            for (const p of ['item', 'category'] as const) expect(await pagesOf(view(), (tx, page) => tx.listNodes(p, page), limit, direction), `${label}: ${p}s`).toEqual(await pagesOf(truth, (tx, page) => tx.listNodes(p, page), limit, direction));
            for (const c of graph.categories) expect(await pagesOf(view(), (tx, page) => tx.edgesOf('category', c, page), limit, direction), `${label}: links of ${c}`).toEqual(await pagesOf(truth, (tx, page) => tx.edgesOf('category', c, page), limit, direction));
            for (const i of [...graph.items.keys()].slice(0, 15)) expect(await pagesOf(view(), (tx, page) => tx.edgesOf('item', i, page), limit, direction), `${label}: links of ${i}`).toEqual(await pagesOf(truth, (tx, page) => tx.edgesOf('item', i, page), limit, direction));
          }
        }
        const ids = [...graph.items.keys(), 'made-up'].reverse();
        for (const [p, wanted] of [['item', ids], ['category', [...graph.categories, 'made-up']]] as const satisfies ReadonlyArray<readonly [Partition, readonly string[]]>) {
          expect(await reads(view(), (tx) => tx.getNodes(p, [...wanted]))).toEqual(await reads(truth, (tx) => tx.getNodes(p, [...wanted])));
        }
      }
    }, 120_000);

    it('for queries: lists, counts, walks and their limits, and the counts of the whole graph', async () => {
      const graph = makeGraph(random(9), 60, 8, 0.4);
      const { truth, view } = await pair(graph);
      const froms = [{ from: { all: true } }, { from: { all: true }, filter: { partition: 'item' } }, { from: { all: true }, filter: { partition: 'category' } }, ...graph.categories.flatMap((c) => [1, 2, 3].map((depth) => ({ from: { partition: 'category', ids: [c] }, traverse: { depth } }))), ...[...graph.items.keys()].slice(0, 10).flatMap((i) => [0, 1, 2].map((depth) => ({ from: { partition: 'item', ids: [i] }, traverse: { depth } })))];
      let compared = 0;
      for (const from of froms) for (const shape of ['nodes', 'ids', 'count', 'subgraph']) for (const order of ['asc', 'desc']) for (const limits of [undefined, { maxReachedNodes: 5 }]) {
        const input = { version: 1, graphId: G, ...from, return: { shape, ...(shape === 'nodes' || shape === 'subgraph' ? { includeData: true } : {}) }, ...(shape === 'count' ? {} : { page: { limit: 4, order } }) };
        const options = limits === undefined ? undefined : { limits };
        const [seen, real] = [await query(view(), input, options), await query(truth, input, options)];
        expect(seen, JSON.stringify(input)).toEqual(real);
        if (real.ok) compared++;
      }
      expect(compared).toBeGreaterThan(300);
      expect(await describeGraph(view(), G)).toEqual(await describeGraph(truth, G));
    }, 120_000);
  });
}

describe('what a view will not do', () => {
  const set = async () => {
    const whole = createMemoryAdapter();
    await fill(whole, { items: new Map([['i1', true], ['i2', false]]), categories: ['c1', 'c2', 'empty'], edges: [{ item: 'i1', category: 'c1' }, { item: 'i2', category: 'c1' }, { item: 'i2', category: 'c2' }] }, 'all');
    await createGraph(whole, 'circle-c0000000000000002');
    return { whole, view: viewOfGraph(whole, G, visible) };
  };

  it('write, in any way, through the core or the primitives; the graph is as it was', async () => {
    const { whole, view } = await set();
    const before = await query(whole, { version: 1, graphId: G, from: { all: true }, return: { shape: 'subgraph', includeData: true } });
    for (const op of [{ op: 'upsertNode', partition: 'item', id: 'new', data: { seen: true } }, { op: 'deleteNode', partition: 'item', id: 'i1' }, { op: 'unlink', item: 'i1', category: 'c1' }, { op: 'link', item: 'i1', category: 'c1', weight: 2 }]) {
      expect((await write(view, { version: 1, kind: 'mutation', graphId: G, ops: [op] })).ok, op.op).toBe(false);
    }
    for (const body of [(tx: AdapterTx) => tx.putNodes([]), (tx: AdapterTx) => tx.deleteNodes('item', ['i1']), (tx: AdapterTx) => tx.putEdges([]), (tx: AdapterTx) => tx.deleteEdges([])]) await expect(view.transaction(G, body)).rejects.toThrow(/only be read/);
    await expect(view.graphs.create(G)).rejects.toThrow(/only be read/);
    await expect(view.graphs.drop(G)).rejects.toThrow(/only be read/);
    expect(await query(whole, { version: 1, graphId: G, from: { all: true }, return: { shape: 'subgraph', includeData: true } })).toEqual(before);
  });

  it('show another graph, or that there is one', async () => {
    const { view } = await set();
    expect(await query(view, { version: 1, graphId: 'circle-c0000000000000002', from: { all: true }, return: { shape: 'ids' } })).toMatchObject({ ok: false, error: { code: 'GRAPH_NOT_FOUND' } });
    await expect(view.transaction('circle-c0000000000000002', async () => 1)).rejects.toThrow(/another graph/);
    expect(await listGraphs(view)).toMatchObject({ ok: true, value: { items: [G], nextCursor: null } });
  });

  it('name a category that holds only hidden facts, or none', async () => {
    const { view } = await set();
    const named = async (ids: string[]) => query(view, { version: 1, graphId: G, from: { partition: 'category', ids }, traverse: { depth: 0 }, return: { shape: 'ids' } });
    expect(await named(['c1'])).toMatchObject({ ok: true, value: { ids: [{ id: 'c1' }] } });
    expect(await named(['c2'])).toEqual(await named(['made-up']));
    expect(await named(['empty'])).toEqual(await named(['made-up']));
  });
});

it('a category is shown when its only visible fact comes after more hidden ones than are read at once', async () => {
  const whole = createMemoryAdapter();
  const ids = Array.from({ length: 600 }, (_, i) => `i${String(i).padStart(4, '0')}`);
  await fill(whole, { items: new Map(ids.map((id) => [id, id === 'i0599'])), categories: ['c1'], edges: ids.map((item) => ({ item, category: 'c1' })) }, 'all');
  const view = viewOfGraph(whole, G, visible);
  expect((await reads(view, (tx) => tx.listNodes('category', { limit: 5, cursor: null }))).items.map((n) => n.id)).toEqual(['c1']);
  expect(await reads(view, (tx) => tx.edgesOf('category', 'c1', { limit: 5, cursor: null }))).toMatchObject({ items: [{ item: 'i0599' }], nextCursor: null });
});

it('a store with its own set queries is filtered too', async () => {
  const inner = createMemoryAdapter();
  await fill(inner, { items: new Map([['i1', true], ['i2', false], ['i3', true], ['i4', false], ['i5', true]]), categories: ['c1'], edges: ['i1', 'i2', 'i3', 'i4', 'i5'].map((item) => ({ item, category: 'c1' })) }, 'all');
  const native: StorageAdapter = { ...inner, transaction: (id, fn) => inner.transaction(id, (tx) => fn({ ...tx, itemsByCategories: (_clause, page) => tx.listNodes('item', page) })) };
  const got = await pagesOf(viewOfGraph(native, G, visible), (tx, page) => (tx.itemsByCategories as NonNullable<AdapterTx['itemsByCategories']>)({ any: ['c1'] }, page), 2);
  expect(got.map((p) => p.items.map((n) => n.id))).toEqual([['i1', 'i3'], ['i5']]);
});
