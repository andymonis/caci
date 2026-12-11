import { describe, expect, it } from 'vitest';
import { query, type Mutation, type Op } from '../graph_store/index.js';
import { reply, setup } from './controller-fixture.test-util.js';
import { describeSummary } from './summary.js';
import { isMonthOp, withMonthLinks } from './month-links.js';

// R-028 D1, D7, D11, D12: trusted code links each dated fact to its months, in the same write, and the person sees the date.
const mutation = (ops: unknown[]): Mutation => ({ version: 1, kind: 'mutation', graphId: 'notes', ops }) as unknown as Mutation;
const fact = (id: string, data: Record<string, unknown>) => ({ op: 'upsertNode', partition: 'item', id, mode: 'merge', data: { title: id, summary: id, ...data } });

describe('withMonthLinks', () => {
  it('links a dated fact to its month and makes the month category, named, before the links', () => {
    const out = withMonthLinks(mutation([fact('a', { when: '2027-06-06' }), fact('b', {})]));
    expect(out.ops.slice(2)).toEqual([
      { op: 'upsertNode', partition: 'category', id: 'when-2027-06', mode: 'merge', data: { name: 'June 2027' } },
      { op: 'link', item: 'a', category: 'when-2027-06', ensureNodes: false },
    ]);
  });
  it('a range touches every month it covers; two facts share a month category once', () => {
    const out = withMonthLinks(mutation([fact('a', { when: '2027-11-28', until: '2028-01-03' }), fact('b', { when: '2027-12' })]));
    expect(out.ops.filter((o) => o.op === 'upsertNode' && o.partition === 'category').map((o) => (o as { id: string }).id)).toEqual(['when-2027-11', 'when-2027-12', 'when-2028-01']);
    expect(out.ops.filter((o) => o.op === 'link').map((o) => `${(o as { item: string }).item}>${(o as { category: string }).category}`)).toEqual(['a>when-2027-11', 'a>when-2027-12', 'a>when-2028-01', 'b>when-2027-12']);
  });
  it('a fact with no date, a bad date or a superseded mark gets none, and the mutation is returned as it was', () => {
    const m = mutation([fact('a', {}), fact('b', { when: 'June' }), { op: 'upsertNode', partition: 'item', id: 'old', mode: 'merge', data: { state: 'superseded', supersededBy: 'a', supersededAt: 1, when: '2027-06-06' } }]);
    expect(withMonthLinks(m)).toBe(m);
  });
  it('isMonthOp tells the system index apart from the model\'s own operations', () => {
    expect(isMonthOp({ op: 'link', item: 'a', category: 'when-2027-06' })).toBe(true);
    expect(isMonthOp({ op: 'upsertNode', partition: 'category', id: 'when-2027-06' })).toBe(true);
    expect(isMonthOp({ op: 'link', item: 'a', category: 'dentist' })).toBe(false);
    expect(isMonthOp({ op: 'upsertNode', partition: 'item', id: 'when-2027-06' })).toBe(false);
    expect(isMonthOp(null)).toBe(false);
  });
});

const BILL = reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Water bill', summary: 'Water bill of £86 is due by 1 February.', key: 'water bill / due', when: '2027-02-01', due: true } }, { op: 'upsertNode', partition: 'category', id: 'bills', data: { name: 'Bills' } }, { op: 'link', item: 'note-1', category: 'bills' }] });

async function graphOf(s: Awaited<ReturnType<typeof setup>>) {
  const r = await query(s.inner, { version: 1, graphId: 'notes', from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000 } });
  if (!r.ok) throw new Error(r.error.message);
  return r.value as { nodes: Array<{ partition: string; id: string; data?: Record<string, unknown> }>; edges: Array<{ item: string; category: string }> };
}

