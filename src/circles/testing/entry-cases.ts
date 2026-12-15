import assert from 'node:assert/strict';
import type { CirclesError } from '../errors.js';
import { MAX_ENTRIES_PER_CIRCLE, type Entry, type EntryStore } from '../entries.js';
import type { Result } from '../result.js';

const C1 = 'c0000000000000001';
const C2 = 'c0000000000000002';
const U1 = 'u0000000000000001';
const U2 = 'u0000000000000002';
const handle = (n: number): string => `entry_${String(n).padStart(6, '0')}`;
const entry = (n: number, extra: Partial<Entry> = {}): Entry => ({ circleId: C1, handle: handle(n), name: `Rider${n}`, createdAt: 1000 + n, ...extra });
const must = async <T>(result: Promise<Result<T, CirclesError>>): Promise<T> => {
  const r = await result;
  assert.ok(r.ok, `expected success, got ${JSON.stringify(r)}`);
  return r.value;
};
/** The code and the field of a refusal. */
const why = async (result: Promise<Result<unknown, CirclesError>>): Promise<string | undefined> => {
  const r = await result;
  return r.ok ? undefined : r.error.field === undefined ? r.error.code : `${r.error.code} ${r.error.field}`;
};
const names = async (store: EntryStore, circleId = C1): Promise<string[]> => (await store.list(circleId)).map((e) => e.name);

export interface EntryStoreCase {
  readonly name: string;
  readonly run: (store: EntryStore, makeAnother: () => Promise<EntryStore>) => Promise<void>;
}

