import { describe, expect, it } from 'vitest';
import { createMemoryAdapter } from './adapters/memory/index.js';
import { query, write } from './endpoints.js';
import { decodeQueryCursor, encodeQueryCursor } from './query-cursor.js';
import { querySchema } from './schema/query.js';

// Newest-first reads (R-027 D16, RB-01): `page.order: "desc"` lists the one fixed order exactly reversed.

const mutation = (ops: unknown[], extra: object = {}) => ({ version: 1, kind: 'mutation', graphId: 'g', ops, ...extra });
const q = (extra: object = {}) => ({ version: 1, graphId: 'g', from: { all: true }, return: { shape: 'ids' }, ...extra });
type Ref = { partition: string; id: string };
const ids = (r: { ok: boolean; value?: unknown }) => {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return (r.value as { ids: Ref[] }).ids.map((n) => `${n.partition[0]}:${n.id}`);
};

async function graph(items: number, categories: number) {
  const adapter = createMemoryAdapter();
  const pad = (n: number) => String(n).padStart(3, '0');
  const ops = [
    ...Array.from({ length: categories }, (_, i) => ({ op: 'upsertNode', partition: 'category', id: `c${pad(i)}` })),
    ...Array.from({ length: items }, (_, i) => ({ op: 'upsertNode', partition: 'item', id: `i${pad(i)}`, data: { n: i } })),
    ...Array.from({ length: items }, (_, i) => ({ op: 'link', item: `i${pad(i)}`, category: `c${pad(i % categories)}` })),
  ];
  expect((await write(adapter, mutation(ops, { createIfMissing: true }))).ok).toBe(true);
  return adapter;
}

async function walk(adapter: ReturnType<typeof createMemoryAdapter>, base: object, limit: number) {
  const seen: string[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < 100; pages++) {
    const r = await query(adapter, { ...base, page: { limit, cursor, order: 'desc' } });
    seen.push(...ids(r));
    cursor = (r as { value: { nextCursor: string | null } }).value.nextCursor;
    if (cursor === null) break;
  }
  return seen;
}

describe('page.order in the schema', () => {
  it('defaults to asc and accepts desc; anything else is refused at page.order', () => {
    expect(querySchema.parse(q()).page.order).toBe('asc');
    expect(querySchema.parse(q({ page: { order: 'desc' } })).page).toEqual({ limit: 50, cursor: null, order: 'desc' });
    const bad = querySchema.safeParse(q({ page: { order: 'newest' } }));
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(['page', 'order']);
  });
});

describe('desc lists the fixed order exactly reversed', () => {
  it('for the whole graph: categories last-to-first, then items last-to-first', async () => {
    const adapter = await graph(4, 2);
    const asc = ids(await query(adapter, q({ page: { limit: 100 } })));
    const desc = ids(await query(adapter, q({ page: { limit: 100, order: 'desc' } })));
    expect(asc).toEqual(['i:i000', 'i:i001', 'i:i002', 'i:i003', 'c:c000', 'c:c001']);
    expect(desc).toEqual([...asc].reverse());
  });

  it('with a partition filter, the newest items first', async () => {
    const adapter = await graph(5, 2);
    expect(ids(await query(adapter, q({ filter: { partition: 'item' }, page: { limit: 3, order: 'desc' } })))).toEqual(['i:i004', 'i:i003', 'i:i002']);
  });

  it('for every shape, and the same nodes as asc', async () => {
    const adapter = await graph(6, 3);
    for (const shape of ['nodes', 'subgraph'] as const) {
      const a = await query(adapter, q({ return: { shape, includeData: true }, page: { limit: 100 } }));
      const d = await query(adapter, q({ return: { shape, includeData: true }, page: { limit: 100, order: 'desc' } }));
      if (!a.ok || !d.ok) throw new Error('query failed');
      const nodesA = (a.value as { nodes: unknown[] }).nodes;
      const nodesD = (d.value as { nodes: unknown[] }).nodes;
      expect(nodesD).toEqual([...nodesA].reverse());
      if (shape === 'subgraph') {
        const edges = (v: unknown) => (v as { edges: Array<{ item: string; category: string }> }).edges.map((e) => `${e.item}>${e.category}`).sort();
        expect(edges(d.value)).toEqual(edges(a.value));
      }
    }
    const count = await query(adapter, q({ return: { shape: 'count' }, page: { order: 'desc' } }));
    expect(count).toEqual({ ok: true, value: { count: 9, truncated: false } });
  });

  it('from named seeds after a walk, reversed too', async () => {
    const adapter = await graph(6, 2);
    const base = { from: { partition: 'category', ids: ['c000'] }, traverse: { depth: 1 } };
    const asc = ids(await query(adapter, q({ ...base, page: { limit: 100 } })));
    const desc = ids(await query(adapter, q({ ...base, page: { limit: 100, order: 'desc' } })));
    expect(asc).toEqual(['i:i000', 'i:i002', 'i:i004', 'c:c000']);
    expect(desc).toEqual([...asc].reverse());
  });
});

