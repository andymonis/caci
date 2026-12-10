import { describe, expect, it } from 'vitest';
import { createMemoryAdapter } from '../adapters/memory/index.js';
import type { AdapterTx, NodeRecord, StorageAdapter } from '../adapter.js';
import { conformanceGroups } from './cases.js';
import type { ConformanceCase } from './types.js';
import { runAdapterConformance, type TestApi } from './index.js';

/** Runs one case the way the harness does: a fresh adapter, plus more from the same factory on request. */
const runCase = async (testCase: ConformanceCase, make: () => StorageAdapter): Promise<void> =>
  testCase.run(make(), async () => make());

// The real thing: the memory adapter must pass the whole suite, run through Vitest itself.
runAdapterConformance(() => createMemoryAdapter(), { describe, it });

/** A runner that records what the harness registers, and can execute it afterwards. */
function recordingRunner() {
  const names: string[] = [];
  const bodies: Array<() => Promise<void> | void> = [];
  const stack: string[] = [];
  const api: TestApi = {
    describe: (name, body) => {
      stack.push(name);
      body();
      stack.pop();
    },
    it: (name, body) => {
      names.push([...stack, name].join(' > '));
      bodies.push(body);
    },
  };
  return {
    api,
    names,
    bodies,
    runAll: async () => { for (const body of bodies) await body(); },
  };
}

describe('runAdapterConformance (the harness itself)', () => {
  it('registers every case under adapter conformance > group > case', () => {
    const { api, names } = recordingRunner();
    runAdapterConformance(() => createMemoryAdapter(), api);
    const expected = conformanceGroups().flatMap((g) => g.cases.map((c) => `adapter conformance > ${g.name} > ${c.name}`));
    expect(names).toEqual(expected);
    expect(names.length).toBeGreaterThanOrEqual(5);
  });

  it('creates a fresh adapter for every test and disposes each one', async () => {
    const made: StorageAdapter[] = [];
    const disposed: StorageAdapter[] = [];
    const { api, names, runAll } = recordingRunner();
    runAdapterConformance(
      () => {
        const adapter = createMemoryAdapter();
        made.push(adapter);
        return adapter;
      },
      api,
      { dispose: (adapter) => void disposed.push(adapter) },
    );
    await runAll();
    expect(made.length).toBeGreaterThanOrEqual(names.length); // some cases ask for a second adapter
    expect(new Set(made).size).toBe(made.length); // never the same adapter twice
    expect(disposed).toEqual(made); // every adapter handed out is disposed
  });

  it('accepts an async factory and an async dispose', async () => {
    let disposals = 0;
    const { api, runAll } = recordingRunner();
    runAdapterConformance(async () => createMemoryAdapter(), api, {
      dispose: async () => {
        disposals += 1;
      },
    });
    await runAll();
    expect(disposals).toBeGreaterThan(0);
  });

  it('disposes after every test, including the ones that fail, and still reports the failure', async () => {
    let disposals = 0;
    let made = 0;
    const runner = recordingRunner();
    runAdapterConformance(
      () => {
        made += 1;
        const real = createMemoryAdapter();
        return { ...real, graphs: { ...real.graphs, exists: async () => true } };
      },
      runner.api,
      { dispose: () => void (disposals += 1) },
    );

    let failures = 0;
    for (const body of runner.bodies) {
      try {
        await body();
      } catch {
        failures += 1;
      }
    }
    expect(failures).toBeGreaterThan(0);
    expect(disposals).toBe(made); // every adapter made is disposed, whether its test passed or failed
    expect(made).toBeGreaterThanOrEqual(runner.bodies.length);
  });
});