/** What every `EntryStore` must do (R-030 D7, D14, IV-07). */
export function entryStoreCases(): readonly EntryStoreCase[] {
  return [
    {
      name: 'an entry is kept and read back whole, with no userId key when nobody is linked',
      run: async (store) => {
        assert.deepEqual(await must(store.create(entry(1))), entry(1));
        assert.deepEqual(await store.get(C1, handle(1)), entry(1));
        assert.equal('userId' in ((await store.get(C1, handle(1))) as object), false);
        assert.deepEqual(await must(store.create(entry(2, { userId: U1 }))), entry(2, { userId: U1 }));
        assert.equal(await store.get(C1, handle(9)), undefined);
        assert.equal(await store.get(C2, handle(1)), undefined);
      },
    },
    {
      name: 'a name is one of a kind in its circle, ignoring case, width and spacing; another circle may have it',
      run: async (store) => {
        await must(store.create(entry(1, { name: 'Anna  Bell' })));
        for (const name of ['Anna  Bell', 'anna bell', 'ANNA BELL', 'Ａnna Bell']) assert.equal(await why(store.create(entry(2, { name }))), 'CONFLICT name', name);
        assert.equal((await store.list(C1)).length, 1);
        await must(store.create(entry(2, { name: 'Anna Belle' })));
        await must(store.create(entry(1, { circleId: C2, name: 'anna bell' })));
        assert.deepEqual(await names(store, C2), ['anna bell']);
      },
    },
    {
      name: 'a handle is one of a kind in its circle, and the entry that has it is not changed',
      run: async (store) => {
        await must(store.create(entry(1, { userId: U1 })));
        assert.equal(await why(store.create(entry(1, { name: 'Somebody else' }))), 'CONFLICT handle');
        assert.deepEqual(await store.get(C1, handle(1)), entry(1, { userId: U1 }));
      },
    },
    {
      name: 'an entry is found by its name, ignoring case, in its own circle only',
      run: async (store) => {
        await must(store.create(entry(1)));
        assert.equal((await store.findByName(C1, ' rIDER1 '))?.handle, handle(1));
        assert.equal(await store.findByName(C1, 'Rider'), undefined);
        assert.equal(await store.findByName(C1, 'Rider11'), undefined);
        assert.equal(await store.findByName(C2, 'Rider1'), undefined);
      },
    },
    {
      name: 'a circle\'s entries are listed by name, and only its own',
      run: async (store) => {
        for (const [n, name] of [[1, 'zed'], [2, 'Bob'], [3, 'ann'], [4, 'Émile']] as const) await must(store.create(entry(n, { name })));
        await must(store.create(entry(5, { circleId: C2, name: 'Other' })));
        assert.deepEqual(await names(store), ['ann', 'Bob', 'zed', 'Émile']);
        assert.deepEqual(await store.list('c0000000000000009'), []);
      },
    },
    {
      name: 'a rename keeps the handle, the link and the time, and frees the old name',
      run: async (store) => {
        await must(store.create(entry(1, { userId: U1 })));
        await must(store.create(entry(2)));
        assert.deepEqual(await must(store.rename(C1, handle(1), 'Anna')), entry(1, { name: 'Anna', userId: U1 }));
        assert.equal(await store.findByName(C1, 'Rider1'), undefined);
        assert.equal(await why(store.rename(C1, handle(1), 'rider2')), 'CONFLICT name');
        assert.equal((await store.get(C1, handle(1)))?.name, 'Anna');
        assert.equal((await must(store.rename(C1, handle(1), 'ANNA'))).name, 'ANNA'); // its own name in another case
        assert.equal(await why(store.rename(C1, handle(9), 'New')), 'NOT_FOUND');
        assert.equal(await why(store.rename(C2, handle(1), 'New')), 'NOT_FOUND');
        await must(store.create(entry(3, { name: 'Rider1' })));
      },
    },
    {
      name: 'linking, linking to another person and unlinking take effect at once, in that circle only',
      run: async (store) => {
        await must(store.create(entry(1)));
        await must(store.create(entry(1, { circleId: C2 })));
        assert.deepEqual(await store.handlesOf(C1, U1), []);
        assert.deepEqual(await must(store.link(C1, handle(1), U1)), entry(1, { userId: U1 }));
        assert.deepEqual(await store.handlesOf(C1, U1), [handle(1)]);
        assert.deepEqual(await store.handlesOf(C2, U1), []);
        await must(store.link(C1, handle(1), U2));
        assert.deepEqual(await store.handlesOf(C1, U1), []);
        assert.deepEqual(await store.handlesOf(C1, U2), [handle(1)]);
        assert.deepEqual(await must(store.link(C1, handle(1), null)), entry(1));
        assert.deepEqual(await store.handlesOf(C1, U2), []);
        assert.equal(await why(store.link(C1, handle(9), U1)), 'NOT_FOUND');
      },
    },
    {
      name: 'a person may have more than one entry, and has their handles in order',
      run: async (store) => {
        for (const n of [3, 1, 2]) await must(store.create(entry(n, { userId: n === 2 ? U2 : U1 })));
        assert.deepEqual(await store.handlesOf(C1, U1), [handle(1), handle(3)]);
      },
    },
    {
      name: 'a circle holds at most 500 entries, and another circle is not affected',
      run: async (store) => {
        for (let n = 1; n <= MAX_ENTRIES_PER_CIRCLE; n++) await must(store.create(entry(n)));
        assert.equal(await why(store.create(entry(501))), 'LIMIT_REACHED');
        assert.equal((await store.list(C1)).length, MAX_ENTRIES_PER_CIRCLE);
        await must(store.create(entry(501, { circleId: C2 })));
      },
    },
    {
      name: 'of two entries made at once with one name, one is made',
      run: async (store) => {
        const made = await Promise.all([1, 2, 3].map((n) => store.create(entry(n, { name: 'Rider' }))));
        assert.equal(made.filter((r) => r.ok).length, 1);
        assert.equal((await store.list(C1)).length, 1);
      },
    },
    {
      name: 'when an account goes its entries stay in every circle, linked to nobody',
      run: async (store) => {
        await must(store.create(entry(1, { userId: U1 })));
        await must(store.create(entry(2, { userId: U2 })));
        await must(store.create(entry(1, { circleId: C2, userId: U1 })));
        assert.equal(await store.clearUser(U1), 2);
        assert.deepEqual(await store.list(C1), [entry(1), entry(2, { userId: U2 })]);
        assert.deepEqual(await store.list(C2), [entry(1, { circleId: C2 })]);
        assert.equal(await store.clearUser(U1), 0);
      },
    },
    {
      name: 'when a circle goes its entries go, and no other circle\'s',
      run: async (store) => {
        await must(store.create(entry(1, { userId: U1 })));
        await must(store.create(entry(1, { circleId: C2, userId: U1 })));
        assert.equal(await store.removeForCircle(C1), 1);
        assert.deepEqual(await store.list(C1), []);
        assert.deepEqual(await store.handlesOf(C1, U1), []);
        assert.deepEqual(await store.handlesOf(C2, U1), [handle(1)]);
      },
    },
    {
      name: 'what a store returns is a copy, the record given in is not kept, and two stores share nothing',
      run: async (store, makeAnother) => {
        const given = { ...entry(1) };
        const made = await must(store.create(given));
        (given as { name: string }).name = 'changed';
        (made as { name: string }).name = 'changed';
        ((await store.list(C1))[0] as { name: string }).name = 'changed';
        ((await store.get(C1, handle(1))) as { name: string }).name = 'changed';
        assert.deepEqual(await store.get(C1, handle(1)), entry(1));
        assert.deepEqual(await (await makeAnother()).list(C1), []);
      },
    },
  ];
}
