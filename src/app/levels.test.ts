import { describe, expect, it } from 'vitest';
import type { Mutation, Op } from '../graph_store/index.js';
import { query } from '../graph_store/index.js';
import { findConflicts, levelKey, sameLevel, type EditionFiling } from './index.js';
import { category, link, reply, setup } from './controller-fixture.test-util.js';

// Replacing and conflicts stay inside one level (R-029 D8, ED-04, ED-AC-01, T-435): a fact replaces, or conflicts with, only a fact of
// the same edition, or standing with standing, whatever the model says. A fact with no level (filed before the brain repeated) may be
// replaced as before, and a brain that does not repeat is unchanged.

const YEARLY: EditionFiling = { repeats: 'yearly', current: '2028', known: ['2027', '2028'] };
const DATE = (level: object, extra: object = {}): Op => ({ op: 'upsertNode', partition: 'item', id: 'old-date', mode: 'merge', data: { title: 'Ride date', summary: 'The ride is on Sunday 6 June 2027.', key: 'ride / date', ...level, ...extra } }) as Op;
const answer = (level: object, extra: object = {}) => reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Ride date', summary: 'The ride is on Sunday 4 June 2028.', key: 'ride / date', ...level } }, { op: 'link', item: 'note-1', category: 'ride' }], replaces: [1], ...extra });
const NOTE = { kind: 'text', text: 'The ride is on Sunday 4 June 2028.' };
const marks = (m: Mutation) => m.ops.flatMap((o) => (o.op === 'upsertNode' && (o.data as { state?: string }).state === 'superseded' ? [[o.id, (o.data as { supersededBy: string }).supersededBy]] : []));

async function run(old: Op, said: object, edition: EditionFiling | null = YEARLY) {
  const s = await setup({ script: [answer(said)], existing: [category('ride', 'Ride'), old, link('old-date', 'ride')] });
  const made = await s.controller.propose('notes', NOTE, edition === null ? {} : { edition });
  if (!made.ok) throw new Error(JSON.stringify(made.error));
  return { ...s, made: made.value };
}

describe('levelKey and sameLevel', () => {
  it('standing, an edition, or none; an existing fact with none matches any', () => {
    expect([levelKey({ standing: true }), levelKey({ edition: '2027' }), levelKey({}), levelKey({ standing: 'yes', edition: 5 }), levelKey(null)]).toEqual(['standing', 'edition:2027', undefined, undefined, undefined]);
    expect(sameLevel('edition:2027', 'edition:2027')).toBe(true);
    expect(sameLevel('edition:2027', 'edition:2028')).toBe(false);
    expect(sameLevel('standing', 'edition:2027')).toBe(false);
    expect(sameLevel('edition:2027', 'standing')).toBe(false);
    expect(sameLevel('edition:2027', undefined)).toBe(false);
    expect(sameLevel(undefined, 'edition:2028')).toBe(true);
    expect(sameLevel(undefined, undefined)).toBe(true);
  });
});

