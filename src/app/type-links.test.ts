import { describe, expect, it } from 'vitest';
import { query, type Mutation, type Op } from '../graph_store/index.js';
import { category, link, reply, setup } from './controller-fixture.test-util.js';
import { isTypeOp, withTypeLinks } from './type-links.js';

// R-031 D21, TY-09: trusted code links each fact to the index of its type, and each open one to the open index, in the same write.
const mutation = (ops: unknown[]): Mutation => ({ version: 1, kind: 'mutation', graphId: 'notes', ops }) as unknown as Mutation;
const fact = (id: string, data: Record<string, unknown> = {}): Op => ({ op: 'upsertNode', partition: 'item', id, mode: 'merge', data: { title: id, summary: id, ...data } }) as Op;

describe('withTypeLinks', () => {
  it('links each fact to its type, open ones to the open index too, with each category made once before the links', () => {
    const out = withTypeLinks(mutation([fact('a', { type: 'task' }), fact('b', { type: 'task' }), fact('c', { type: 'event' }), fact('d')]));
    expect(out.ops.slice(4)).toEqual([
      { op: 'upsertNode', partition: 'category', id: 'fact-type-event', mode: 'merge', data: { name: 'Events' } },
      { op: 'upsertNode', partition: 'category', id: 'fact-type-open', mode: 'merge', data: { name: 'Open' } },
      { op: 'upsertNode', partition: 'category', id: 'fact-type-task', mode: 'merge', data: { name: 'Tasks' } },
      ...[['a', 'task'], ['a', 'open'], ['b', 'task'], ['b', 'open'], ['c', 'event']].map(([item, type]) => ({ op: 'link', item, category: `fact-type-${type}`, ensureNodes: false })),
    ]);
  });
  it('leaves notes and superseded marks alone, and takes a replaced fact out of the open index', () => {
    const plain = mutation([fact('a'), fact('old', { type: 'task', state: 'superseded', supersededBy: 'a' })]);
    expect(withTypeLinks(plain)).toBe(plain);
    expect(withTypeLinks(plain, ['old']).ops.slice(2)).toEqual([{ op: 'unlink', item: 'old', category: 'fact-type-open' }]);
  });
  it('isTypeOp tells the system index apart', () => {
    for (const op of [{ op: 'link', item: 'a', category: 'fact-type-task' }, { op: 'unlink', item: 'a', category: 'fact-type-open' }, { op: 'upsertNode', partition: 'category', id: 'fact-type-task' }]) expect(isTypeOp(op)).toBe(true);
    for (const op of [null, { op: 'link', item: 'a', category: 'toilets' }, { op: 'upsertNode', partition: 'item', id: 'fact-type-task' }, { op: 'deleteNode', id: 'fact-type-task' }]) expect(isTypeOp(op)).toBe(false);
  });
});

const TOILETS = { id: 'old', data: { title: 'Toilets', summary: 'Toilets need to be resolved.', key: 'toilets / need', type: 'task' } };
const EXISTING: Op[] = [category('toilets', 'Toilets'), category('fact-type-task', 'Tasks'), category('fact-type-open', 'Open'), fact(TOILETS.id, TOILETS.data), link('old', 'toilets'), link('old', 'fact-type-task'), link('old', 'fact-type-open')];
const REPLACE = (data: Record<string, unknown>) => reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Toilets', summary: 'Six toilets are needed, not ordered yet.', key: 'toilets / need', ...data } }, { op: 'link', item: 'note-1', category: 'toilets' }], replaces: [1] });

async function edgesOf(s: Awaited<ReturnType<typeof setup>>): Promise<string[]> {
  const r = await query(s.inner, { version: 1, graphId: 'notes', from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000 } });
  if (!r.ok) throw new Error(r.error.message);
  return (r.value as unknown as { edges: Array<{ item: string; category: string }> }).edges.map((e) => `${e.item}>${e.category}`).sort();
}

describe('propose and approve', () => {
  it('writes the index links with the fact, and the summary never lists them', async () => {
    const s = await setup({ existing: [category('money', 'Money')], script: [reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Subs', summary: 'Subs are £45, please pay.', type: 'payment', open: true } }, { op: 'link', item: 'note-1', category: 'money' }] })] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Subs are £45, please pay.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.summary).toMatchObject({ newCategories: [], newLinks: [{ item: 'note-1', category: 'money' }], problems: [], notes: [] });
    expect(r.value.text).not.toContain('fact-type');
    expect(await edgesOf(s)).toEqual([]); // nothing is written before approval
    expect((await s.controller.approve(r.value.id)).ok).toBe(true);
    expect(await edgesOf(s)).toEqual(['note-1>fact-type-open', 'note-1>fact-type-payment', 'note-1>money']);
  });

  it('a replaced open fact leaves the open index and keeps its type; the new one is open in its place', async () => {
    const s = await setup({ existing: EXISTING, script: [REPLACE({ type: 'task' })] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Six toilets are needed, not ordered yet.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.summary).toMatchObject({ removed: [{ id: 'old' }], problems: [], newCategories: [], updatedCategories: [] });
    expect((await s.controller.approve(r.value.id)).ok).toBe(true);
    expect(await edgesOf(s)).toEqual(['note-1>fact-type-open', 'note-1>fact-type-task', 'note-1>toilets', 'old>fact-type-task', 'old>toilets']);
  });

  it('when the current fact is kept, it stays in the open index', async () => {
    const confirmed = EXISTING.map((op) => (op.op === 'upsertNode' && op.id === 'old' ? fact('old', { ...TOILETS.data, confirmed: true }) : op));
    const s = await setup({ existing: confirmed, script: [REPLACE({ type: 'task' }), REPLACE({ type: 'task' })] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Six toilets are needed, not ordered yet.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.conflicts).toHaveLength(1);
    expect(r.value.mutation.ops.filter((op) => op.op === 'unlink')).toEqual([]);
    expect(r.value.summary.problems).toEqual([]);
    expect((await s.controller.approve(r.value.id)).ok).toBe(true);
    expect(await edgesOf(s)).toEqual(['old>fact-type-open', 'old>fact-type-task', 'old>toilets']);
  });

  it('and choosing the new one takes it out', async () => {
    const confirmed = EXISTING.map((op) => (op.op === 'upsertNode' && op.id === 'old' ? fact('old', { ...TOILETS.data, confirmed: true }) : op));
    const s = await setup({ existing: confirmed, script: [REPLACE({})] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Six toilets are needed, not ordered yet.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect((await s.controller.approve(r.value.id, [{ conflict: 1, use: 'new' }])).ok).toBe(true);
    expect(await edgesOf(s)).toEqual(['note-1>toilets', 'old>fact-type-task', 'old>toilets']);
  });

  it('a fact deleted since the preview is not brought back by leaving the index', async () => {
    // another fact keeps the subject's category, which an empty one would lose with the deletion
    const s = await setup({ existing: [...EXISTING, fact('other'), link('other', 'toilets')], script: [REPLACE({ type: 'task' })] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Six toilets are needed, not ordered yet.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect((await s.controller.remove('notes', 'old')).ok).toBe(true);
    expect((await s.controller.approve(r.value.id)).ok).toBe(true);
    expect((await edgesOf(s)).filter((e) => e.startsWith('old'))).toEqual([]);
  });
});
