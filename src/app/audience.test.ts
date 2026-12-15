import { describe, expect, it } from 'vitest';
import type { Mutation, Op } from '../graph_store/index.js';
import { query } from '../graph_store/index.js';
import { audienceKey, chooseAudiences, findConflicts, peopleNamed, takeFor, withAudiences, type FilingPeople } from './index.js';
import { category, link, reply, setup } from './controller-fixture.test-util.js';

const PEOPLE: FilingPeople = {
  entries: [{ handle: 'entry_aaaaaa', name: 'Rider1' }, { handle: 'entry_bbbbbb', name: 'Rider2' }, { handle: 'entry_cccccc', name: 'Ann' }, { handle: 'entry_dddddd', name: 'Ann Bell' }],
  members: [{ name: 'cat', handles: ['entry_aaaaaa'] }, { name: 'Catherine Moss', handles: ['entry_aaaaaa'] }, { name: 'newbie', handles: [] }],
};
interface Said { for?: string; title?: string; summary?: string; key?: string }
const fact = (id: string, data: Said & Record<string, unknown>): Op => ({ op: 'upsertNode', partition: 'item', id, mode: 'merge', data: { title: 't', summary: 's', ...data } }) as Op;
const mutation = (ops: Op[]): Mutation => ({ version: 1, kind: 'mutation', graphId: 'g', createIfMissing: false, ops }) as Mutation;
const choose = (data: Said, categories: ReadonlyArray<readonly [string, string]> = [['payments', 'Payments']], existing = new Map<string, string>()) => {
  const taken = takeFor(mutation([fact('f', data as never), ...categories.filter(([id]) => !existing.has(id)).map(([id, name]) => category(id, name)), ...categories.map(([id]) => link('f', id))]));
  return chooseAudiences(taken.mutation, taken.said, PEOPLE, existing)[0];
};

describe('who a fact is for, from what the model said (R-030 D8, D11, D13)', () => {
  it('a person with an entry, ignoring case and spacing, gets it as theirs', () => {
    for (const who of ['Rider1', 'rider1', ' RIDER1 ', 'Rider1.']) expect(choose({ for: who, summary: 'Rider1 has paid.' }), who).toEqual({ item: 'f', audience: 'entry', entry: 'entry_aaaaaa', entryName: 'Rider1' });
    expect(choose({ for: 'Ann Bell', summary: 'Ann Bell has paid.' })).toMatchObject({ audience: 'entry', entry: 'entry_dddddd' });
  });

  it('everyone is everyone when the fact names nobody', () => {
    expect(choose({ for: 'everyone', title: 'Start', summary: 'The ride starts at 9am.' })).toEqual({ item: 'f', audience: 'everyone' });
    for (const summary of ['Riders meet at 8:30.', 'Annual ride on Sunday.', 'Category B roads only.', 'Rider11 is not an entry.']) expect(choose({ for: 'Everyone', summary }), summary).toMatchObject({ audience: 'everyone' });
  });

  it('organisers, nothing said, and anything odd are organisers', () => {
    for (const who of ['organisers', 'Organisers', 'organizers', undefined, '...']) expect(choose(who === undefined ? { summary: 'x' } : { for: who, summary: 'x' }), String(who)).toEqual({ item: 'f', audience: 'organisers' });
  });

  it('a name with no entry is organisers, and says the name; a username is not an entry', () => {
    for (const who of ['Rider9', 'everyone else', 'cat', 'Rider1 and Rider2']) expect(choose({ for: who, summary: 'has paid' }), who).toEqual({ item: 'f', audience: 'organisers', unknownName: who });
  });

  it('a fact for everyone that names an entry or a member anywhere is held back, with the names', () => {
    for (const [data, names] of [
      [{ summary: 'Rider2 has paid.' }, ['Rider2']],
      [{ title: 'rider2: payment' }, ['Rider2']],
      [{ key: 'rider2 / payment' }, ['Rider2']],
      [{ summary: 'Catherine Moss brings the cakes.' }, ['Catherine Moss']],
      [{ summary: 'Ask cat or newbie.' }, ['cat', 'newbie']],
      [{ summary: 'Ann\'s lift is full.' }, ['Ann']],
      [{ summary: 'Ann Bell\'s lift is full.' }, ['Ann Bell']],
      [{ summary: 'Rider1, Rider2 are in.' }, ['Rider1', 'Rider2']],
    ] as const) expect(choose({ for: 'everyone', ...data }), JSON.stringify(data)).toEqual({ item: 'f', audience: 'organisers', names });
  });

  it('a fact for one person that names another is held back; their own other names are theirs', () => {
    expect(choose({ for: 'Rider1', summary: 'Rider1 and Rider2 have paid.' })).toEqual({ item: 'f', audience: 'organisers', names: ['Rider2'] });
    expect(choose({ for: 'Rider1', summary: 'Rider1 (Catherine Moss, cat) has paid.' })).toMatchObject({ audience: 'entry', entry: 'entry_aaaaaa' });
    expect(choose({ for: 'Ann Bell', summary: 'Ann Bell rides with Ann.' })).toEqual({ item: 'f', audience: 'organisers', names: ['Ann'] });
  });

  it('the category it is filed under counts, new or already there, by its name and its id', () => {
    expect(choose({ for: 'everyone', summary: 'x' }, [['p', 'Rider2 payments']])).toMatchObject({ audience: 'organisers', names: ['Rider2'] });
    expect(choose({ for: 'everyone', summary: 'x' }, [['rider2-payments', 'Money']])).toMatchObject({ audience: 'organisers', names: ['Rider2'] });
    expect(choose({ for: 'Rider1', summary: 'x' }, [['p', 'Money']], new Map([['p', 'Rider2']]))).toMatchObject({ audience: 'organisers', names: ['Rider2'] });
    expect(choose({ for: 'Rider1', summary: 'x' }, [['p', 'Rider1']])).toMatchObject({ audience: 'entry' });
  });

  it('two people with one name are both named by it', () => {
    const twins = [{ name: 'Sam', handles: ['a'] }, { name: 'sam', handles: ['b'] }];
    expect(peopleNamed('Sam is late', twins)).toEqual(expect.arrayContaining(twins));
  });
});

