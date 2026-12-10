import { describe, expect, it } from 'vitest';
import type { Mutation, Op } from '../graph_store/index.js';
import { describeConflicts, findConflicts, keepCurrent, proposedFacts, sameValue } from './conflicts.js';
import { reply, setup } from './controller-fixture.test-util.js';

// R-027 D5, D14, D15: asking before a confirmed fact is overwritten or a superseded value is brought back.

const START = { id: 'start-9', title: 'Ride: start', summary: 'The Hydra Ride starts at 9am.', key: 'hydra ride / start time' };
const DATE = { id: 'date-6', title: 'Ride: date', summary: 'The Hydra Ride is on Sunday 6 June 2027.', key: 'hydra ride / date', confirmed: true as const };
const OLD_8AM = { id: 'start-8', key: 'hydra ride / start time', summary: 'The Hydra Ride starts about 8am.' };
const fact = (id: string, summary: string, key?: string) => ({ id, title: 't', summary, ...(key === undefined ? {} : { key }) });

describe('sameValue', () => {
  it('compares numbers, times and dates when there are any, without the key\'s words', () => {
    expect(sameValue('Hydra Ride start is 8am.', 'The Hydra Ride starts about 8am.', 'hydra ride / start time')).toBe(true);
    expect(sameValue('Hydra Ride start is 8am.', 'The Hydra Ride starts at 9am.', 'hydra ride / start time')).toBe(false);
    expect(sameValue('Mum takes 2 x Tablet A.', 'Mum takes 1 x Tablet A.', 'mum / dose')).toBe(false);
  });
  it('otherwise compares the remaining words', () => {
    expect(sameValue('Start from Riverside Park.', 'Starts from Riverside Park', 'ride / start place')).toBe(true);
    expect(sameValue('Start from Riverside Park.', 'Start from the market square.', 'ride / start place')).toBe(false);
    expect(sameValue('', '', 'k')).toBe(false);
  });
});

describe('findConflicts', () => {
  it('(a) replacing a confirmed fact is a conflict, against the note\'s fact with the same key', () => {
    const facts = [fact('n1', 'Riders arrive at 8:30.', 'hydra ride / arrival'), fact('n1-2', 'The Hydra Ride is on Sunday 13 June 2027.', 'hydra ride / date')];
    expect(findConflicts({ facts, replaced: [DATE], candidates: [DATE], history: [] })).toEqual([{ kind: 'confirmed', current: DATE, proposed: facts[1] }]);
  });
  it('(b) a note that repeats a superseded value of a key, and not the current one, is a conflict', () => {
    const facts = [fact('n1', 'Hydra Ride start is 8am.', 'hydra ride / start time')];
    expect(findConflicts({ facts, replaced: [START], candidates: [START], history: [OLD_8AM] })).toEqual([{ kind: 'restates', current: START, proposed: facts[0] }]);
    // the same whether or not the model put the current fact in replaces
    expect(findConflicts({ facts, replaced: [], candidates: [START], history: [OLD_8AM] })).toHaveLength(1);
  });
  it('a plain change, a new value never seen before, or a note that repeats the current value is not a conflict', () => {
    expect(findConflicts({ facts: [fact('n1', 'Hydra Ride start is 9:30am.', 'hydra ride / start time')], replaced: [START], candidates: [START], history: [OLD_8AM] })).toEqual([]);
    expect(findConflicts({ facts: [fact('n1', 'Hydra Ride starts at 9am.', 'hydra ride / start time')], replaced: [], candidates: [START], history: [OLD_8AM] })).toEqual([]);
    expect(findConflicts({ facts: [fact('n1', 'Hydra Ride start is 8am.')], replaced: [], candidates: [START], history: [OLD_8AM] })).toEqual([]); // no key
  });
  it('a note that starts with ! asserts its facts: no conflict (D6)', () => {
    const facts = [fact('n1', 'The Hydra Ride is on Sunday 13 June 2027.', 'hydra ride / date')];
    expect(findConflicts({ facts, replaced: [DATE], candidates: [DATE], history: [], asserted: true })).toEqual([]);
  });
  it('one conflicting and one plain fact: only the first is a conflict; each current fact counts once', () => {
    const facts = [fact('n1', 'Hydra Ride start is 8am.', 'hydra ride / start time'), fact('n1-2', 'Riders arrive at 8:30.', 'hydra ride / arrival')];
    const got = findConflicts({ facts, replaced: [START], candidates: [START], history: [OLD_8AM, OLD_8AM] });
    expect(got.map((c) => c.proposed.id)).toEqual(['n1']);
  });
});

