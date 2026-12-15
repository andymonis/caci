import { afterEach, describe, expect, it } from 'vitest';
import { CIRCLE_ROLES } from '../circles/index.js';
import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';
import { createGraph, query, write, type StorageAdapter } from '../graph_store/index.js';
import { authoriseBrain, createScopeResolver, PERSONAL, type Scope } from './index.js';
import { cid, world, type World } from './scopes.test-util.js';

const kept: World[] = [];
afterEach(() => {
  for (const w of kept.splice(0)) w.dispose();
});
const make = (kind: 'memory' | 'sqlite') => {
  const w = world(kind);
  kept.push(w);
  return { w, r: createScopeResolver({ users: w.users as never, store: w.store }) };
};
const circle = (id: string): Scope => ({ kind: 'circle', circleId: id });
const fail = (r: { ok: boolean; error?: unknown }) => (r.ok ? undefined : r.error);
const NO_CIRCLE = { code: 'NOT_FOUND', message: 'no such circle' };

describe('the access table', () => {
  it('every role reads; owner, manager and member capture; an observer reads and does not capture', () => {
    const expected: Record<string, [boolean, boolean]> = { owner: [true, true], manager: [true, true], member: [true, true], observer: [true, false] };
    for (const role of CIRCLE_ROLES) {
      expect([authoriseBrain(role, 'read'), authoriseBrain(role, 'capture')], role).toEqual(expected[role]);
    }
    expect(Object.keys(expected).sort()).toEqual([...CIRCLE_ROLES].sort());
  });

  it('anything not in the table is refused: unknown roles and actions, lookalikes, non-text values', () => {
    for (const role of [undefined, null, 5, '', 'admin', 'Owner', 'owner ', 'user', {}, ['owner'], '__proto__', 'constructor', 'toString']) {
      for (const action of ['read', 'capture']) expect(authoriseBrain(role, action), `${String(role)} ${action}`).toBe(false);
    }
    for (const action of [undefined, null, '', 'edit', 'delete', 'Read', 'read ', 5, {}, '__proto__']) expect(authoriseBrain('owner', action), String(action)).toBe(false);
  });
});

