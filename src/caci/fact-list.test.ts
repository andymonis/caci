import { describe, expect, it } from 'vitest';
import { withTypeLinks } from '../app/index.js';
import { write, type Mutation, type StorageAdapter } from '../graph_store/index.js';
import { circleGraphId } from '../scopes/index.js';
import { createMemoryResolutionStore } from '../resolutions/index.js';
import { PW, world, type World } from './controller.test-util.js';
import type { FactListView } from './fact-list.js';

// R-031 D18, D23, TY-08, TY-AC-02, TY-AC-03, TY-AC-09: the list by type is complete, in order, free of any model, and only what the person may read.
const must = <T>(r: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!r.ok) throw new Error(`expected success: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
const NOW = Date.UTC(2027, 0, 20, 12);
/** An id like the product's, made at this time. */
const idAt = (ms: number, n = 0) => `note-${ms.toString(36).padStart(9, '0')}-${String(n).padStart(2, '0')}-aaaaaa`;
type Fact = { id: string } & Record<string, unknown>;

/** Files facts as approving does: under a subject, with the hidden index links. */
async function file(graphs: StorageAdapter, graphId: string, facts: readonly Fact[]): Promise<void> {
  for (let at = 0; at < facts.length; at += 150) {
    const ops = [
      { op: 'upsertNode', partition: 'category', id: 'club', mode: 'merge', data: { name: 'Club' } },
      ...facts.slice(at, at + 150).flatMap(({ id, ...data }) => [{ op: 'upsertNode', partition: 'item', id, mode: 'merge', data: { title: id, summary: `About ${id}`, ...data } }, { op: 'link', item: id, category: 'club', ensureNodes: false }]),
    ];
    must(await write(graphs, withTypeLinks({ version: 1, kind: 'mutation', graphId, createIfMissing: false, ops } as unknown as Mutation)));
  }
}
const start = async (extra: Parameters<typeof world>[0] = {}): Promise<World> => {
  const w = await world({ people: ['ann', 'bob', 'cat', 'eve'], ...extra });
  w.now.value = NOW;
  // the sessions made at the test clock's start have run out by then
  for (const name of Object.keys(w.tokens)) w.tokens[name] = must(await w.users.login({ username: name, password: PW }, { clientKey: name })).token;
  return w;
};
const ids = (v: FactListView) => v.items.map((f) => f.id);
const list = async (w: World, who: string, input: Record<string, unknown>) => must(await w.caci.factsByType(w.tokens[who], input));
/** Every page of a list. */
async function every(w: World, who: string, input: Record<string, unknown>): Promise<{ ids: string[]; pages: number; total: number }> {
  const out: string[] = [];
  let cursor: string | undefined;
  for (let pages = 1; ; pages++) {
    const v = await list(w, who, { ...input, ...(cursor === undefined ? {} : { cursor }) });
    out.push(...ids(v));
    if (v.nextCursor === null) return { ids: out, pages, total: v.total };
    cursor = v.nextCursor;
  }
}

describe('what is listed, and in what order', () => {
  const FACTS: Fact[] = [
    { id: idAt(NOW - 5000), type: 'task' }, { id: idAt(NOW - 1000), type: 'task' }, { id: idAt(NOW - 9000), type: 'task', when: '2027-03-01', due: true }, { id: idAt(NOW - 8000), type: 'task', when: '2027-01-05', due: true },
    { id: idAt(NOW - 7000), type: 'task', state: 'superseded', supersededBy: idAt(NOW - 5000) }, { id: idAt(NOW - 6000) }, { id: idAt(NOW - 4000), type: 'question' },
  ];
  it('the open tasks only: dated first and soonest first, overdue among them, then the newest', async () => {
    const w = await start();
    await file(w.graphs, w.graphIds.ann as string, FACTS);
    const v = await list(w, 'ann', { type: 'task' });
    expect(ids(v)).toEqual([idAt(NOW - 8000), idAt(NOW - 9000), idAt(NOW - 1000), idAt(NOW - 5000)]);
    expect(v).toMatchObject({ type: 'task', total: 4, nextCursor: null });
    expect(v.items[0]).toEqual({ scope: { kind: 'personal' }, id: idAt(NOW - 8000), title: idAt(NOW - 8000), summary: `About ${idAt(NOW - 8000)}`, type: 'task', open: true, date: '5 Jan 2027 (due)' });
    expect(v.cut).toBeUndefined();
    expect(ids(await list(w, 'ann', { type: 'question' }))).toEqual([idAt(NOW - 4000)]);
    expect(await list(w, 'ann', { type: 'event' })).toMatchObject({ items: [], total: 0, nextCursor: null });
  });

  it('payments: those still to be paid, and with all the paid ones too', async () => {
    const w = await start();
    await file(w.graphs, w.graphIds.ann as string, [{ id: 'asked', type: 'payment', open: true }, { id: 'paid', type: 'payment' }]);
    expect(ids(await list(w, 'ann', { type: 'payment' }))).toEqual(['asked']);
    const all = await list(w, 'ann', { type: 'payment', all: true });
    expect(all.items.map((f) => [f.id, f.open]).sort()).toEqual([['asked', true], ['paid', undefined]]);
  });

  it('events: those not over, by the person\'s own day, undated ones after; with all, every one', async () => {
    const w = await start();
    await file(w.graphs, w.graphIds.ann as string, [{ id: 'over', type: 'event', when: '2027-01-19' }, { id: 'today', type: 'event', when: '2027-01-20' }, { id: 'running', type: 'event', when: '2027-01-15', until: '2027-01-25' }, { id: 'month', type: 'event', when: '2027-06' }, { id: 'weekly', type: 'event' }]);
    expect(ids(await list(w, 'ann', { type: 'event' }))).toEqual(['running', 'today', 'month', 'weekly']);
    expect(ids(await list(w, 'ann', { type: 'event', all: true }))).toEqual(['running', 'over', 'today', 'month', 'weekly']);
    expect(ids(await list(w, 'ann', { type: 'event', timeZone: 'Pacific/Kiritimati' }))).toEqual(['running', 'month', 'weekly']); // already the 21st there
  });

  it('twenty requests filed under different subjects are all in one list (TY-AC-02)', async () => {
    const w = await start();
    const facts = Array.from({ length: 20 }, (_, i) => ({ id: idAt(NOW - i * 1000), type: 'payment', open: true }));
    await file(w.graphs, w.graphIds.ann as string, facts);
    for (const [i, f] of facts.entries()) must(await write(w.graphs, { version: 1, kind: 'mutation', graphId: w.graphIds.ann as string, ops: [{ op: 'upsertNode', partition: 'category', id: `subject-${i}` }, { op: 'link', item: f.id, category: `subject-${i}` }, { op: 'unlink', item: f.id, category: 'club' }] } as never));
    expect(ids(await list(w, 'ann', { type: 'payment' }))).toEqual(facts.map((f) => f.id));
  });

  it('says what the person has hidden, only to them; if that cannot be read the list is still whole', async () => {
    const resolutions = createMemoryResolutionStore();
    const w = await start({ resolutions });
    const c = await w.circle(1, 'ann', [['bob', 'member']]);
    await file(w.graphs, circleGraphId(c), [{ id: 'subs', type: 'payment', open: true }]);
    const scope = { kind: 'circle', circleId: c };
    must(await w.caci.resolveFact(w.tokens.bob, { scope, id: 'subs', verb: 'paid' }));
    expect((await list(w, 'bob', { type: 'payment', scope })).items[0]?.hidden).toBe(true);
    expect((await list(w, 'ann', { type: 'payment', scope })).items[0]).not.toHaveProperty('hidden');
    const broken = await start({ resolutions: { ...resolutions, listFor: async () => { throw new Error('disk'); } } });
    await file(broken.graphs, broken.graphIds.ann as string, [{ id: 'mine', type: 'task' }]);
    expect(ids(await list(broken, 'ann', { type: 'task' }))).toEqual(['mine']);
  });
});

describe('complete, without a model (TY-08, TY-AC-03)', () => {
  it('in 5,000 facts every open task is reached by paging, the oldest included, once each', async () => {
    const w = await start({ noStatus: true });
    const facts = Array.from({ length: 5000 }, (_, i) => ({ id: idAt(NOW - (5000 - i) * 60_000), ...(i % 40 === 0 ? { type: 'task' } : {}) }));
    await file(w.graphs, w.graphIds.ann as string, facts);
    const tasks = facts.filter((_, i) => i % 40 === 0).map((f) => f.id);
    const got = await every(w, 'ann', { type: 'task' });
    expect(got).toEqual({ ids: [...tasks].reverse(), pages: 7, total: 125 });
    expect(got.ids.at(-1)).toBe(facts[0]?.id);
    expect(w.modelCalls).toEqual([]);
  }, 60_000);

  it('and past the store\'s usual limit of 10,000 in one read', async () => {
    const w = await start({ noStatus: true });
    await file(w.graphs, w.graphIds.ann as string, Array.from({ length: 10_050 }, (_, i) => ({ id: idAt(NOW - i * 1000), type: 'payment' })));
    const v = await list(w, 'ann', { type: 'payment', all: true, limit: 1 });
    expect([v.total, v.cut]).toEqual([10_050, undefined]);
  }, 60_000);

  it('a fact filed between two pages repeats none and hides none', async () => {
    const w = await start();
    const facts = Array.from({ length: 5 }, (_, i) => ({ id: idAt(NOW - 10_000 + i * 1000), type: 'task' }));
    await file(w.graphs, w.graphIds.ann as string, facts);
    const first = await list(w, 'ann', { type: 'task', limit: 2 });
    await file(w.graphs, w.graphIds.ann as string, [{ id: idAt(NOW), type: 'task' }]);
    const second = await list(w, 'ann', { type: 'task', limit: 10, cursor: first.nextCursor });
    expect([...ids(first), ...ids(second)]).toEqual(facts.map((f) => f.id).reverse());
  });
});

describe('only what the person may read (D23, TY-AC-09)', () => {
  it('a circle lists that circle, and mine everything the person can read, each with where it is from', async () => {
    const w = await start();
    const yoga = await w.circle(1, 'ann', [['bob', 'member']]);
    const other = await w.circle(2, 'cat');
    await w.circle(3, 'bob'); // nothing filed there
    await file(w.graphs, circleGraphId(yoga), [{ id: 'mats', type: 'task' }]);
    await file(w.graphs, circleGraphId(other), [{ id: 'secret', type: 'task' }]);
    await file(w.graphs, w.graphIds.bob as string, [{ id: 'bins', type: 'task' }]);
    expect(ids(await list(w, 'bob', { type: 'task' }))).toEqual(['bins']);
    expect(ids(await list(w, 'bob', { type: 'task', scope: { kind: 'circle', circleId: yoga } }))).toEqual(['mats']);
    const mine = await list(w, 'bob', { type: 'task', scope: 'mine' });
    expect(mine.items.map((f) => [f.id, f.scope]).sort()).toEqual([['bins', { kind: 'personal' }], ['mats', { kind: 'circle', circleId: yoga, circleName: 'Circle 1' }]]);
    for (const circleId of [other, 'c9999999999999999']) expect(await w.caci.factsByType(w.tokens.bob, { type: 'task', scope: { kind: 'circle', circleId } })).toEqual({ ok: false, error: { source: 'caci', error: { code: 'NOT_FOUND', message: 'no such circle' } } });
  });

  it('in an individual circle a member gets what is for them, and neither the total nor a page hints at the rest', async () => {
    const w = await start();
    const c = await w.circle(1, 'ann', [['bob', 'member'], ['cat', 'member']], 'individual');
    const uid = (w.graphIds.bob as string).slice('user-'.length);
    must(await w.entries.create({ circleId: c, handle: 'entry_aaaaaa', name: 'Bob', userId: uid, createdAt: NOW } as never) as never);
    await file(w.graphs, circleGraphId(c), [{ id: 'all', type: 'payment', open: true, audience: 'everyone' }, { id: 'bobs', type: 'payment', open: true, audience: 'entry', entry: 'entry_aaaaaa' }, { id: 'cats', type: 'payment', open: true, audience: 'entry', entry: 'entry_bbbbbb' }, { id: 'staff', type: 'payment', open: true }]);
    const scope = { kind: 'circle', circleId: c };
    const bob = await list(w, 'bob', { type: 'payment', scope, limit: 2 });
    expect([ids(bob).sort(), bob.total, bob.nextCursor]).toEqual([['all', 'bobs'], 2, null]);
    expect(JSON.stringify(bob)).not.toMatch(/cats|staff|audience|entry_/);
    expect((await list(w, 'cat', { type: 'payment', scope })).total).toBe(1);
    expect((await list(w, 'ann', { type: 'payment', scope })).total).toBe(4);
  });

  it('a cursor is good only for the person, the list and the brain it was given for', async () => {
    const w = await start();
    const c = await w.circle(1, 'ann', [['bob', 'member']]);
    const scope = { kind: 'circle', circleId: c };
    await file(w.graphs, circleGraphId(c), [{ id: 'a', type: 'task' }, { id: 'b', type: 'task' }]);
    const cursor = (await list(w, 'ann', { type: 'task', scope, limit: 1 })).nextCursor as string;
    expect(cursor).not.toBeNull();
    for (const [who, input] of [['bob', { type: 'task', scope }], ['ann', { type: 'question', scope }], ['ann', { type: 'task', scope, all: true }], ['ann', { type: 'task' }], ['ann', { type: 'task', scope: 'mine' }]] as const) {
      const r = await w.caci.factsByType(w.tokens[who], { ...input, cursor });
      expect(!r.ok && r.error.source === 'caci' && [r.error.error.code, r.error.error.field], JSON.stringify([who, input])).toEqual(['INVALID_INPUT', 'cursor']);
    }
    for (const bad of ['nonsense', `${cursor}A`, Buffer.from('[1]').toString('base64url'), Buffer.from('null').toString('base64url')]) expect((await w.caci.factsByType(w.tokens.ann, { type: 'task', scope, cursor: bad })).ok, bad).toBe(false);
  });

  it('refuses bad input by name, and needs a session', async () => {
    const w = await start();
    for (const [input, field] of [[null, 'type'], [{}, 'type'], [{ type: 'note' }, 'type'], [{ type: 'reminder' }, 'type'], [{ type: 'task', all: 'yes' }, 'all'], [{ type: 'task', limit: 0 }, 'limit'], [{ type: 'task', limit: 101 }, 'limit'], [{ type: 'task', timeZone: 'Mars' }, 'timeZone'], [{ type: 'task', cursor: '' }, 'cursor'], [{ type: 'task', user: 'bob' }, 'user'], [{ type: 'task', scope: { kind: 'other' } }, 'scope']] as const) {
      const r = await w.caci.factsByType(w.tokens.ann, input);
      expect(!r.ok && r.error.source === 'caci' && r.error.error.code, JSON.stringify(input)).toBe('INVALID_INPUT');
      expect(!r.ok && r.error.source === 'caci' && r.error.error.field?.split('.')[0], JSON.stringify(input)).toBe(field);
    }
    const out = await w.caci.factsByType('nobody', { type: 'task' });
    expect(!out.ok && out.error.source === 'caci' && out.error.error.code).toBe('UNAUTHENTICATED');
  });
});