/** The memory adapter with one behaviour broken. The suite must notice each of these. */
function brokenAdapters(): Array<[string, () => StorageAdapter]> {
  const wrapTx = (real: StorageAdapter, patch: (tx: AdapterTx) => Partial<AdapterTx>): StorageAdapter => ({
    ...real,
    transaction: (graphId, fn) => real.transaction(graphId, (tx) => fn({ ...tx, ...patch(tx) })),
  });
  return [
    ['graphs.exists always says yes', () => {
      const r = createMemoryAdapter();
      return { ...r, graphs: { ...r.graphs, exists: async () => true } };
    }],
    ['graphs.drop does nothing', () => {
      const r = createMemoryAdapter();
      return { ...r, graphs: { ...r.graphs, drop: async () => {} } };
    }],
    ['graphs.list is always empty', () => {
      const r = createMemoryAdapter();
      return { ...r, graphs: { ...r.graphs, list: async () => ({ items: [], nextCursor: null }) } };
    }],
    ['putNodes silently stores nothing', () => wrapTx(createMemoryAdapter(), () => ({ putNodes: async () => {} }))],
    ['getNodes finds nothing', () => wrapTx(createMemoryAdapter(), () => ({ getNodes: async () => [] }))],
    ['edgesOf from a category finds nothing', () =>
      wrapTx(createMemoryAdapter(), (tx) => ({
        edgesOf: (p, id, page) => (p === 'category' ? Promise.resolve({ items: [], nextCursor: null }) : tx.edgesOf(p, id, page)),
      }))],
    ['a failed transaction still commits', () => {
      const real = createMemoryAdapter();
      return {
        ...real,
        transaction: async (graphId, fn) => {
          let failure: unknown;
          const result = await real.transaction(graphId, async (tx) => {
            try {
              return await fn(tx);
            } catch (error) {
              failure = error; // swallow, so the adapter commits the partial work
              return undefined as never;
            }
          });
          if (failure !== undefined) throw failure;
          return result;
        },
      };
    }],
    ['capabilities are not booleans', () => ({ ...createMemoryAdapter(), capabilities: { transactions: 'yes' } as never })],
    ['an empty name', () => ({ ...createMemoryAdapter(), name: '' })],
  ];
}

/**
 * Adapters whose primitives look fine to the smoke group but break write behaviour. Each must be
 * caught by the named AC case, which shows the write group adds detection the smoke group lacks.
 */
function brokenForWrite(): Array<[string, RegExp, () => StorageAdapter]> {
  const wrapTx = (patch: (tx: AdapterTx) => Partial<AdapterTx>): StorageAdapter => {
    const real = createMemoryAdapter();
    return { ...real, transaction: (graphId, fn) => real.transaction(graphId, (tx) => fn({ ...tx, ...patch(tx) })) };
  };
  return [
    ['deleteEdges does nothing, so deleting a node leaves orphan edges', /AC-05/, () => wrapTx(() => ({ deleteEdges: async () => {} }))],
    ['putEdges keeps the first edge instead of replacing it', /AC-06/, () =>
      wrapTx((tx) => ({
        putEdges: async (edges) => {
          const fresh: typeof edges = [];
          for (const e of edges) {
            const existing = (await tx.edgesOf('item', e.item, { limit: 1000, cursor: null })).items;
            if (!existing.some((x) => x.category === e.category)) fresh.push(e);
          }
          await tx.putEdges(fresh);
        },
      }))],
    ['graphs.drop does nothing, so a failed create-if-missing leaves a graph behind', /AC-04/, () => {
      const r = createMemoryAdapter();
      return { ...r, graphs: { ...r.graphs, drop: async () => {} } };
    }],
  ];
}

describe('the write group catches write-specific adapter bugs', () => {
  it.each(brokenForWrite())('%s', async (_name, expected, makeBroken) => {
    const failed: string[] = [];
    for (const testCase of conformanceGroups().find((g) => g.name === 'write')?.cases ?? []) {
      try {
        await runCase(testCase, makeBroken);
      } catch {
        failed.push(testCase.name);
      }
    }
    expect(failed.some((name) => expected.test(name))).toBe(true);
  });

  it('the smoke group alone would miss the deleteEdges bug', async () => {
    const smoke = conformanceGroups().find((g) => g.name === 'smoke')?.cases ?? [];
    const noDeleteEdges = (): StorageAdapter => {
      const real = createMemoryAdapter(); // fresh per case, like the harness
      return { ...real, transaction: (graphId, fn) => real.transaction(graphId, (tx) => fn({ ...tx, deleteEdges: async () => {} })) };
    };
    for (const testCase of smoke) await expect(runCase(testCase, noDeleteEdges)).resolves.toBeUndefined();
  });
});

