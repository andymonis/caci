import { describe, expect, it } from 'vitest';
import type { Mutation } from '../graph_store/index.js';
import { describeEditions, editionsToStart, isEditionOp, takeEditions, withEditions, type EditionFiling } from './editions.js';

// The pure steps of R-029 D5, D7, D12 (T-434): the model's words off the facts, each fact's level, the index links, the editions to start.

const YEARLY: EditionFiling = { repeats: 'yearly', current: '2028', known: ['2027'] };
const item = (id: string, data: Record<string, unknown>) => ({ op: 'upsertNode', partition: 'item', id, mode: 'merge', data: { title: id, summary: id, ...data } });
const mutation = (...ops: unknown[]): Mutation => ({ version: 1, kind: 'mutation', graphId: 'g', createIfMissing: false, ops } as unknown as Mutation);

describe('takeEditions', () => {
  it('standing (with from), a named occurrence, or the current edition assumed; the model\'s fields are taken off', () => {
    const m = mutation(
      item('a', { standing: true, from: '2027-03' }),
      item('b', { occurrence: '2027' }),
      item('c', {}),
      { op: 'upsertNode', partition: 'category', id: 'payments', mode: 'merge', data: { name: 'Payments' } },
      item('old', { state: 'superseded', supersededBy: 'c', supersededAt: 1 }),
    );
    const taken = takeEditions(m, YEARLY);
    expect(taken.choices).toEqual([{ item: 'a', standing: true, from: '2027-03' }, { item: 'b', edition: '2027' }, { item: 'c', edition: '2028', assumed: true }]);
    for (const op of taken.mutation.ops.slice(0, 3)) for (const f of ['standing', 'occurrence', 'from']) expect((op as { data: object }).data, f).not.toHaveProperty(f);
    expect(taken.mutation.ops[4]).toEqual(m.ops[4]); // an earlier version is not a new fact
  });
});

describe('withEditions', () => {
  it('writes each level into its fact and links it to its index category, each category once, after the other operations', () => {
    const m = mutation(item('a', {}), item('b', {}), item('c', {}), item('d', {}));
    const done = withEditions(m, [{ item: 'a', standing: true, from: '2027-03' }, { item: 'b', edition: '2028', assumed: true }, { item: 'c', edition: '2028' }, { item: 'd', edition: '2027-01-07' }]);
    expect(done.ops.map((o) => (o as { data?: object }).data).slice(0, 4)).toEqual([
      { title: 'a', summary: 'a', standing: true, from: '2027-03' },
      { title: 'b', summary: 'b', edition: '2028' },
      { title: 'c', summary: 'c', edition: '2028' },
      { title: 'd', summary: 'd', edition: '2027-01-07' },
    ]);
    expect(done.ops.slice(4)).toEqual([
      { op: 'upsertNode', partition: 'category', id: 'edition-2027', mode: 'merge', data: { name: '2027' } },
      { op: 'upsertNode', partition: 'category', id: 'edition-2028', mode: 'merge', data: { name: '2028' } },
      { op: 'upsertNode', partition: 'category', id: 'edition-standing', mode: 'merge', data: { name: 'Standing' } },
      { op: 'link', item: 'a', category: 'edition-standing', ensureNodes: false },
      { op: 'link', item: 'b', category: 'edition-2028', ensureNodes: false },
      { op: 'link', item: 'c', category: 'edition-2028', ensureNodes: false },
      { op: 'link', item: 'd', category: 'edition-2027', ensureNodes: false },
    ]);
    expect(done.ops.slice(4).every(isEditionOp)).toBe(true);
    expect(done.ops.slice(0, 4).some(isEditionOp)).toBe(false);
  });

  it('a changed choice replaces the level it had, and no choices changes nothing', () => {
    const once = withEditions(mutation(item('a', {})), [{ item: 'a', standing: true, from: '2027-03' }]);
    const again = withEditions(mutation(once.ops[0]), [{ item: 'a', edition: '2027' }]);
    expect((again.ops[0] as { data: object }).data).toEqual({ title: 'a', summary: 'a', edition: '2027' });
    const m = mutation(item('a', {}));
    expect(withEditions(m, [])).toEqual(m);
  });
});

describe('editionsToStart and describeEditions', () => {
  it('only yearly labels the brain does not have, each once, in order', () => {
    const choices = [{ item: 'a', edition: '2029' }, { item: 'b', edition: '2028', assumed: true as const }, { item: 'c', edition: '2027' }, { item: 'd', standing: true as const }, { item: 'e', edition: '2028' }];
    expect(editionsToStart(choices, YEARLY)).toEqual(['2028', '2029']);
    expect(editionsToStart(choices, { ...YEARLY, known: ['2027', '2028', '2029'] })).toEqual([]);
    expect(editionsToStart([{ item: 'a', edition: '2027-01-07' }], { repeats: 'weekly', weekday: 'thursday', current: '2027-01-07', known: [] })).toEqual([]);
  });

  it('says each level in words, and what approving starts', () => {
    const text = describeEditions([{ item: 'a', standing: true, from: '2027-03' }, { item: 'b', standing: true }, { item: 'c', edition: '2028', assumed: true }, { item: 'd', edition: '2027' }], (id) => `Fact ${id}`, ['2028']);
    expect(text).toBe("Editions:\n  - Fact a: standing, from 2027-03\n  - Fact b: standing\n  - Fact c: 2028 (from the note's date)\n  - Fact d: 2027\nApproving starts the 2028 edition.");
    expect(describeEditions([{ item: 'a', edition: '2028' }], (id) => id, ['2028', '2029'])).toContain('Approving starts the 2028 and 2029 editions.');
  });
});

describe('editionOptions (T-440)', () => {
  it('yearly: those the brain has and those offered; weekly: a week either side; monthly: a month either side; and the facts\' own', async () => {
    const { editionOptions } = await import('./editions.js');
    expect(editionOptions(YEARLY, ['2028'], [{ item: 'a', edition: '2028' }])).toEqual(['2027', '2028']);
    expect(editionOptions({ repeats: 'weekly', weekday: 'thursday', current: '2027-01-07', known: [] }, [], [{ item: 'a', edition: '2027-02-04' }])).toEqual(['2026-12-31', '2027-01-07', '2027-01-14', '2027-02-04']);
    expect(editionOptions({ repeats: 'monthly', current: '2027-01', known: [] }, [], [])).toEqual(['2026-12', '2027-01', '2027-02']);
    expect(editionOptions({ repeats: 'monthly', current: '2027-12', known: [] }, [], [{ item: 'a', standing: true }])).toEqual(['2027-11', '2027-12', '2028-01']);
  });
});