describe('paging newest-first', () => {
  it('120 items over 3 pages, each once, in reverse order', async () => {
    const adapter = await graph(120, 4);
    const seen = await walk(adapter, q({ filter: { partition: 'item' } }), 50);
    expect(seen).toHaveLength(120);
    expect(new Set(seen).size).toBe(120);
    expect(seen[0]).toBe('i:i119');
    expect(seen.at(-1)).toBe('i:i000');
  });

  it('is stable under inserts and deletes between pages: nothing after the cursor is skipped or repeated', async () => {
    const adapter = await graph(60, 3);
    const base = q({ filter: { partition: 'item' } });
    const first = await query(adapter, { ...base, page: { limit: 20, cursor: null, order: 'desc' } });
    const firstIds = ids(first);
    expect(firstIds[0]).toBe('i:i059');
    // a newer item (sorts before the cursor in desc) and a deletion of one not yet listed
    expect((await write(adapter, mutation([{ op: 'upsertNode', partition: 'item', id: 'i999' }, { op: 'deleteNode', partition: 'item', id: 'i010' }]))).ok).toBe(true);
    let cursor = (first as { value: { nextCursor: string | null } }).value.nextCursor;
    const rest: string[] = [];
    while (cursor !== null) {
      const r = await query(adapter, { ...base, page: { limit: 20, cursor, order: 'desc' } });
      rest.push(...ids(r));
      cursor = (r as { value: { nextCursor: string | null } }).value.nextCursor;
    }
    expect(rest).not.toContain('i:i999');
    expect(rest).not.toContain('i:i010');
    expect(rest).toEqual(Array.from({ length: 40 }, (_, k) => `i:i${String(39 - k).padStart(3, '0')}`).filter((x) => x !== 'i:i010'));
  });
});

describe('cursors belong to their order', () => {
  it('a cursor made by desc is refused by asc and the other way round, at page.cursor', async () => {
    const adapter = await graph(10, 2);
    const desc = await query(adapter, q({ page: { limit: 3, order: 'desc' } }));
    const asc = await query(adapter, q({ page: { limit: 3 } }));
    const dc = (desc as { value: { nextCursor: string } }).value.nextCursor;
    const ac = (asc as { value: { nextCursor: string } }).value.nextCursor;
    for (const [cursor, order] of [[dc, 'asc'], [ac, 'desc']] as const) {
      const r = await query(adapter, q({ page: { limit: 3, cursor, order } }));
      expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', path: ['page', 'cursor'] } });
    }
  });

  it('an asc cursor is byte for byte what it was before desc existed', () => {
    const cursor = encodeQueryCursor('0123456789abcdef', { partition: 'item', id: 'x' });
    const body = Buffer.from(cursor, 'base64url').toString('utf8').slice(9);
    expect(JSON.parse(body)).toEqual({ v: 1, q: '0123456789abcdef', p: 'item', id: 'x' });
    expect(decodeQueryCursor(cursor, '0123456789abcdef').ok).toBe(true);
    expect(decodeQueryCursor(encodeQueryCursor('0123456789abcdef', { partition: 'item', id: 'x' }, 'desc'), '0123456789abcdef', 'desc').ok).toBe(true);
  });
});