describe('the isolation group catches adapters that leak', () => {
  const isolation = () => conformanceGroups().find((g) => g.name === 'isolation')?.cases ?? [];

  /** Every graph id maps onto one shared inner graph, so graphs see each other's data. */
  const oneStoreForAllGraphs = (): StorageAdapter => {
    const real = createMemoryAdapter();
    const ids = new Set<string>();
    return {
      ...real,
      graphs: {
        exists: async (id) => ids.has(id),
        create: async (id) => {
          const created = !ids.has(id);
          ids.add(id);
          await real.graphs.create('shared');
          return created;
        },
        drop: async (id) => void ids.delete(id),
        list: async () => ({ items: [...ids].sort(), nextCursor: null }),
      },
      transaction: (_graphId, fn) => real.transaction('shared', fn),
    };
  };

  it('catches graphs that share one store (AC-01)', async () => {
    const failed: string[] = [];
    for (const testCase of isolation()) {
      try {
        await runCase(testCase, oneStoreForAllGraphs);
      } catch {
        failed.push(testCase.name);
      }
    }
    expect(failed.some((n) => n.startsWith('AC-01'))).toBe(true);
  });

  it('catches a factory that hands out the same adapter every time (AC-12)', async () => {
    const shared = createMemoryAdapter();
    const failed: string[] = [];
    for (const testCase of isolation().filter((c) => c.name.startsWith('AC-12'))) {
      try {
        await runCase(testCase, () => shared);
      } catch {
        failed.push(testCase.name);
      }
    }
    expect(failed.length).toBeGreaterThan(0);
  });

  it('passes every isolation case on the memory adapter', async () => {
    for (const testCase of isolation()) await expect(runCase(testCase, createMemoryAdapter)).resolves.toBeUndefined();
  });
});

/** Adapters whose `graphs.create` does not honour its contract. Each must be caught by the creation cases. */
function brokenCreates(): Array<[string, () => StorageAdapter]> {
  const wrap = (create: (real: StorageAdapter, id: string) => Promise<boolean>): (() => StorageAdapter) => () => {
    const real = createMemoryAdapter();
    return { ...real, graphs: { ...real.graphs, create: (id) => create(real, id) } };
  };
  return [
    ['graphs.create always says true, so an existing graph is reported as new', wrap(async (real, id) => (await real.graphs.create(id), true))],
    ['graphs.create always says false, so a new graph is reported as already there', wrap(async (real, id) => (await real.graphs.create(id), false))],
    ['graphs.create checks and then creates in two steps, so simultaneous creates all say true', wrap(async (real, id) => {
      const had = await real.graphs.exists(id);
      await Promise.resolve();
      await real.graphs.create(id);
      return !had;
    })],
    ['graphs.create does not say anything', wrap(async (real, id) => { await real.graphs.create(id); return undefined as unknown as boolean; })],
    ['graphs.create says "yes" as text instead of true', wrap(async (real, id) => ((await real.graphs.create(id)) ? ('true' as unknown as boolean) : false))],
  ];
}