describe('keepCurrent', () => {
  const mutation = (ops: Op[]): Mutation => ({ version: 1, kind: 'mutation', graphId: 'g', createIfMissing: false, ops });
  const full = mutation([
    { op: 'upsertNode', partition: 'item', id: 'n1', mode: 'merge', data: { title: 't', summary: 'Hydra Ride start is 8am.', key: 'hydra ride / start time' } },
    { op: 'upsertNode', partition: 'item', id: 'n1-2', mode: 'merge', data: { title: 't', summary: 'Riders arrive at 8:30.', key: 'hydra ride / arrival' } },
    { op: 'upsertNode', partition: 'category', id: 'start-times', mode: 'merge', data: { name: 'Start times' } },
    { op: 'link', item: 'n1', category: 'start-times', ensureNodes: false },
    { op: 'link', item: 'n1-2', category: 'hydra-ride', ensureNodes: false },
    { op: 'upsertNode', partition: 'item', id: 'start-9', mode: 'merge', data: { state: 'superseded', supersededBy: 'n1', supersededAt: 1 } },
  ]);
  it('leaves out the conflicting fact, its links, the mark on the current fact and a category nothing else uses; the rest stays', () => {
    const conflicts = findConflicts({ facts: proposedFacts(full), replaced: [START], candidates: [START], history: [OLD_8AM] });
    expect(keepCurrent(full, conflicts).ops.map((o) => `${o.op}:${'id' in o ? o.id : (o as { item: string }).item}`)).toEqual(['upsertNode:n1-2', 'link:n1-2']);
    expect(keepCurrent(full, [])).toBe(full);
  });
  it('proposedFacts leaves out the controller\'s marks', () => {
    expect(proposedFacts(full).map((f) => f.id)).toEqual(['n1', 'n1-2']);
  });
  it('describes each conflict in plain words', () => {
    const conflicts = findConflicts({ facts: proposedFacts(full), replaced: [START], candidates: [START], history: [OLD_8AM] });
    expect(describeConflicts(conflicts)).toBe('Conflicts: approving keeps what the brain already holds, unless you choose the new value.\n  1. The brain holds: The Hydra Ride starts at 9am. This note says: Hydra Ride start is 8am (an earlier value).');
  });
});

