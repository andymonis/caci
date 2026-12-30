import { describe, expect, it } from 'vitest';
import { query } from '../graph_store/index.js';
import { createDemoModelClient, type ModelClient } from '../llm/index.js';
import { createMemoryLedgerStore } from '../ledger/index.js';
import { world } from './controller.test-util.js';

// R-031 TY-09: the index categories of types are hidden everywhere the month ones are (see dated-facts.test.ts for those).
const must = <T>(r: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!r.ok) throw new Error(`expected success: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
/** The demo model, but every fact it files is a task. */
function allTasks(): ModelClient {
  const demo = createDemoModelClient();
  return {
    async complete(request) {
      const r = await demo.complete(request);
      if (!r.ok || r.value.output.kind !== 'json' || request.meta?.capability !== 'categorise') return r;
      const value = structuredClone(r.value.output.value) as { ops: Array<{ partition?: string; data?: Record<string, unknown> }> };
      for (const op of value.ops) if (op.partition === 'item') op.data = { ...op.data, type: 'task' };
      return { ok: true, value: { ...r.value, output: { kind: 'json', value: value as never } } };
    },
  };
}
async function filed() {
  const ledger = createMemoryLedgerStore();
  const w = await world({ people: ['ann'], ledger, client: allTasks() });
  const made = must(await w.caci.propose(w.tokens.ann, { text: 'Toilets need to be resolved.' }));
  must(await w.caci.approve(w.tokens.ann, made.id));
  const read = await query(w.graphs, { version: 1, graphId: w.graphIds.ann as string, from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000 } });
  if (!read.ok) throw new Error(read.error.message);
  const g = read.value as unknown as { nodes: Array<{ partition: string; id: string; data?: Record<string, unknown> }>; edges: Array<{ item: string; category: string }> };
  return { w, made, g, id: g.nodes.find((n) => n.partition === 'item')?.id as string };
}

describe('the index of types is written and hidden', () => {
  it('the preview shows none of it, and approving writes it', async () => {
    const { made, g } = await filed();
    expect(JSON.stringify([made.operations, made.summary, made.text])).not.toContain('fact-type');
    expect(g.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['fact-type-open', 'fact-type-task']));
    expect(g.edges.filter((e) => e.category.startsWith('fact-type-'))).toHaveLength(2);
  });

  it('browse lists and counts none of it, asking for one is not found, and a fact is not shown in one', async () => {
    const { w, g, id } = await filed();
    const listed = must(await w.caci.categories(w.tokens.ann));
    expect(listed.items.length).toBeGreaterThan(0);
    expect(listed.items.some((c) => c.id.startsWith('fact-type-'))).toBe(false);
    expect(must(await w.caci.summary(w.tokens.ann)).categoryCount).toBe(g.nodes.filter((n) => n.partition === 'category' && !n.id.startsWith('fact-type-')).length);
    const one = await w.caci.categoryItems(w.tokens.ann, 'fact-type-task');
    expect(!one.ok && one.error.source === 'caci' && one.error.error.code).toBe('NOT_FOUND');
    const detail = must(await w.caci.item(w.tokens.ann, id));
    expect(detail.categories.length).toBeGreaterThan(0);
    expect(detail.categories.some((c) => c.id.startsWith('fact-type-'))).toBe(false);
  });

  it('neither filing nor an answer is told of it, even when the words match its name', async () => {
    const { w } = await filed();
    must(await w.caci.propose(w.tokens.ann, { text: 'Open tasks for the ride.' }));
    must(await w.caci.status(w.tokens.ann, { text: 'Which tasks are open?' }));
    const sent = w.modelCalls.slice(-2).map((m) => m.messages.map((x) => x.content).join('\n'));
    for (const text of sent) {
      expect(text).not.toContain('fact-type-');
      expect(text).not.toMatch(/filed under[^\n]*(Tasks|Open)/);
    }
  });

  it('deleting the last fact of a type leaves no index behind and no word of it in the change log', async () => {
    const { w, id } = await filed();
    must(await w.caci.resolveFact(w.tokens.ann, { id, verb: 'clear' }));
    const left = await query(w.graphs, { version: 1, graphId: w.graphIds.ann as string, from: { all: true }, return: { shape: 'nodes', includeData: false }, page: { limit: 100 } });
    expect(left.ok && 'nodes' in left.value && left.value.nodes.map((n) => n.id)).toEqual([]);
    const log = must(await w.caci.ledger(w.tokens.ann));
    expect(log.items.some((e) => String(e.subject).startsWith('fact-type-'))).toBe(false);
    expect(log.items.some((e) => e.action === 'removed' && e.kind === 'item')).toBe(true);
  });
});
