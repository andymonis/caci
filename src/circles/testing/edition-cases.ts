import assert from 'node:assert/strict';
import type { CirclesError } from '../errors.js';
import { MAX_EDITIONS_PER_CIRCLE, type Edition, type EditionStore } from '../editions.js';
import type { Result } from '../result.js';

const C1 = 'c0000000000000001';
const C2 = 'c0000000000000002';
const edition = (label: string, extra: Partial<Edition> = {}): Edition => ({ circleId: C1, label, createdAt: 1000, ...extra });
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
const labels = async (store: EditionStore, circleId = C1): Promise<string[]> => (await store.list(circleId)).map((e) => e.label);

export interface EditionStoreCase {
  readonly name: string;
  readonly run: (store: EditionStore, makeAnother: () => Promise<EditionStore>) => Promise<void>;
}

/** What every `EditionStore` must do (R-029 D6, D15). */
export function editionStoreCases(): readonly EditionStoreCase[] {
  return [
    {
      name: 'an edition is kept and read back whole, with no date key when it has none',
      run: async (store) => {
        assert.deepEqual(await must(store.create(edition('2027'))), edition('2027'));
        assert.deepEqual(await store.get(C1, '2027'), edition('2027'));
        assert.equal('date' in ((await store.get(C1, '2027')) as object), false);
        assert.deepEqual(await must(store.create(edition('2028', { date: '2028-06-04', createdAt: 2000 }))), edition('2028', { date: '2028-06-04', createdAt: 2000 }));
        assert.equal(await store.get(C1, '2029'), undefined);
        assert.equal(await store.get(C2, '2027'), undefined);
      },
    },
    {
      name: 'a label is one of a kind in its circle, the edition that has it is not changed, and another circle may have it',
      run: async (store) => {
        await must(store.create(edition('2027', { date: '2027-06-06' })));
        assert.equal(await why(store.create(edition('2027', { createdAt: 5 }))), 'CONFLICT label');
        assert.deepEqual(await store.get(C1, '2027'), edition('2027', { date: '2027-06-06' }));
        await must(store.create(edition('2027', { circleId: C2 })));
        assert.deepEqual(await labels(store, C2), ['2027']);
      },
    },
    {
      name: 'a circle\'s editions are listed oldest label first, only its own, and the latest is the last label, not the last made',
      run: async (store) => {
        assert.deepEqual(await store.list(C1), []);
        assert.equal(await store.latest(C1), undefined);
        for (const label of ['2028', '2026', '2029', '2027']) await must(store.create(edition(label)));
        assert.equal((await store.latest(C1))?.label, '2029');
        await must(store.create(edition('2030', { circleId: C2 })));
        assert.deepEqual(await labels(store), ['2026', '2027', '2028', '2029']);
        assert.equal((await store.latest(C1))?.label, '2029');
        assert.equal((await store.latest(C2))?.label, '2030');
        for (const label of ['2027-01-14', '2026-12-31', '2027-01-07']) await must(store.create(edition(label, { circleId: 'c0000000000000003' })));
        assert.deepEqual(await labels(store, 'c0000000000000003'), ['2026-12-31', '2027-01-07', '2027-01-14']);
      },
    },
    {
      name: 'a date is set, changed and cleared, in that circle only, and the rest of the edition stays',
      run: async (store) => {
        await must(store.create(edition('2029', { createdAt: 7 })));
        await must(store.create(edition('2029', { circleId: C2 })));
        assert.deepEqual(await must(store.setDate(C1, '2029', '2029-06-03')), edition('2029', { date: '2029-06-03', createdAt: 7 }));
        assert.deepEqual(await must(store.setDate(C1, '2029', '2029-06-10')), edition('2029', { date: '2029-06-10', createdAt: 7 }));
        assert.equal((await store.get(C2, '2029'))?.date, undefined);
        const cleared = await must(store.setDate(C1, '2029', null));
        assert.deepEqual(cleared, edition('2029', { createdAt: 7 }));
        assert.equal('date' in ((await store.get(C1, '2029')) as object), false);
      },
    },
    {
      name: 'setting the date of a missing edition is NOT_FOUND and makes none',
      run: async (store) => {
        assert.equal(await why(store.setDate(C1, '2027', '2027-06-06')), 'NOT_FOUND');
        await must(store.create(edition('2027', { circleId: C2 })));
        assert.equal(await why(store.setDate(C1, '2027', '2027-06-06')), 'NOT_FOUND');
        assert.deepEqual(await store.list(C1), []);
        assert.equal((await store.get(C2, '2027'))?.date, undefined);
      },
    },
    {
      name: `a circle holds at most ${MAX_EDITIONS_PER_CIRCLE} editions, and another circle is not affected`,
      run: async (store) => {
        const day = (n: number): string => new Date(Date.UTC(2000, 0, 1 + 7 * n)).toISOString().slice(0, 10);
        for (let n = 0; n < MAX_EDITIONS_PER_CIRCLE; n++) await must(store.create(edition(day(n))));
        assert.equal(await why(store.create(edition(day(MAX_EDITIONS_PER_CIRCLE)))), 'LIMIT_REACHED');
        assert.equal((await store.list(C1)).length, MAX_EDITIONS_PER_CIRCLE);
        await must(store.create(edition('2027', { circleId: C2 })));
      },
    },
    {
      name: 'of two editions made at once with one label, one is made',
      run: async (store) => {
        const made = await Promise.all([1, 2, 3].map((n) => store.create(edition('2028', { createdAt: n }))));
        assert.equal(made.filter((r) => r.ok).length, 1);
        assert.deepEqual(await labels(store), ['2028']);
      },
    },
    {
      name: 'when a circle goes its editions go, and no other circle\'s',
      run: async (store) => {
        for (const label of ['2027', '2028']) await must(store.create(edition(label)));
        await must(store.create(edition('2027', { circleId: C2 })));
        assert.equal(await store.removeForCircle(C1), 2);
        assert.deepEqual(await store.list(C1), []);
        assert.equal(await store.latest(C1), undefined);
        assert.deepEqual(await labels(store, C2), ['2027']);
        assert.equal(await store.removeForCircle(C1), 0);
      },
    },
    {
      name: 'what a store returns is a copy, the record given in is not kept, and two stores share nothing',
      run: async (store, makeAnother) => {
        const given = edition('2027', { date: '2027-06-06' });
        const made = await must(store.create(given));
        (given as { date: string }).date = 'changed';
        (made as { date: string }).date = 'changed';
        ((await store.list(C1))[0] as { date: string }).date = 'changed';
        ((await store.get(C1, '2027')) as { date: string }).date = 'changed';
        ((await store.latest(C1)) as { date: string }).date = 'changed';
        assert.equal((await store.get(C1, '2027'))?.date, '2027-06-06');
        const other = await makeAnother();
        assert.deepEqual(await other.list(C1), []);
      },
    },
  ];
}