describe('in the capture controller', () => {
  const EXISTING: Op[] = [
    { op: 'upsertNode', partition: 'category', id: 'hydra-ride', mode: 'merge', data: { name: 'Hydra Ride' } },
    { op: 'upsertNode', partition: 'item', id: 'start-8', mode: 'merge', data: { title: 'Hydra Ride: start', summary: 'The Hydra Ride starts about 8am.', key: 'hydra ride / start time', state: 'superseded', supersededBy: 'start-9', supersededAt: 1 } },
    { op: 'upsertNode', partition: 'item', id: 'start-9', mode: 'merge', data: { title: 'Hydra Ride: start', summary: 'The Hydra Ride starts at 9am.', key: 'hydra ride / start time' } },
    { op: 'link', item: 'start-8', category: 'hydra-ride', ensureNodes: false },
    { op: 'link', item: 'start-9', category: 'hydra-ride', ensureNodes: false },
  ];
  const stale = reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Hydra Ride: start', summary: 'Hydra Ride start is 8am.', key: 'hydra ride / start time' } }, { op: 'link', item: 'note-1', category: 'hydra-ride' }], replaces: [1] });

  it('holds a stale restatement two ways: the default keeps 9am, the other is the note as proposed; approving writes the default', async () => {
    const s = await setup({ existing: EXISTING, script: [stale] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Gav, from his old notes: Hydra Ride start is 8am.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const p = r.value;
    expect(p.conflicts?.map((c) => [c.kind, c.current.id, c.proposed.id])).toEqual([['restates', 'start-9', 'note-1']]);
    expect(p.mutation.ops).toEqual([]);
    expect(p.withNew?.mutation.ops.length).toBe(3);
    expect(p.text).toContain('This note says: Hydra Ride start is 8am (an earlier value).');
    expect((await s.controller.approve(p.id)).ok).toBe(true);
    const { query } = await import('../graph_store/index.js');
    const now = await query(s.inner, { version: 1, graphId: 'notes', from: { partition: 'item', ids: ['start-9', 'note-1'] }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } });
    expect(now.ok && 'nodes' in now.value && now.value.nodes.map((n) => [n.id, (n.data as { state?: string }).state])).toEqual([['start-9', undefined]]);
  });

  it('a plain change raises no conflict and the proposal has neither field', async () => {
    const change = reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Hydra Ride: start', summary: 'Hydra Ride start is now 9:30am.', key: 'hydra ride / start time' } }, { op: 'link', item: 'note-1', category: 'hydra-ride' }], replaces: [1] });
    const s = await setup({ existing: EXISTING, script: [change] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Hydra Ride start is now 9:30am.' });
    expect(r.ok && r.value.conflicts).toBeUndefined();
    expect(r.ok && r.value.withNew).toBeUndefined();
  });
});

describe('a note that starts with ! (R-027 D6, D7, RB-10)', () => {
  const DATE_EXISTING: Op[] = [
    { op: 'upsertNode', partition: 'category', id: 'hydra-ride', mode: 'merge', data: { name: 'Hydra Ride' } },
    { op: 'upsertNode', partition: 'item', id: 'date-6', mode: 'merge', data: { title: 'Hydra Ride: date', summary: 'The Hydra Ride is on Sunday 6 June 2027.', key: 'hydra ride / date', confirmed: true } },
    { op: 'link', item: 'date-6', category: 'hydra-ride', ensureNodes: false },
  ];
  const moved = reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Hydra Ride: date', summary: 'The Hydra Ride is on Sunday 13 June 2027.', key: 'hydra ride / date' } }, { op: 'link', item: 'note-1', category: 'hydra-ride' }], replaces: [1] });

  it('without !, replacing the confirmed date is a conflict, and the default keeps 6 June', async () => {
    const s = await setup({ existing: DATE_EXISTING, script: [moved] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'The council has moved the Hydra Ride to Sunday 13 June 2027.' });
    expect(r.ok && r.value.conflicts?.map((c) => c.kind)).toEqual(['confirmed']);
  });

  it('with !, the model gets the note without it, there is no conflict, the new fact is confirmed, and the note keeps its !', async () => {
    const s = await setup({ existing: DATE_EXISTING, script: [moved] });
    const r = await s.controller.propose('notes', { kind: 'text', text: '  !The council has moved the Hydra Ride to Sunday 13 June 2027.' });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const sent = s.client.requests[0]?.messages[0]?.content ?? '';
    expect(sent).toContain('The council has moved');
    expect(sent).not.toContain('!The council');
    expect(r.value.conflicts).toBeUndefined();
    expect(r.value.note.trimStart().startsWith('!')).toBe(true);
    expect(r.value.mutation.ops[0]).toMatchObject({ id: 'note-1', data: { confirmed: true } });
    expect(r.value.mutation.ops.at(-1)).toMatchObject({ id: 'date-6', data: { state: 'superseded', supersededBy: 'note-1' } });
    expect(r.value.text).toContain('Marked as confirmed (!)');
  });

  it('a ! alone is an empty note, refused before the model is asked', async () => {
    const s = await setup({ existing: DATE_EXISTING, script: [moved] });
    expect(await s.controller.propose('notes', { kind: 'text', text: ' ! ' })).toMatchObject({ ok: false, error: { source: 'app', error: { code: 'INVALID_INPUT', message: 'the note is empty' } } });
    expect(s.client.callCount).toBe(0);
  });
});

describe('retrieval for filing (R-027 D19, RB-12)', () => {
  it('an old fact in a category the note names is offered as a candidate even past the newest facts read (here 50 of 101)', async () => {
    const pad = (n: number) => String(n).padStart(5, '0');
    const ops: Op[] = [
      { op: 'upsertNode', partition: 'category', id: 'hydra-ride', mode: 'merge', data: { name: 'Hydra Ride' } },
      { op: 'upsertNode', partition: 'category', id: 'chores', mode: 'merge', data: { name: 'Chores' } },
      { op: 'upsertNode', partition: 'item', id: 'a-old-start', mode: 'merge', data: { title: 'Hydra Ride: start', summary: 'The Hydra Ride starts at 9am.', key: 'hydra ride / start time' } },
      { op: 'link', item: 'a-old-start', category: 'hydra-ride', ensureNodes: false },
    ];
    for (let i = 0; i < 100; i++) ops.push({ op: 'upsertNode', partition: 'item', id: `z-${pad(i)}`, mode: 'merge', data: { title: `Bins ${i}`, summary: `Put out the bins ${i}.` } }, { op: 'link', item: `z-${pad(i)}`, category: 'chores', ensureNodes: false });
    const s = await setup({ existing: ops, init: { candidates: { maxRead: 50 } }, script: [reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 't', summary: 'Hydra Ride start is now 9:30am.', key: 'hydra ride / start time' } }, { op: 'link', item: 'note-1', category: 'hydra-ride' }] })] });
    await s.controller.propose('notes', { kind: 'text', text: 'Hydra Ride start is now 9:30am.' });
    expect(s.client.requests[0]?.messages[0]?.content).toContain('The Hydra Ride starts at 9am.');
  }, 60_000);

  it('the categories the note names come first in the list the model sees, even late in the alphabet and past the 500 shown', async () => {
    const ops: Op[] = Array.from({ length: 600 }, (_, i) => ({ op: 'upsertNode' as const, partition: 'category' as const, id: `a-${String(i).padStart(3, '0')}`, mode: 'merge' as const, data: { name: `Topic ${i}` } }));
    ops.push({ op: 'upsertNode', partition: 'category', id: 'zz-hydra-ride', mode: 'merge', data: { name: 'Hydra Ride' } });
    const s = await setup({ existing: ops, script: [reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 't', summary: 's' } }, { op: 'link', item: 'note-1', category: 'zz-hydra-ride' }] })] });
    const r = await s.controller.propose('notes', { kind: 'text', text: 'Hydra Ride food stops are booked.' });
    const content = s.client.requests[0]?.messages[0]?.content ?? '';
    expect(content).toContain('"zz-hydra-ride"');
    expect(content.indexOf('"zz-hydra-ride"')).toBeLessThan(content.indexOf('"a-000"') === -1 ? Infinity : content.indexOf('"a-000"'));
    expect(r.ok && r.value.context.capped).toBe(true);
  }, 60_000);
});
