import assert from 'node:assert/strict';
import { MAX_NOTES_PER_ENTRY, type EntryNote, type EntryNoteStore } from '../entry-notes.js';

const C1 = 'c0000000000000001';
const C2 = 'c0000000000000002';
const H1 = 'entry_aaaaaa';
const H2 = 'entry_bbbbbb';
const U1 = 'u0000000000000001';
const U2 = 'u0000000000000002';
const note = (n: number, extra: Partial<EntryNote> = {}): EntryNote => ({ id: `n${String(n).padStart(16, '0')}`, circleId: C1, handle: H1, text: `Comment ${n}`, userId: U1, at: 1000 + n, ...extra });
const without = (n: EntryNote): EntryNote => ({ id: n.id, circleId: n.circleId, handle: n.handle, text: n.text, at: n.at });
const ids = (notes: readonly EntryNote[]): string[] => notes.map((n) => n.id);

export interface EntryNoteStoreCase {
  readonly name: string;
  readonly run: (store: EntryNoteStore, makeAnother: () => Promise<EntryNoteStore>) => Promise<void>;
}

/** What every `EntryNoteStore` must do (R-030 D18, IV-07). */
export function entryNoteStoreCases(): readonly EntryNoteStoreCase[] {
  return [
    {
      name: 'a comment is kept whole and listed on its own entry in its own circle only, oldest first',
      run: async (store) => {
        for (const n of [note(2), note(1), note(3, { handle: H2 }), note(4, { circleId: C2 }), note(6, { at: 1001 })]) assert.deepEqual(await store.add(n), { ok: true, value: n });
        assert.deepEqual(await store.list(C1, H1), [note(1), note(6, { at: 1001 }), note(2)]);
        assert.deepEqual(ids(await store.list(C1, H2)), [note(3).id]);
        assert.deepEqual(ids(await store.list(C2, H1)), [note(4).id]);
        assert.deepEqual(await store.list(C2, H2), []);
      },
    },
    {
      name: 'odd text comes back unchanged',
      run: async (store) => {
        const text = 'line one\nline two\t<b>"x"</b> \u{1F6B4} Émile';
        await store.add(note(1, { text }));
        assert.equal((await store.list(C1, H1))[0]?.text, text);
      },
    },
    {
      name: 'an id that exists is CONFLICT and the first comment stays',
      run: async (store) => {
        await store.add(note(1));
        const r = await store.add(note(1, { text: 'other', handle: H2 }));
        assert.equal(r.ok ? 'ok' : r.error.code, 'CONFLICT');
        assert.deepEqual(await store.list(C1, H1), [note(1)]);
        assert.deepEqual(await store.list(C1, H2), []);
      },
    },
    {
      name: 'an entry has at most 100 comments, removing one makes room, and another entry is not affected',
      run: async (store) => {
        for (let n = 1; n <= MAX_NOTES_PER_ENTRY; n++) assert.ok((await store.add(note(n))).ok);
        const over = await store.add(note(101));
        assert.equal(over.ok ? 'ok' : over.error.code, 'LIMIT_REACHED');
        assert.ok((await store.add(note(102, { handle: H2 }))).ok);
        assert.equal(await store.remove(C1, H1, note(1).id), true);
        assert.ok((await store.add(note(101))).ok);
      },
    },
    {
      name: 'a comment is removed only by its circle, its entry and its id together',
      run: async (store) => {
        await store.add(note(1));
        assert.equal(await store.remove(C2, H1, note(1).id), false);
        assert.equal(await store.remove(C1, H2, note(1).id), false);
        assert.equal(await store.remove(C1, H1, note(2).id), false);
        assert.equal((await store.list(C1, H1)).length, 1);
        assert.equal(await store.remove(C1, H1, note(1).id), true);
        assert.equal(await store.remove(C1, H1, note(1).id), false);
      },
    },
    {
      name: 'when an account goes its comments stay without a writer, and only its own',
      run: async (store) => {
        await store.add(note(1));
        await store.add(note(2, { userId: U2 }));
        assert.equal(await store.clearUser(U1), 1);
        assert.deepEqual(await store.list(C1, H1), [without(note(1)), note(2, { userId: U2 })]);
      },
    },
    {
      name: 'when a circle goes its comments go, and no other circle\'s',
      run: async (store) => {
        await store.add(note(1));
        await store.add(note(2, { circleId: C2 }));
        assert.equal(await store.removeForCircle(C1), 1);
        assert.deepEqual(await store.list(C1, H1), []);
        assert.equal((await store.list(C2, H1)).length, 1);
      },
    },
    {
      name: 'what a store returns is a copy, and two stores share nothing',
      run: async (store, makeAnother) => {
        await store.add(note(1));
        ((await store.list(C1, H1))[0] as { text: string }).text = 'changed';
        assert.deepEqual(await store.list(C1, H1), [note(1)]);
        assert.deepEqual(await (await makeAnother()).list(C1, H1), []);
      },
    },
  ];
}