/** Adapters that pass the smoke group but get graph lifecycle wrong. Each must be caught by the lifecycle group. */
function brokenForLifecycle(): Array<[string, () => StorageAdapter]> {
  return [
    ['drop only hides the graph, so a recreated graph has the old data back', () => {
      const real = createMemoryAdapter();
      const hidden = new Set<string>();
      return {
        ...real,
        graphs: {
          create: async (id) => { const wasHidden = hidden.delete(id); const created = await real.graphs.create(id); return created || wasHidden; },
          exists: async (id) => !hidden.has(id) && real.graphs.exists(id),
          drop: async (id) => void hidden.add(id),
          list: async (page) => {
            const r = await real.graphs.list(page);
            return { items: r.items.filter((id) => !hidden.has(id)), nextCursor: r.nextCursor };
          },
        },
      };
    }],
    ...brokenCreates(),
    ['list returns only the first page', () => {
      const real = createMemoryAdapter();
      return {
        ...real,
        graphs: {
          ...real.graphs,
          list: async (page) => ({ items: (await real.graphs.list({ limit: page.limit, cursor: null })).items, nextCursor: null }),
        },
      };
    }],
    ['list is in insertion order, not sorted by id', () => {
      const real = createMemoryAdapter();
      const order: string[] = [];
      return {
        ...real,
        graphs: {
          create: async (id) => { if (!order.includes(id)) order.push(id); return real.graphs.create(id); },
          exists: real.graphs.exists,
          drop: async (id) => { order.splice(order.indexOf(id) >>> 0, order.includes(id) ? 1 : 0); await real.graphs.drop(id); },
          list: async (page) => {
            const start = page.cursor === null ? 0 : Number(page.cursor);
            const next = start + page.limit;
            return { items: order.slice(start, next), nextCursor: next < order.length ? String(next) : null };
          },
        },
      };
    }],
    ['graphs.create throws when the graph already exists', () => {
      const real = createMemoryAdapter();
      return {
        ...real,
        graphs: {
          ...real.graphs,
          create: async (id) => {
            if (await real.graphs.exists(id)) throw new Error('already exists');
            return real.graphs.create(id);
          },
        },
      };
    }],
    ['long graph ids are truncated, so two long ids collide', () => {
      const real = createMemoryAdapter();
      const cut = (id: string) => id.slice(0, 32);
      return {
        ...real,
        graphs: {
          create: (id) => real.graphs.create(cut(id)),
          exists: (id) => real.graphs.exists(cut(id)),
          drop: (id) => real.graphs.drop(cut(id)),
          list: (page) => real.graphs.list(page),
        },
        transaction: (graphId, fn) => real.transaction(cut(graphId), fn),
      };
    }],
    ['node ids are mangled into file-name-safe names', () => {
      const real = createMemoryAdapter();
      const safe = (id: string) => id.replace(/[/\\.]/g, '_').toLowerCase();
      return {
        ...real,
        transaction: (graphId, fn) =>
          real.transaction(graphId, (tx) =>
            fn({
              ...tx,
              getNodes: (p, ids) => tx.getNodes(p, ids.map(safe)),
              putNodes: (nodes) => tx.putNodes(nodes.map((n) => ({ ...n, id: safe(n.id) }))),
              deleteNodes: (p, ids) => tx.deleteNodes(p, ids.map(safe)),
              putEdges: (edges) => tx.putEdges(edges.map((e) => ({ ...e, item: safe(e.item), category: safe(e.category) }))),
              edgesOf: (p, id, page) => tx.edgesOf(p, safe(id), page),
            }),
          ),
      };
    }],
  ];
}

describe('the lifecycle group catches adapters that get graph lifecycle wrong', () => {
  const lifecycle = () => conformanceGroups().find((g) => g.name === 'lifecycle')?.cases ?? [];

  it.each(brokenForLifecycle())('%s', async (_name, makeBroken) => {
    const failed: string[] = [];
    for (const testCase of lifecycle()) {
      try {
        await runCase(testCase, makeBroken);
      } catch {
        failed.push(testCase.name);
      }
    }
    expect(failed.length).toBeGreaterThan(0);
  });

  it.each(brokenCreates())('%s: caught by a creation case specifically', async (_name, makeBroken) => {
    const failed: string[] = [];
    for (const testCase of lifecycle().filter((c) => /graphs\.create|createGraph calls|create the same new graph/.test(c.name))) {
      try {
        await runCase(testCase, makeBroken);
      } catch {
        failed.push(testCase.name);
      }
    }
    expect(failed.length).toBeGreaterThan(0);
  });

  it('passes every lifecycle case on the memory adapter', async () => {
    for (const testCase of lifecycle()) await expect(runCase(testCase, createMemoryAdapter)).resolves.toBeUndefined();
  });

  it('the smoke group alone would miss all of them', async () => {
    const smoke = conformanceGroups().find((g) => g.name === 'smoke')?.cases ?? [];
    for (const [, makeBroken] of brokenForLifecycle()) {
      let failures = 0;
      for (const testCase of smoke) {
        try {
          await runCase(testCase, makeBroken);
        } catch {
          failures += 1;
        }
      }
      expect(failures).toBe(0);
    }
  });
});

