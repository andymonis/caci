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

describe('correcting a type while approving (R-031 D16)', () => {
  const NOTE = 'The quiz is on 12 March 2027. It starts at 7pm.';
  async function proposed() {
    const w = await world({ people: ['ann', 'bob'] });
    const made = must(await w.caci.propose(w.tokens.ann, { text: NOTE }));
    const graph = async () => {
      const r = await query(w.graphs, { version: 1, graphId: w.graphIds.ann as string, from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000 } });
      if (!r.ok) throw new Error(r.error.message);
      return r.value as unknown as { nodes: Array<{ partition: string; id: string; data?: Record<string, unknown> }>; edges: Array<{ item: string; category: string }> };
    };
    return { w, made, graph };
  }

  it('the preview numbers the facts with their types, and the approval may change one', async () => {
    const { w, made, graph } = await proposed();
    expect(made.types).toEqual([
      { fact: 1, title: 'The quiz is on 12 March 2027.', summary: 'The quiz is on 12 March 2027.', type: 'event' },
      { fact: 2, title: 'It starts at 7pm.', summary: 'It starts at 7pm.', type: 'note' },
    ]);
    const done = must(await w.caci.approve(w.tokens.ann, made.id, { types: [{ fact: 2, type: 'payment', open: true }] }));
    expect(done.summary.facts.map((f) => [f.type, f.open])).toEqual([['event', undefined], ['payment', true]]);
    const g = await graph();
    expect(g.nodes.filter((n) => n.partition === 'item').map((n) => n.data?.['type'])).toEqual(['event', 'payment']);
    expect(g.edges.filter((e) => e.category.startsWith('fact-type-')).map((e) => e.category).sort()).toEqual(['fact-type-event', 'fact-type-open', 'fact-type-payment']);
  });

  it('anything not on the list is refused by name, nothing is written, and the note still waits', async () => {
    const { w, made, graph } = await proposed();
    const before = (await graph()).nodes.length;
    for (const [types, message] of [
      ['task', 'types must be a list'], [[1], 'each must be { fact, type }'], [[{ fact: 1, type: 'reminder' }], 'type must be one of note, task, question, event, payment'], [[{ fact: 9, type: 'task' }], 'fact must be a number from 1 to 2'],
      [[{ fact: '1', type: 'task' }], 'fact must be the number of a fact'], [[{ fact: 1, type: 'task' }, { fact: 1, type: 'note' }], 'fact 1 is given more than once'],
      [[{ fact: 1, type: 'task', open: true }], 'open may only be true, and only for a payment'], [[{ fact: 1, type: 'payment', open: false }], 'open may only be true'], [[{ fact: 1, type: 'task', state: 'closed' }], 'unknown field "state"'],
      [Array.from({ length: 21 }, (_, i) => ({ fact: i + 1, type: 'task' })), 'at most 20'],
    ] as const) {
      const r = await w.caci.approve(w.tokens.ann, made.id, { types });
      expect(!r.ok && r.error.source === 'caci' && [r.error.error.code, r.error.error.field, r.error.error.message.includes(message)], message).toEqual(['INVALID_INPUT', 'types', true]);
    }
    expect((await graph()).nodes.length).toBe(before);
    expect(must(await w.caci.get(w.tokens.ann, made.id)).types).toEqual(made.types);
    const other = await w.caci.approve(w.tokens.bob, made.id, { types: [{ fact: 1, type: 'task' }] });
    expect(!other.ok && other.error.source === 'caci' && other.error.error.code).toBe('NOT_FOUND');
    expect((await w.caci.approve(w.tokens.ann, made.id)).ok).toBe(true);
  });

  it('goes with who a fact is for: both hold when they are changed together', async () => {
    const w = await world({ people: ['ann', 'bob'] });
    const circleId = await w.circle(1, 'ann', [['bob', 'member']], 'individual');
    const made = must(await w.caci.propose(w.tokens.ann, { text: NOTE, scope: { kind: 'circle', circleId } }));
    const done = must(await w.caci.approve(w.tokens.ann, made.id, { types: [{ fact: 1, type: 'task' }], audiences: [{ fact: 1, audience: 'organisers' }] }));
    expect(done.summary.facts[0]?.type).toBe('task');
  });
});