describe('propose and approve with a dated fact (R-028 D7, D12)', () => {
  it('the proposal links the fact to its month, the summary shows the date and never the month category, and approve writes both', async () => {
    const s = await setup({ script: [BILL] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Water bill of £86 is due by 1 February.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.mutation.ops.filter(isMonthOp)).toHaveLength(2);
    expect(r.value.summary.facts).toEqual([{ id: 'note-1', title: 'Water bill', summary: 'Water bill of £86 is due by 1 February.', date: '1 Feb 2027 (due)' }]);
    expect(r.value.summary.newCategories).toEqual(['bills']);
    expect(r.value.summary.newLinks).toEqual([{ item: 'note-1', category: 'bills' }]);
    expect(r.value.summary.problems).toEqual([]);
    expect(r.value.text).toContain('Dates:\n  - Water bill: 1 Feb 2027 (due)');
    expect(r.value.text).not.toContain('when-2027-02');
    expect((await s.controller.approve(r.value.id)).ok).toBe(true);
    const g = await graphOf(s);
    expect(g.nodes.find((n) => n.id === 'when-2027-02')?.data).toEqual({ name: 'February 2027' });
    expect(g.edges).toContainEqual(expect.objectContaining({ item: 'note-1', category: 'when-2027-02' }));
  });

  it('a second fact in the same month reuses its category and keeps its data; a replaced fact keeps its own month link', async () => {
    const existing: Op[] = [
      { op: 'upsertNode', partition: 'category', id: 'bills', mode: 'merge', data: { name: 'Bills' } },
      { op: 'upsertNode', partition: 'category', id: 'when-2027-02', mode: 'merge', data: { name: 'February 2027' } },
      { op: 'upsertNode', partition: 'item', id: 'old-bill', mode: 'merge', data: { title: 'Water bill', summary: 'Water bill of £80 is due by 1 February.', key: 'water bill / due', when: '2027-02-01', due: true } },
      { op: 'link', item: 'old-bill', category: 'bills', ensureNodes: false },
      { op: 'link', item: 'old-bill', category: 'when-2027-02', ensureNodes: false },
    ];
    const change = reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Water bill', summary: 'Water bill of £86 is due by 8 February.', key: 'water bill / due', when: '2027-02-08', due: true } }, { op: 'link', item: 'note-1', category: 'bills' }], replaces: [1] });
    const s = await setup({ existing, script: [change] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Water bill of £86 is due by 8 February.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.summary.removed.map((x) => x.id)).toEqual(['old-bill']);
    expect(r.value.summary.reusedCategories).toEqual(['bills']);
    expect(r.value.summary.updatedCategories).toEqual([]);
    expect((await s.controller.approve(r.value.id)).ok).toBe(true);
    const g = await graphOf(s);
    expect(g.edges.filter((e) => e.category === 'when-2027-02').map((e) => e.item).sort()).toEqual(['note-1', 'old-bill']);
    expect(g.nodes.find((n) => n.id === 'old-bill')?.data).toMatchObject({ state: 'superseded', supersededBy: 'note-1' });
  });

  it('when a conflict keeps the current fact, the month link of the dropped fact goes with it; choosing the new one writes it', async () => {
    const existing: Op[] = [
      { op: 'upsertNode', partition: 'category', id: 'hydra-ride', mode: 'merge', data: { name: 'Hydra Ride' } },
      { op: 'upsertNode', partition: 'item', id: 'date-6', mode: 'merge', data: { title: 'Hydra Ride: date', summary: 'The Hydra Ride is on Sunday 6 June 2027.', key: 'hydra ride / date', confirmed: true, when: '2027-06-06' } },
      { op: 'link', item: 'date-6', category: 'hydra-ride', ensureNodes: false },
    ];
    const moved = reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Hydra Ride: date', summary: 'The Hydra Ride is on Sunday 13 June 2027.', key: 'hydra ride / date', when: '2027-06-13' } }, { op: 'link', item: 'note-1', category: 'hydra-ride' }], replaces: [1] });
    const s = await setup({ existing, script: [moved] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'The Hydra Ride moved to Sunday 13 June 2027.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.conflicts).toHaveLength(1);
    expect(r.value.mutation.ops.filter(isMonthOp)).toEqual([]);
    expect(r.value.withNew?.mutation.ops.filter(isMonthOp)).toHaveLength(2);
    expect((await s.controller.approve(r.value.id, [{ conflict: 1, use: 'new' }])).ok).toBe(true);
    expect((await graphOf(s)).edges).toContainEqual(expect.objectContaining({ item: 'note-1', category: 'when-2027-06' }));
  });

  it('the model never sees a month category in its list, and the text describes a dated summary', async () => {
    const existing: Op[] = [{ op: 'upsertNode', partition: 'category', id: 'when-2027-02', mode: 'merge', data: { name: 'February 2027' } }, { op: 'upsertNode', partition: 'category', id: 'bills', mode: 'merge', data: { name: 'Bills' } }];
    const s = await setup({ existing, script: [BILL] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Water bill for February.' });
    expect(r.ok).toBe(true);
    const sent = s.client.requests[0]?.messages[0]?.content ?? '';
    expect(sent).toContain('"bills"');
    expect(sent).not.toContain('when-2027-02');
    if (r.ok) expect(describeSummary(r.value.summary)).toContain('Existing categories used: bills');
  });
});