/** Adapters whose graphs and basic round trips work, but that break the storage contract the core relies on. */
function brokenForPrimitives(): Array<[string, () => StorageAdapter]> {
  const wrapTx = (patch: (tx: AdapterTx) => Partial<AdapterTx>): StorageAdapter => {
    const real = createMemoryAdapter();
    return { ...real, transaction: (graphId, fn) => real.transaction(graphId, (tx) => fn({ ...tx, ...patch(tx) })) };
  };
  return [
    ['deleteEdges silently does nothing', () => wrapTx(() => ({ deleteEdges: async () => {} }))],
    ['getNodes returns nodes in storage order instead of request order', () =>
      wrapTx((tx) => ({ getNodes: async (p, ids) => (await tx.getNodes(p, [...ids].sort())).reverse() }))],
    ['putNodes merges into the existing record instead of replacing it', () =>
      wrapTx((tx) => ({
        putNodes: async (nodes) => {
          const merged: NodeRecord[] = [];
          for (const n of nodes) {
            const [old] = await tx.getNodes(n.partition, [n.id]);
            merged.push(old?.data === undefined && n.data === undefined ? n : { ...n, data: { ...old?.data, ...n.data } });
          }
          await tx.putNodes(merged);
        },
      }))],
    ['edgesOf is not ordered by the other end\'s id', () =>
      wrapTx((tx) => ({
        edgesOf: async (p, id, page) => {
          const all = await tx.edgesOf(p, id, { limit: 1000, cursor: null });
          return { items: [...all.items].reverse().slice(0, page.limit), nextCursor: null };
        },
      }))],
    ['listNodes ignores direction desc and lists in id order', () =>
      wrapTx((tx) => ({ listNodes: (p, page) => tx.listNodes(p, { limit: page.limit, cursor: page.cursor }) }))],
    ['a desc cursor continues upwards instead of downwards', () =>
      wrapTx((tx) => ({
        listNodes: async (p, page) => {
          if (page.direction !== 'desc' || page.cursor === null) return tx.listNodes(p, page);
          const r = await tx.listNodes(p, { limit: page.limit, cursor: page.cursor, direction: 'asc' });
          return { items: [...r.items].reverse(), nextCursor: r.nextCursor };
        },
      }))],
    ['a desc listing skips the first node after each page edge', () =>
      wrapTx((tx) => ({
        listNodes: async (p, page) => {
          const r = await tx.listNodes(p, page);
          return page.direction === 'desc' && page.cursor !== null ? { items: r.items.slice(1), nextCursor: r.nextCursor } : r;
        },
      }))],
    ['a page that exactly fills the limit still returns a next cursor', () =>
      wrapTx((tx) => ({
        listNodes: async (p, page) => {
          const r = await tx.listNodes(p, page);
          const last = r.items.at(-1);
          return { items: r.items, nextCursor: r.nextCursor ?? (r.items.length === page.limit && last ? 'x' : null) };
        },
      }))],
    ['transactions are not serialised and cannot see their own writes', () => {
      const real = createMemoryAdapter();
      return {
        ...real,
        transaction: async (graphId, fn) => {
          const writes: Array<(tx: AdapterTx) => Promise<void>> = [];
          const read = <T>(f: (tx: AdapterTx) => Promise<T>) => real.transaction(graphId, f);
          const result = await fn({
            getNodes: (p, ids) => read((tx) => tx.getNodes(p, ids)),
            listNodes: (p, page) => read((tx) => tx.listNodes(p, page)),
            edgesOf: (p, id, page) => read((tx) => tx.edgesOf(p, id, page)),
            putNodes: async (nodes) => void writes.push((tx) => tx.putNodes(nodes)),
            deleteNodes: async (p, ids) => void writes.push((tx) => tx.deleteNodes(p, ids)),
            putEdges: async (edges) => void writes.push((tx) => tx.putEdges(edges)),
            deleteEdges: async (keys) => void writes.push((tx) => tx.deleteEdges(keys)),
          });
          await real.transaction(graphId, async (tx) => {
            for (const w of writes) await w(tx);
          });
          return result;
        },
      };
    }],
    ['a transaction on a missing graph quietly creates it', () => {
      const real = createMemoryAdapter();
      return {
        ...real,
        transaction: async (graphId, fn) => {
          await real.graphs.create(graphId);
          return real.transaction(graphId, fn);
        },
      };
    }],
    ['stored node data is the caller\'s own object', () => {
      const real = createMemoryAdapter();
      const kept = new Map<string, NodeRecord>();
      return {
        ...real,
        transaction: (graphId, fn) =>
          real.transaction(graphId, (tx) =>
            fn({
              ...tx,
              putNodes: async (nodes) => {
                for (const n of nodes) kept.set(`${n.partition}:${n.id}`, n);
                await tx.putNodes(nodes);
              },
              getNodes: async (p, ids) => ids.flatMap((id) => (kept.has(`${p}:${id}`) ? [kept.get(`${p}:${id}`) as NodeRecord] : [])),
            }),
          ),
      };
    }],
  ];
}