describe('what is written on the facts', () => {
  it('the model\'s words are taken out, and only the audience chosen here is put in', () => {
    const taken = takeFor(mutation([fact('a', { for: 'Rider1' }), fact('b', { for: 'everyone' }), fact('c', {}), category('x')]));
    expect(JSON.stringify(taken.mutation)).not.toContain('"for"');
    expect([...taken.said]).toEqual([['a', 'Rider1'], ['b', 'everyone']]);
    const done = withAudiences(mutation([fact('a', { audience: 'everyone', entry: 'entry_zzzzzz' }), fact('b', {}), fact('c', { audience: 'everyone' }), category('x')]), [{ item: 'a', audience: 'entry', entry: 'entry_aaaaaa' }, { item: 'b', audience: 'everyone' }]);
    expect(done.ops.map((o) => (o.op === 'upsertNode' ? o.data : undefined))).toEqual([{ title: 't', summary: 's', audience: 'entry', entry: 'entry_aaaaaa' }, { title: 't', summary: 's', audience: 'everyone' }, { title: 't', summary: 's', audience: 'organisers' }, { name: 'x' }]);
  });
  it('facts are for the same people when they are for everyone, for one entry, or for organisers; no audience is organisers', () => {
    expect([{ audience: 'everyone' }, { audience: 'entry', entry: 'e1' }, { audience: 'entry', entry: 'e2' }, { audience: 'organisers' }, {}, undefined, { audience: 'entry' }].map(audienceKey)).toEqual(['everyone', 'entry:e1', 'entry:e2', undefined, undefined, undefined, undefined]);
  });
});

