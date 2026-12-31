import { describe, expect, it } from 'vitest';
import { query, type Mutation, type Op } from '../graph_store/index.js';
import { category, link, reply, setup } from './controller-fixture.test-util.js';
import { isTypeOp, typesOf, withTypeLinks } from './type-links.js';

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
    const s = await setup({ existing: confirmed, script: [REPLACE({ type: 'task' })] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Six toilets are needed, not ordered yet.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect((await s.controller.approve(r.value.id, [{ conflict: 1, use: 'new' }])).ok).toBe(true);
    expect(await edgesOf(s)).toEqual(['note-1>fact-type-open', 'note-1>fact-type-task', 'note-1>toilets', 'old>fact-type-task', 'old>toilets']);
  });

  it('one replaced by a fact that is not open is closed, not made history: no conflict, and it can be left open (R-031 D15)', async () => {
    const confirmed = EXISTING.map((op) => (op.op === 'upsertNode' && op.id === 'old' ? fact('old', { ...TOILETS.data, confirmed: true }) : op));
    for (const leaveOpen of [[], [1]]) {
      const s = await setup({ existing: confirmed, script: [REPLACE({})] });
      const r = await s.controller.propose('notes', { kind: 'text', text: 'Bogs-are-us are providing the toilets.' });
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      expect([r.value.conflicts, r.value.summary.removed, r.value.closes?.map((c) => [c.id, c.by])]).toEqual([undefined, [], [['old', ['note-1']]]]);
      expect((await s.controller.approve(r.value.id, [], leaveOpen)).ok).toBe(true);
      expect(await edgesOf(s)).toEqual(['note-1>toilets', ...(leaveOpen.length === 0 ? [] : ['old>fact-type-open']), 'old>fact-type-task', 'old>toilets']);
    }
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

describe('correcting a type before approval (R-031 D16)', () => {
  const NOTE = { kind: 'text', text: 'The quiz is on 12 March. Tickets are £5.' };
  const QUIZ = reply({ ops: [
    { op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Quiz day', summary: 'The quiz is on 12 March.', type: 'event' } },
    { op: 'upsertNode', partition: 'item', id: 'note-1-2', data: { title: 'Tickets', summary: 'Tickets are £5.' } },
    { op: 'link', item: 'note-1', category: 'quiz' }, { op: 'link', item: 'note-1-2', category: 'quiz' },
  ] });
  const made = async () => {
    const s = await setup({ existing: [category('quiz', 'Quiz')], script: [QUIZ] });
    const r = await s.controller.propose('notes', NOTE);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return { s, p: r.value };
  };

  it('the preview carries each fact\'s type, in order, a note included', async () => {
    const { p } = await made();
    expect(p.types).toEqual([{ item: 'note-1', type: 'event' }, { item: 'note-1-2', type: 'note' }]);
    expect(p.summary.facts.map((f) => f.type)).toEqual(['event', undefined]);
    expect(p.text).toContain('Types:\n  - Quiz day: event');
    expect(p.text).not.toContain('Tickets: note');
  });

  it('a corrected type is what is written, with its index links; the rest stays, and no model is asked', async () => {
    const { s, p } = await made();
    const r = await s.controller.reviseTypes(p.id, [{ item: 'note-1-2', type: 'payment', open: true }]);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.types).toEqual([{ item: 'note-1', type: 'event' }, { item: 'note-1-2', type: 'payment', open: true }]);
    expect(r.value).toMatchObject({ id: p.id, createdAt: p.createdAt, expiresAt: p.expiresAt });
    expect(r.value.text).toContain('Tickets: payment, to be paid');
    expect(s.client.requests).toHaveLength(1);
    expect(await edgesOf(s)).toEqual([]);
    expect((await s.controller.approve(p.id)).ok).toBe(true);
    expect(await edgesOf(s)).toEqual(['note-1-2>fact-type-open', 'note-1-2>fact-type-payment', 'note-1-2>quiz', 'note-1>fact-type-event', 'note-1>quiz']);
  });

  it('a fact made a note loses its type and its index, and a second correction starts from the first', async () => {
    const { s, p } = await made();
    expect((await s.controller.reviseTypes(p.id, [{ item: 'note-1-2', type: 'payment' }])).ok).toBe(true);
    const r = await s.controller.reviseTypes(p.id, [{ item: 'note-1', type: 'note' }]);
    expect(r.ok && r.value.types).toEqual([{ item: 'note-1', type: 'note' }, { item: 'note-1-2', type: 'payment' }]);
    expect(r.ok && r.value.text).toContain('Tickets: payment, already paid');
    expect((await s.controller.approve(p.id)).ok).toBe(true);
    expect(await edgesOf(s)).toEqual(['note-1-2>fact-type-payment', 'note-1-2>quiz', 'note-1>quiz']);
    const data = await query(s.inner, { version: 1, graphId: 'notes', from: { partition: 'item', ids: ['note-1'] }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } });
    expect(data.ok && 'nodes' in data.value && data.value.nodes[0]?.data).toEqual({ title: 'Quiz day', summary: 'The quiz is on 12 March.' });
  });

  it('refuses a fact or a type that is not there, or open on anything but a payment, and changes nothing', async () => {
    const { s, p } = await made();
    for (const bad of [{ item: 'note-9', type: 'task' }, { item: 'note-1', type: 'reminder' }, { item: 'note-1', type: 'task', open: true }, { item: 'note-1', type: 'payment', open: false }]) {
      const r = await s.controller.reviseTypes(p.id, [bad as never]);
      expect(!r.ok && r.error.source === 'app' && r.error.error.code, JSON.stringify(bad)).toBe('INVALID_INPUT');
    }
    expect(s.controller.get(p.id)).toBe(p);
    const gone = await s.controller.reviseTypes('nope', []);
    expect(!gone.ok && gone.error.source === 'app' && gone.error.error.code).toBe('PROPOSAL_NOT_FOUND');
  });
});

describe('correcting the type of a filed fact (R-031 D16)', () => {
  const dataOf = async (s: Awaited<ReturnType<typeof setup>>, id: string) => {
    const r = await query(s.inner, { version: 1, graphId: 'notes', from: { partition: 'item', ids: [id] }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } });
    return r.ok && 'nodes' in r.value ? r.value.nodes[0]?.data : undefined;
  };
  it('moves the index links with the type in one write, and leaves the rest of the fact alone', async () => {
    const s = await setup({ existing: EXISTING });
    const r = await s.controller.retype('notes', 'old', { type: 'payment', open: true });
    expect(r).toEqual({ ok: true, value: { item: { id: 'old', title: 'Toilets', summary: 'Toilets need to be resolved.' }, changed: true, from: { type: 'task' }, to: { type: 'payment', open: true } } });
    expect(await edgesOf(s)).toEqual(['old>fact-type-open', 'old>fact-type-payment', 'old>toilets']);
    expect(await dataOf(s, 'old')).toEqual({ ...TOILETS.data, type: 'payment', open: true });
    expect((await s.controller.retype('notes', 'old', { type: 'payment' })).ok).toBe(true); // paid after all: no longer open
    expect(await edgesOf(s)).toEqual(['old>fact-type-payment', 'old>toilets']);
    expect((await s.controller.retype('notes', 'old', { type: 'note' })).ok).toBe(true);
    expect(await edgesOf(s)).toEqual(['old>toilets']);
    expect(typesOf(mutation([fact('old', (await dataOf(s, 'old')) as never)]))).toEqual([{ item: 'old', type: 'note' }]);
  });
  it('an old fact with no type can be given one, and joins its lists', async () => {
    const s = await setup({ existing: [category('toilets'), fact('plain'), link('plain', 'toilets')] });
    expect(await s.controller.retype('notes', 'plain', { type: 'task' })).toMatchObject({ ok: true, value: { changed: true, from: { type: 'note' }, to: { type: 'task' } } });
    expect(await edgesOf(s)).toEqual(['plain>fact-type-open', 'plain>fact-type-task', 'plain>toilets']);
  });
  it('the type it has already changes nothing; a made-up fact and an earlier version are not there; a bad type is refused', async () => {
    const s = await setup({ existing: [...EXISTING, fact('history', { type: 'task', state: 'superseded', supersededBy: 'old' }), link('history', 'toilets')] });
    const before = await edgesOf(s);
    expect(await s.controller.retype('notes', 'old', { type: 'task' })).toMatchObject({ ok: true, value: { changed: false } });
    for (const id of ['nope', 'history']) expect(await s.controller.retype('notes', id, { type: 'event' })).toEqual({ ok: true, value: null });
    for (const bad of [{ type: 'reminder' }, { type: 'task', open: true }]) expect((await s.controller.retype('notes', 'old', bad as never)).ok).toBe(false);
    expect(await edgesOf(s)).toEqual(before);
    expect(await dataOf(s, 'nope')).toBeUndefined();
  });
});