describe('the primitives group catches adapters that break the storage contract', () => {
  const primitives = () => conformanceGroups().find((g) => g.name === 'primitives')?.cases ?? [];

  it.each(brokenForPrimitives())('%s', async (_name, makeBroken) => {
    const failed: string[] = [];
    for (const testCase of primitives()) {
      try {
        await runCase(testCase, makeBroken);
      } catch {
        failed.push(testCase.name);
      }
    }
    expect(failed.length).toBeGreaterThan(0);
  });

  it('passes every primitives case on the memory adapter', async () => {
    for (const testCase of primitives()) await expect(runCase(testCase, createMemoryAdapter)).resolves.toBeUndefined();
  });
});

/** Adapters that store and list plausibly, but read wrongly. Each must be caught by the reads group. */
function brokenForReads(): Array<[string, () => StorageAdapter]> {
  const wrapTx = (patch: (tx: AdapterTx) => Partial<AdapterTx>): StorageAdapter => {
    const real = createMemoryAdapter();
    return { ...real, transaction: (graphId, fn) => real.transaction(graphId, (tx) => fn({ ...tx, ...patch(tx) })) };
  };
  const everything = async (tx: AdapterTx, p: 'item' | 'category') => (await tx.listNodes(p, { limit: 1_000_000, cursor: null })).items;
  return [
    ['listings come back in the wrong order (each page reversed)', () =>
      wrapTx((tx) => ({
        listNodes: async (p, page) => {
          const r = await tx.listNodes(p, page);
          return { items: [...r.items].reverse(), nextCursor: r.nextCursor };
        },
      }))],
    ['a listing cursor repeats the last row of the page before', () =>
      wrapTx((tx) => ({
        listNodes: async (p, page) => {
          const all = await everything(tx, p);
          const start = page.cursor === null ? 0 : Number(page.cursor);
          const end = Math.min(all.length, start + Math.min(page.limit, 50));
          return { items: all.slice(start, end), nextCursor: end < all.length ? String(end - 1) : null };
        },
      }))],
    ['a read quietly writes a marker node', () =>
      wrapTx((tx) => ({
        listNodes: async (p, page) => {
          const r = await tx.listNodes(p, page);
          await tx.putNodes([{ partition: 'item', id: 'zz-touched-by-a-read' }]);
          return r;
        },
      }))],
    ['edges are never found from an item (subgraphs lose their edges)', () =>
      wrapTx((tx) => ({ edgesOf: async (p, id, page) => (p === 'item' ? { items: [], nextCursor: null } : tx.edgesOf(p, id, page)) }))],
    ['listing one kind of node returns both kinds', () =>
      wrapTx((tx) => ({
        listNodes: async (_p, page) => {
          const merged = [...(await everything(tx, 'item')), ...(await everything(tx, 'category'))];
          return { items: merged.slice(0, page.limit), nextCursor: null };
        },
      }))],
    ['a listing cursor never advances (must fail the suite, not hang it)', () =>
      wrapTx((tx) => ({
        listNodes: async (p, page) => {
          const r = await tx.listNodes(p, { limit: Math.min(page.limit, 50), cursor: null });
          return { items: r.items, nextCursor: r.items.length > 0 ? 'same' : null };
        },
      }))],
  ];
}

describe('the reads group catches adapters that read wrongly', () => {
  const reads = () => conformanceGroups().find((g) => g.name === 'reads')?.cases ?? [];

  it.each(brokenForReads())('%s', async (_name, makeBroken) => {
    const failed: string[] = [];
    for (const testCase of reads()) {
      try {
        await runCase(testCase, makeBroken);
      } catch {
        failed.push(testCase.name);
      }
    }
    expect(failed.length).toBeGreaterThan(0);
  });

  it('passes every reads case on the memory adapter', async () => {
    for (const testCase of reads()) await expect(runCase(testCase, createMemoryAdapter)).resolves.toBeUndefined();
  });
});

describe('the suite catches broken adapters', () => {
  it.each(brokenAdapters())('%s', async (_name, makeBroken) => {
    const failures: string[] = [];
    for (const group of conformanceGroups()) {
      for (const testCase of group.cases) {
        try {
          await runCase(testCase, makeBroken);
        } catch {
          failures.push(testCase.name);
        }
      }
    }
    expect(failures.length).toBeGreaterThan(0);
  });

  it('passes every case on the unbroken memory adapter', async () => {
    for (const group of conformanceGroups()) {
      for (const testCase of group.cases) await expect(runCase(testCase, createMemoryAdapter)).resolves.toBeUndefined();
    }
  });
});