describe('a note filed into a brain with audiences', () => {
  const START = (audience: object, extra: object = {}): Op => ({ op: 'upsertNode', partition: 'item', id: 'old-start', mode: 'merge', data: { title: 'Ride start', summary: 'The ride starts at 9am.', key: 'ride / start', ...audience, ...extra } }) as Op;
  const answer = (who: string | undefined, extra: object = {}) => reply({ ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Ride start', summary: 'The ride starts at 8:30.', key: 'ride / start', ...(who === undefined ? {} : { for: who }) } }, { op: 'link', item: 'note-1', category: 'ride' }], replaces: [1], ...extra });
  const NOTE = { kind: 'text', text: 'The ride start is now 8:30.' };
  const run = async (old: Op, who: string | undefined, people: FilingPeople | null = PEOPLE) => {
    const s = await setup({ script: [answer(who)], existing: [category('ride', 'Ride'), old, link('old-start', 'ride')] });
    const made = await s.controller.propose('notes', NOTE, people === null ? {} : { people });
    if (!made.ok) throw new Error(JSON.stringify(made.error));
    return { ...s, made: made.value };
  };
  const marks = (m: Mutation) => m.ops.flatMap((o) => (o.op === 'upsertNode' && (o.data as { state?: string }).state === 'superseded' ? [[o.id, (o.data as { supersededBy: string }).supersededBy]] : []));

  it('replaces a fact for the same people, and the preview says who will see the new one', async () => {
    const { made, controller, inner } = await run(START({ audience: 'everyone' }), 'everyone');
    expect(marks(made.mutation)).toEqual([['old-start', 'note-1']]);
    expect(made.audiences).toEqual([{ item: 'note-1', audience: 'everyone' }]);
    expect(made.text).toContain('Who will see each fact:\n  1. Ride start: everyone');
    expect((await controller.approve(made.id)).ok).toBe(true);
    const r = await query(inner, { version: 1, graphId: 'notes', from: { partition: 'item', ids: ['note-1'] }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } });
    expect(r.ok && 'nodes' in r.value && r.value.nodes[0]?.data).toMatchObject({ summary: 'The ride starts at 8:30.', audience: 'everyone' });
    expect(JSON.stringify(r)).not.toContain('"for"');
  });

  it('does not replace a fact for other people: both stay, and the preview says so', async () => {
    for (const [old, who] of [[{ audience: 'everyone' }, 'organisers'], [{ audience: 'organisers' }, 'everyone'], [{}, 'everyone'], [{ audience: 'entry', entry: 'entry_bbbbbb' }, 'Rider1'], [{ audience: 'everyone' }, 'Nobody']] as const) {
      const { made } = await run(START(old), who);
      expect(marks(made.mutation), `${JSON.stringify(old)} ${who}`).toEqual([]);
      expect(made.summary.removed).toEqual([]);
      expect(made.text).toContain('Not replaced, because they are for other people than the new facts:\n  - The ride starts at 9am.');
    }
    expect(marks((await run(START({}), 'organisers')).made.mutation)).toEqual([['old-start', 'note-1']]); // no audience is organisers
  });

  it('a confirmed fact is a conflict only for the same people', async () => {
    expect((await run(START({ audience: 'everyone' }, { confirmed: true }), 'everyone')).made.conflicts).toHaveLength(1);
    expect((await run(START({ audience: 'everyone' }, { confirmed: true }), 'organisers')).made.conflicts).toBeUndefined();
  });

  it('the model is told to say who, and is told nothing about who there is', async () => {
    const { client } = await run(START({ audience: 'everyone' }), 'everyone');
    const sent = JSON.stringify(client.requests);
    expect(sent).toContain('Who each fact is for');
    for (const secret of ['Rider1', 'Rider2', 'Catherine', 'newbie', 'entry_aaaaaa', 'entry_bbbbbb']) expect(sent, secret).not.toContain(secret);
  });

  it('a category that is already there is not renamed', async () => {
    const s = await setup({ script: [answer('everyone', { ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'a', summary: 'b', for: 'everyone' } }, { op: 'upsertNode', partition: 'category', id: 'ride', data: { name: 'Rider2' } }, { op: 'link', item: 'note-1', category: 'ride' }], replaces: undefined })], existing: [category('ride', 'Ride')] });
    const made = await s.controller.propose('notes', NOTE, { people: PEOPLE });
    expect(made.ok && made.value.mutation.ops.some((o) => o.op === 'upsertNode' && o.partition === 'category')).toBe(false);
    expect(made.ok && made.value.audiences?.[0]?.audience).toBe('everyone');
  });

  it('without people nothing is marked, said or asked for', async () => {
    const { made, client } = await run(START({}), undefined, null);
    expect(made.audiences).toBeUndefined();
    expect(JSON.stringify(made)).not.toContain('audience');
    expect(made.text).not.toContain('Who will see');
    expect(JSON.stringify(client.requests)).not.toContain('Who each fact is for');
    expect(marks(made.mutation)).toEqual([['old-start', 'note-1']]);
  });
});

describe('conflicts are looked for among facts for the same people', () => {
  const held = (id: string, summary: string, extra: object = {}) => ({ id, title: 'Payment', summary, key: 'payment', ...extra });
  it('a confirmed fact is held against the new fact for its own people, not the first with its key', () => {
    const current = held('old', 'Paid 35', { confirmed: true as const, audience: 'entry:e2' });
    const facts = [held('n1', 'Paid 40', { audience: 'entry:e1' }), held('n2', 'Paid 45', { audience: 'entry:e2' })];
    expect(findConflicts({ facts, replaced: [current], candidates: [current], history: [] }).map((c) => c.proposed.id)).toEqual(['n2']);
    expect(findConflicts({ facts: facts.slice(0, 1), replaced: [current], candidates: [current], history: [] })).toEqual([]);
  });
  it('an earlier value of one person\'s fact says nothing about another\'s', () => {
    const history = (audience: string) => [{ id: 'h', key: 'payment', summary: 'Paid 40', audience }];
    const facts = [held('n1', 'Paid 40', { audience: 'entry:e1' })];
    const find = (candidateFor: string, historyOf: string) => findConflicts({ facts, replaced: [], candidates: [held('old', 'Paid 35', { audience: candidateFor })], history: history(historyOf) }).length;
    expect(find('entry:e1', 'entry:e1')).toBe(1);
    expect(find('entry:e2', 'entry:e1')).toBe(0);
    expect(find('entry:e1', 'entry:e2')).toBe(0);
  });
});
