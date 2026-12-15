import { describe, expect, it } from 'vitest';
import { readCandidates } from '../app/index.js';
import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';
import type { AdapterTx, StorageAdapter } from '../graph_store/index.js';
import { write } from '../graph_store/index.js';
import { WHOLE } from '../scopes/index.js';
import type { ResolvedScope } from '../scopes/index.js';
import { createStatusContext } from './status-context.js';

// Bounded, newest-first readers (R-027 D17, RB-02, RB-AC-06): past 2,000 facts in one brain the newest still reach an answer
// and a filing's candidates, and no reader lists every fact of the brain.

const SIZE = 2_500;
const BASE = Date.UTC(2026, 0, 1);
/** An id like the product's: the time it was made, so id order is creation order. */
const idAt = (i: number) => `note-${(BASE + i * 60_000).toString(36).padStart(9, '0')}-00-aaaaaa`;

async function bigBrain(size = SIZE): Promise<{ adapter: StorageAdapter; newest: string }> {
  const adapter = createMemoryAdapter();
  const ops: unknown[] = [{ op: 'upsertNode', partition: 'category', id: 'chores', data: { name: 'Chores' } }];
  for (let i = 0; i < size; i++) {
    const summary = i === size - 1 ? 'The Hydra Ride start is 9am from Riverside Park.' : `Put out the bins, week ${i}.`;
    ops.push({ op: 'upsertNode', partition: 'item', id: idAt(i), data: { title: i === size - 1 ? 'Hydra Ride: start' : `Bins ${i}`, summary, key: i === size - 1 ? 'hydra ride / start time' : `bins / week ${i}` } });
    ops.push({ op: 'link', item: idAt(i), category: 'chores' });
  }
  for (let at = 0; at < ops.length; at += 1000) {
    const r = await write(adapter, { version: 1, kind: 'mutation', graphId: 'g', createIfMissing: true, ops: ops.slice(at, at + 1000) });
    if (!r.ok) throw new Error(r.error.message);
  }
  return { adapter, newest: idAt(size - 1) };
}

/**
 * Collects the distinct facts any listing hands back, to show no reader covers the whole brain. (A query that asks for its
 * next page walks the listing from the top again, so the same records can be handed back more than once; that cost depends on
 * how far down the reader goes, not on the size of the brain.)
 */
function counting(adapter: StorageAdapter) {
  const listed = new Set<string>();
  const wrapped: StorageAdapter = {
    ...adapter,
    transaction: (graphId, fn) =>
      adapter.transaction(graphId, (tx: AdapterTx) =>
        fn({
          ...tx,
          listNodes: async (p, page) => {
            const r = await tx.listNodes(p, page);
            if (p === 'item') for (const n of r.items) listed.add(n.id);
            return r;
          },
        }),
      ),
  };
  return { adapter: wrapped, listed: () => listed.size };
}

const scope = (graphId: string): ResolvedScope => ({ scope: { kind: 'personal' }, graphId, provenance: { kind: 'personal' }, ...WHOLE }) as unknown as ResolvedScope;

describe('bounded newest-first readers (R-027 D17)', () => {
  it('on a brain of 2,500 facts the newest fact is in the status context (RB-02)', async () => {
    const { adapter, newest } = await bigBrain();
    const r = await createStatusContext(adapter).read([scope('g')], BASE + SIZE * 60_000);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.ids).toContain(newest);
    expect(r.value.entries.some((e) => e.text.includes('Hydra Ride'))).toBe(true);
  });

  it('on a brain of 2,500 facts the newest fact is a filing candidate (RB-AC-06)', async () => {
    const { adapter, newest } = await bigBrain();
    const r = await readCandidates(adapter, 'g', 'Hydra Ride start is now 9:30am');
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.map((c) => c.id)).toContain(newest);
  });

  it('on a brain of 5,000 facts neither reader lists more than its cap and one page of look-ahead, so not the whole brain', async () => {
    // caps of 2,000 facts each; the executor reads the adapter in pages of 1,000, and one more page tells it whether more follow
    const { adapter, newest } = await bigBrain(5_000);
    const forContext = counting(adapter);
    const context = await createStatusContext(forContext.adapter).read([scope('g')], BASE + 5_000 * 60_000);
    if (!context.ok) throw new Error(JSON.stringify(context.error));
    expect(context.value.ids).toContain(newest);
    expect(forContext.listed()).toBeLessThanOrEqual(3_000);
    const forCandidates = counting(adapter);
    const candidates = await readCandidates(forCandidates.adapter, 'g', 'Hydra Ride start is now 9:30am');
    if (!candidates.ok) throw new Error(JSON.stringify(candidates.error));
    expect(candidates.value.map((c) => c.id)).toContain(newest);
    expect(forCandidates.listed()).toBeLessThanOrEqual(3_000);
  });
});