describe('a note filed into a brain that repeats', () => {
  it('ED-AC-01: a 2028 date beside a confirmed 2027 date raises no question, replaces nothing, and both stay current', async () => {
    const { made, controller, inner } = await run(DATE({ edition: '2027' }, { confirmed: true }), { occurrence: '2028' });
    expect(made.conflicts).toBeUndefined();
    expect(marks(made.mutation)).toEqual([]);
    expect(made.summary.removed).toEqual([]);
    expect(made.text).toContain('Not replaced, because they are about another edition, or standing where the new facts are not (or the other way round):\n  - The ride is on Sunday 6 June 2027.');
    expect((await controller.approve(made.id)).ok).toBe(true);
    const r = await query(inner, { version: 1, graphId: 'notes', from: { partition: 'item', ids: ['old-date', 'note-1'] }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } });
    const data = r.ok && 'nodes' in r.value ? r.value.nodes.map((n) => n.data) : [];
    expect(data).toHaveLength(2);
    expect(data).toEqual(expect.arrayContaining([expect.objectContaining({ edition: '2027', confirmed: true }), expect.objectContaining({ edition: '2028' })]));
    for (const d of data) expect(d).not.toHaveProperty('state');
  });

  it('the same edition replaces as before, and a confirmed fact there is still asked about', async () => {
    expect(marks((await run(DATE({ edition: '2028' }), { occurrence: '2028' })).made.mutation)).toEqual([['old-date', 'note-1']]);
    expect(marks((await run(DATE({ edition: '2028' }), {})).made.mutation)).toEqual([['old-date', 'note-1']]); // the default edition is 2028
    expect((await run(DATE({ edition: '2028' }, { confirmed: true }), { occurrence: '2028' })).made.conflicts).toHaveLength(1);
  });

  it('standing replaces only standing: never an edition, and an edition never standing', async () => {
    expect(marks((await run(DATE({ standing: true }), { standing: true })).made.mutation)).toEqual([['old-date', 'note-1']]);
    expect(marks((await run(DATE({ standing: true }), { occurrence: '2028' })).made.mutation)).toEqual([]);
    expect(marks((await run(DATE({ edition: '2028' }), { standing: true })).made.mutation)).toEqual([]);
    expect((await run(DATE({ standing: true }, { confirmed: true }), { occurrence: '2028' })).made.conflicts).toBeUndefined();
  });

  it('a fact filed before the brain repeated (no level) may be replaced as before (D13)', async () => {
    expect(marks((await run(DATE({}), { occurrence: '2028' })).made.mutation)).toEqual([['old-date', 'note-1']]);
    expect((await run(DATE({}, { confirmed: true }), { standing: true })).made.conflicts).toHaveLength(1);
  });

  it('a brain that does not repeat is unchanged (ED-04)', async () => {
    const { made } = await run(DATE({}), {}, null);
    expect(marks(made.mutation)).toEqual([['old-date', 'note-1']]);
    expect(made.text).not.toContain('another edition');
  });
});

describe('findConflicts with levels', () => {
  const current = (level: string | undefined, extra: object = {}) => ({ id: 'c', title: 'Start', summary: 'Start 9am', key: 'start', ...(level === undefined ? {} : { level }), ...extra });
  const proposed = (level: string | undefined, summary = 'Start 8am') => ({ id: 'p', title: 'Start', summary, key: 'start', ...(level === undefined ? {} : { level }) });

  it('a superseded value brought back is asked about only within its level', () => {
    const history = [{ id: 'h', key: 'start', summary: 'Start 8am', level: 'edition:2027' }];
    expect(findConflicts({ facts: [proposed('edition:2027')], replaced: [], candidates: [current('edition:2027')], history })).toHaveLength(1);
    expect(findConflicts({ facts: [proposed('edition:2028')], replaced: [], candidates: [current('edition:2027')], history })).toEqual([]);
    expect(findConflicts({ facts: [proposed('edition:2028')], replaced: [], candidates: [current('edition:2028')], history })).toEqual([]); // 8am was 2027's, not 2028's
    expect(findConflicts({ facts: [proposed('standing')], replaced: [], candidates: [current(undefined)], history: [{ id: 'h', key: 'start', summary: 'Start 8am' }] })).toHaveLength(1);
    // 2028 once said 8am and the 2027 fact is the only one shown: it must not be held against 2028's note
    expect(findConflicts({ facts: [proposed('edition:2028')], replaced: [], candidates: [current('edition:2027')], history: [{ id: 'h', key: 'start', summary: 'Start 8am', level: 'edition:2028' }] })).toEqual([]);
  });

  it('a confirmed fact is held only against a new fact at its level', () => {
    const replaced = [current('edition:2027', { confirmed: true as const })];
    expect(findConflicts({ facts: [proposed('edition:2028')], replaced, candidates: [], history: [] })).toEqual([]);
    expect(findConflicts({ facts: [proposed('edition:2028'), { ...proposed('edition:2027'), id: 'q' }], replaced, candidates: [], history: [] })).toEqual([expect.objectContaining({ kind: 'confirmed', proposed: expect.objectContaining({ id: 'q' }) })]);
  });
});