describe.each(['memory', 'sqlite'] as const)('resolving a scope over the %s circle store', (kind) => {
  it('personal is the caller\'s own graph, for both actions, and asks the circle store nothing', async () => {
    const { w, r } = make(kind);
    for (const action of ['read', 'capture'] as const) {
      const got = await r.resolve(w.token('ann'), PERSONAL, action);
      expect(got).toEqual({ ok: true, value: { userId: w.id('ann'), scope: { kind: 'personal' }, graphId: `user-${w.id('ann')}`, provenance: { kind: 'personal' }, whole: true, reader: expect.any(Function) } });
    }
    expect(w.calls).toEqual([]);
    const own = await r.resolve(w.token('ann'), PERSONAL, 'read');
    expect(Object.isFrozen((own as { value: object }).value) && Object.isFrozen((own as { value: { provenance: object } }).value.provenance)).toBe(true);
  });

  it('a circle gives its graph, its provenance with the circle\'s name, and the person\'s role', async () => {
    const { w, r } = make(kind);
    const c = await w.circle(1, 'ann', [['bob', 'member']]);
    const got = await r.resolve(w.token('bob'), circle(c), 'capture');
    expect(got).toEqual({ ok: true, value: { userId: w.id('bob'), scope: { kind: 'circle', circleId: c }, graphId: `circle-${c}`, provenance: { kind: 'circle', circleId: c, circleName: 'Circle 1' }, role: 'member', visibility: 'shared', whole: true, reader: expect.any(Function) } });
    expect(Object.isFrozen((got as { value: object }).value)).toBe(true);
  });

  it('owner, manager and member may capture and read; an observer may read and gets the one not-found for capture', async () => {
    const { w, r } = make(kind);
    const c = await w.circle(1, 'ann', [['bob', 'manager'], ['cat', 'member'], ['dan', 'observer']]);
    for (const who of ['ann', 'bob', 'cat']) {
      expect((await r.resolve(w.token(who), circle(c), 'read')).ok, who).toBe(true);
      expect((await r.resolve(w.token(who), circle(c), 'capture')).ok, who).toBe(true);
    }
    expect((await r.resolve(w.token('dan'), circle(c), 'read')).ok).toBe(true);
    expect(fail(await r.resolve(w.token('dan'), circle(c), 'capture'))).toEqual(NO_CIRCLE);
  });

  it('a stranger, a person in another circle only, a made-up circle and a malformed one all get the same answer', async () => {
    const { w, r } = make(kind);
    const c = await w.circle(1, 'ann', [['bob', 'member']]);
    await w.circle(2, 'eve', []);
    const answers = [
      await r.resolve(w.token('cat'), circle(c), 'read'),
      await r.resolve(w.token('eve'), circle(c), 'read'),
      await r.resolve(w.token('bob'), circle(cid(9)), 'read'),
      await r.resolve(w.token('bob'), circle('c-not-an-id'), 'read'),
      await r.resolve(w.token('bob'), circle(c.toUpperCase()), 'read'),
      await r.resolve(w.token('bob'), { kind: 'circle', circleId: 5 as never }, 'read'),
    ];
    for (const a of answers) expect(a).toEqual({ ok: false, error: NO_CIRCLE });
  });

  it('the role is read on every call: a demotion, removal and promotion take effect at once', async () => {
    const { w, r } = make(kind);
    const c = await w.circle(1, 'ann', [['bob', 'member']]);
    expect((await r.resolve(w.token('bob'), circle(c), 'capture')).ok).toBe(true);
    await w.store.changeRole(c, w.id('bob'), 'observer');
    expect(fail(await r.resolve(w.token('bob'), circle(c), 'capture'))).toEqual(NO_CIRCLE);
    expect((await r.resolve(w.token('bob'), circle(c), 'read')).ok).toBe(true);
    await w.store.changeRole(c, w.id('bob'), 'manager');
    expect((await r.resolve(w.token('bob'), circle(c), 'capture')).ok).toBe(true);
    await w.store.removeMember(c, w.id('bob'));
    expect(fail(await r.resolve(w.token('bob'), circle(c), 'read'))).toEqual(NO_CIRCLE);
    expect(w.calls.filter((x) => x === 'membershipOf')).toHaveLength(5);
  });

  it('a deleted circle reads as not found even for its former owner', async () => {
    const { w, r } = make(kind);
    const c = await w.circle(1, 'ann', []);
    await w.store.deleteCircle(c);
    expect(fail(await r.resolve(w.token('ann'), circle(c), 'read'))).toEqual(NO_CIRCLE);
  });

  it('a session that does not work is UNAUTHENTICATED and nothing else is asked', async () => {
    const { w, r } = make(kind);
    const c = await w.circle(1, 'ann', []);
    w.calls.length = 0;
    for (const token of [undefined, 'nope', 5, null, 'tok-zed']) {
      expect(await r.resolve(token, circle(c), 'read'), String(token)).toEqual({ ok: false, error: { code: 'UNAUTHENTICATED', message: 'not signed in' } });
      expect(await r.resolve(token, PERSONAL, 'read')).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    }
    w.forget('ann');
    expect(await r.resolve(w.token('ann'), circle(c), 'read')).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    expect(w.calls).toEqual([]);
    expect(await r.who('tok-zed')).toMatchObject({ ok: false });
    expect(await r.who(w.token('bob'))).toEqual({ ok: true, value: w.id('bob') });
  });

  it('a scope that is not one of the two shapes is refused, and asks the circle store nothing', async () => {
    const { w, r } = make(kind);
    for (const bad of [undefined, null, 'personal', 5, {}, { kind: 'mine' }]) {
      expect(await r.resolve(w.token('ann'), bad as never, 'read'), JSON.stringify(bad)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', field: 'scope' } });
    }
    expect(w.calls).toEqual([]);
  });
});

describe('failures are one fixed message', () => {
  const broken = (what: string) => {
    const w = world('memory');
    kept.push(w);
    const secret = 'disk exploded at /secret/path';
    const store = {
      membershipOf: async () => {
        if (what === 'membership') throw new Error(secret);
        return { circleId: cid(1), userId: w.id('ann'), role: 'owner', joinedAt: 1 };
      },
      getCircle: async () => {
        if (what === 'circle') throw new Error(secret);
        return undefined;
      },
      listCirclesOf: async () => ({ items: [], nextCursor: null }),
    };
    return { w, r: createScopeResolver({ users: w.users as never, store: store as never }), secret };
  };

  it('a store that throws', async () => {
    for (const what of ['membership', 'circle']) {
      const { w, r, secret } = broken(what);
      const got = await r.resolve(w.token('ann'), circle(cid(1)), 'read');
      expect(got).toEqual({ ok: false, error: { code: 'STORAGE_ERROR', message: 'the scopes service could not complete the request' } });
      expect(JSON.stringify(got)).not.toContain(secret);
    }
  });

  it('a circle the store cannot find after membership is not found', async () => {
    const { w, r } = broken('none');
    expect(await r.resolve(w.token('ann'), circle(cid(1)), 'read')).toEqual({ ok: false, error: NO_CIRCLE });
  });

  it('a user service that throws, or answers with something other than "not signed in", is a storage failure and not a sign-out', async () => {
    const store = { membershipOf: async () => undefined, getCircle: async () => undefined, listCirclesOf: async () => ({ items: [], nextCursor: null }) };
    const throwing = createScopeResolver({ users: { resolve: async () => { throw new Error('x'); } } as never, store });
    expect(await throwing.resolve('t', PERSONAL, 'read')).toMatchObject({ ok: false, error: { code: 'STORAGE_ERROR' } });
    const odd = createScopeResolver({ users: { resolve: async () => ({ ok: false, error: { code: 'STORAGE_ERROR', message: 'y' } }) } as never, store });
    expect(await odd.resolve('t', PERSONAL, 'read')).toMatchObject({ ok: false, error: { code: 'STORAGE_ERROR', message: 'the scopes service could not complete the request' } });
    const badId = createScopeResolver({ users: { resolve: async () => ({ ok: true, value: { user: { id: 'nope' } } }) } as never, store });
    expect(await badId.resolve('t', PERSONAL, 'read')).toMatchObject({ ok: false, error: { code: 'STORAGE_ERROR' } });
  });

  it('construction needs both a user controller and a circle store', () => {
    const w0 = world('memory');
    kept.push(w0);
    expect(() => createScopeResolver({} as never)).toThrow(TypeError);
    expect(() => createScopeResolver({ users: { resolve: async () => ({}) } } as never)).toThrow(TypeError);
    expect(() => createScopeResolver({ users: { resolve: async () => ({}) }, store: { membershipOf: async () => undefined, getCircle: async () => undefined } } as never)).toThrow(TypeError);
    for (const maxScopes of [0, -1, 1.5, Number.NaN]) expect(() => createScopeResolver({ users: w0.users as never, store: w0.store, maxScopes })).toThrow(TypeError);
  });
});

describe.each(['memory', 'sqlite'] as const)('the scopes a person may read, over the %s circle store', (kind) => {
  it('their own brain first, then every circle they are in whatever the role, by circle id, with names and roles', async () => {
    const { w, r } = make(kind);
    await w.circle(3, 'ann', [['bob', 'observer']]);
    await w.circle(1, 'ann', [['bob', 'owner']]);
    await w.circle(2, 'cat', []);
    const got = await r.readable(w.token('bob'));
    expect(got).toEqual({
      ok: true,
      value: [
        { userId: w.id('bob'), scope: { kind: 'personal' }, graphId: `user-${w.id('bob')}`, provenance: { kind: 'personal' }, whole: true, reader: expect.any(Function) },
        { userId: w.id('bob'), scope: { kind: 'circle', circleId: cid(1) }, graphId: `circle-${cid(1)}`, provenance: { kind: 'circle', circleId: cid(1), circleName: 'Circle 1' }, role: 'owner', visibility: 'shared', whole: true, reader: expect.any(Function) },
        { userId: w.id('bob'), scope: { kind: 'circle', circleId: cid(3) }, graphId: `circle-${cid(3)}`, provenance: { kind: 'circle', circleId: cid(3), circleName: 'Circle 3' }, role: 'observer', visibility: 'shared', whole: true, reader: expect.any(Function) },
      ],
    });
    const v = (got as { value: readonly object[] }).value;
    expect(Object.isFrozen(v) && v.every((x) => Object.isFrozen(x))).toBe(true);
  });

  it('a person in no circle has only their own brain, and the circle store is asked once for their circles', async () => {
    const { w, r } = make(kind);
    await w.circle(1, 'ann', []);
    w.calls.length = 0;
    const got = await r.readable(w.token('dan'));
    expect(got).toMatchObject({ ok: true, value: [{ scope: { kind: 'personal' } }] });
    expect((got as unknown as { value: unknown[] }).value).toHaveLength(1);
    expect(w.calls).toEqual(['listCirclesOf']);
  });

  it('is read from the store every time: a removal and a new circle show on the next call', async () => {
    const { w, r } = make(kind);
    const c = await w.circle(1, 'ann', [['bob', 'member']]);
    expect((await r.readable(w.token('bob'))) as unknown as { value: unknown[] }).toMatchObject({ value: { length: 2 } });
    await w.store.removeMember(c, w.id('bob'));
    expect((await r.readable(w.token('bob'))) as unknown as { value: unknown[] }).toMatchObject({ value: { length: 1 } });
    await w.circle(2, 'bob', []);
    expect((await r.readable(w.token('bob'))) as unknown as { value: unknown[] }).toMatchObject({ value: { length: 2 } });
  });

  it('more than the limit is refused with the number, never cut short; exactly the limit is fine', async () => {
    const w = world(kind);
    kept.push(w);
    for (let n = 1; n <= 3; n++) await w.circle(n, 'ann', []);
    const exact = createScopeResolver({ users: w.users as never, store: w.store, maxScopes: 4 });
    expect(((await exact.readable(w.token('ann'))) as unknown as { value: unknown[] }).value).toHaveLength(4);
    const tight = createScopeResolver({ users: w.users as never, store: w.store, maxScopes: 3 });
    const refused = await tight.readable(w.token('ann'));
    expect(refused).toEqual({ ok: false, error: { code: 'LIMIT_REACHED', message: 'you are in more circles than can be combined in one view (at most 2): choose one circle' } });
  });

  it('pages through more circles than one page of the store', async () => {
    const w = world(kind);
    kept.push(w);
    for (let n = 1; n <= 130; n++) await w.store.createCircle({ id: cid(n), name: `Circle ${n}`, visibility: 'shared', createdAt: 1 }, w.id('ann'), { maxCirclesPerUser: 1000 });
    const big = createScopeResolver({ users: w.users as never, store: w.store, maxScopes: 200 });
    const got = (await big.readable(w.token('ann'))) as unknown as { value: Array<{ scope: { circleId?: string } }> };
    expect(got.value).toHaveLength(131);
    expect(w.calls.filter((c) => c === 'listCirclesOf')).toHaveLength(2); // 100 and 30
    expect(got.value.slice(1).map((s) => s.scope.circleId)).toEqual(Array.from({ length: 130 }, (_, i) => cid(i + 1)));
  }, 30_000);

  it('by default the personal brain and 24 circles are combined, and 25 circles are refused', async () => {
    const w = world(kind);
    kept.push(w);
    for (let n = 1; n <= 24; n++) await w.store.createCircle({ id: cid(n), name: `Circle ${n}`, visibility: 'shared', createdAt: 1 }, w.id('ann'), { maxCirclesPerUser: 1000 });
    const r = createScopeResolver({ users: w.users as never, store: w.store });
    expect(((await r.readable(w.token('ann'))) as unknown as { value: unknown[] }).value).toHaveLength(25);
    await w.store.createCircle({ id: cid(25), name: 'Circle 25', visibility: 'shared', createdAt: 1 }, w.id('ann'), { maxCirclesPerUser: 1000 });
    expect(await r.readable(w.token('ann'))).toMatchObject({ ok: false, error: { code: 'LIMIT_REACHED' } });
  });

  it('a session that does not work is unauthenticated and the circle store is not asked', async () => {
    const { w, r } = make(kind);
    w.calls.length = 0;
    expect(await r.readable('nope')).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    expect(w.calls).toEqual([]);
  });
});

describe('the list of readable scopes fails closed', () => {
  const resolverWith = (listCirclesOf: (p: { limit: number; cursor: string | null }) => unknown) => {
    const w = world('memory');
    kept.push(w);
    return { w, r: createScopeResolver({ users: w.users as never, store: { membershipOf: async () => undefined, getCircle: async () => undefined, listCirclesOf } as never }) };
  };
  it('a store that throws is the fixed message and never the thrown text', async () => {
    const { w, r } = resolverWith(async () => { throw new Error('disk /secret'); });
    const got = await r.readable(w.token('ann'));
    expect(got).toEqual({ ok: false, error: { code: 'STORAGE_ERROR', message: 'the scopes service could not complete the request' } });
  });
  it('a cursor that repeats is a failure, not a loop', async () => {
    let calls = 0;
    const { w, r } = resolverWith(async () => (calls++, { items: [], nextCursor: 'same' }));
    expect(await r.readable(w.token('ann'))).toMatchObject({ ok: false, error: { code: 'STORAGE_ERROR' } });
    expect(calls).toBe(2);
  });
});


for (const kind of ['memory', 'sqlite'] as const) {
  describe(`an individual circle (R-030 D9, D15, ${kind})`, () => {
    const people = [['bob', 'manager'], ['cat', 'member'], ['dan', 'observer']] as const;
    /** What each fact of a small brain is called, as read through a resolution. */
    const read = async (scope: { graphId: string; reader: (a: StorageAdapter) => StorageAdapter }, graphs: StorageAdapter): Promise<string[]> => {
      const r = await query(scope.reader(graphs), { version: 1, graphId: scope.graphId, from: { all: true }, return: { shape: 'ids' } });
      if (!r.ok || !('ids' in r.value)) throw new Error('the read failed');
      return r.value.ids.map((n) => n.id);
    };
    const set = async (visibility: 'individual' | 'shared') => {
      const { w, r } = make(kind);
      await w.circle(1, 'ann', people, visibility);
      const graphs = createMemoryAdapter();
      await createGraph(graphs, `circle-${cid(1)}`);
      const fact = (id: string, data: object) => [{ op: 'upsertNode', partition: 'item', id, data }, { op: 'link', item: id, category: 'ride' }];
      const done = await write(graphs, { version: 1, kind: 'mutation', graphId: `circle-${cid(1)}`, ops: [{ op: 'upsertNode', partition: 'category', id: 'ride' }, ...fact('a-all', { audience: 'everyone' }), ...fact('b-entry', { audience: 'entry', entry: 'entry_1' }), ...fact('c-org', { audience: 'organisers' }), ...fact('d-none', {})] });
      if (!done.ok) throw new Error('the write failed');
      return { w, r, graphs };
    };

    it('owners and managers read the whole brain with the adapter itself; a member and an observer read what is for everyone', async () => {
      const { w, r, graphs } = await set('individual');
      for (const name of ['ann', 'bob', 'cat', 'dan']) {
        const organiser = name === 'ann' || name === 'bob';
        const one = await r.resolve(w.token(name), circle(cid(1)), 'read');
        const all = await r.readable(w.token(name));
        if (!one.ok || !all.ok) throw new Error('not resolved');
        for (const scope of [one.value, all.value[1] as typeof one.value]) {
          expect(scope.whole, name).toBe(organiser);
          expect(scope.reader(graphs) === graphs, name).toBe(organiser);
          expect(await read(scope, graphs), name).toEqual(organiser ? ['a-all', 'b-entry', 'c-org', 'd-none', 'ride'] : ['a-all', 'ride']);
        }
        expect(all.value[0]).toMatchObject({ scope: PERSONAL, whole: true });
        expect(all.value[0]?.reader(graphs)).toBe(graphs);
      }
    });

    it('in a shared circle everyone reads with the adapter itself, so nothing is different for them', async () => {
      const { w, r, graphs } = await set('shared');
      for (const name of ['ann', 'bob', 'cat', 'dan']) {
        const one = await r.resolve(w.token(name), circle(cid(1)), 'read');
        expect(one.ok && one.value.whole && one.value.reader(graphs) === graphs, name).toBe(true);
      }
    });

    it('a member may not capture into it, and a stranger may do nothing: the one not-found', async () => {
      const { w, r } = await set('individual');
      for (const name of ['ann', 'bob']) expect((await r.resolve(w.token(name), circle(cid(1)), 'capture')).ok, name).toBe(true);
      for (const name of ['cat', 'dan', 'eve']) expect(fail(await r.resolve(w.token(name), circle(cid(1)), 'capture')), name).toEqual(NO_CIRCLE);
      expect(fail(await r.resolve(w.token('eve'), circle(cid(1)), 'read'))).toEqual(NO_CIRCLE);
    });

    it('a promotion or demotion changes what is read at the next resolution, and one resolution keeps one view', async () => {
      const { w, r, graphs } = await set('individual');
      const now = async () => {
        const one = await r.resolve(w.token('cat'), circle(cid(1)), 'read');
        if (!one.ok) throw new Error('not resolved');
        return one.value;
      };
      const first = await now();
      expect(first.reader(graphs)).toBe(first.reader(graphs));
      expect((await now()).reader(graphs)).not.toBe(first.reader(graphs));
      await w.store.changeRole(cid(1), w.id('cat'), 'manager');
      expect((await read(await now(), graphs)).length).toBe(5);
      await w.store.changeRole(cid(1), w.id('cat'), 'member');
      expect(await read(await now(), graphs)).toEqual(['a-all', 'ride']);
    });
  });
}

it('a circle whose visibility is missing or unknown is treated as individual', async () => {
  const { w } = make('memory');
  await w.circle(1, 'ann', [['cat', 'member']]);
  for (const visibility of [undefined, 'public', null]) {
    const store = { ...w.store, membershipOf: w.store.membershipOf, listCirclesOf: async (...a: Parameters<typeof w.store.listCirclesOf>) => { const p = await w.store.listCirclesOf(...a); return { ...p, items: p.items.map((s) => ({ ...s, circle: { ...s.circle, visibility } })) }; }, getCircle: async (id: string) => ({ ...(await w.store.getCircle(id)), visibility }) };
    const r = createScopeResolver({ users: w.users as never, store: store as never });
    expect(await r.resolve(w.token('cat'), circle(cid(1)), 'read')).toMatchObject({ ok: true, value: { whole: false } });
    expect(await r.readable(w.token('cat'))).toMatchObject({ ok: true, value: [{ whole: true }, { whole: false }] });
    expect(fail(await r.resolve(w.token('cat'), circle(cid(1)), 'capture'))).toEqual(NO_CIRCLE);
    expect(await r.resolve(w.token('ann'), circle(cid(1)), 'read')).toMatchObject({ ok: true, value: { whole: true } });
  }
});
