import { describe, expect, it } from 'vitest';
import { addMember, world } from './controller.test-util.js';
import { runEntryNoteStoreConformance } from './testing/index.js';
import { createEntryController, createMemoryEntryNoteStore, createMemoryEntryStore, parseEntryNote, type EntryController, type EntryNoteStore, type EntryStore } from './index.js';

type Answer = { ok: boolean; value?: unknown; error?: { code: string; message: string; field?: string } };
const must = async <T>(p: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>): Promise<T> => {
  const r = await p;
  if (!r.ok) throw new Error(`expected success: ${JSON.stringify(r.error)}`);
  return r.value;
};
const errorOf = (r: Answer) => (r.ok ? undefined : r.error);
const NO_CIRCLE = { code: 'NOT_FOUND', message: 'no such circle' };

/** ann owns the ride, bob manages it, cat and dan are members, eve observes; fay is in another circle only. */
async function ride(visibility: 'individual' | 'shared' = 'individual', more: { entries?: EntryStore; notes?: EntryNoteStore; newHandle?: (word: string) => string } = {}) {
  const w = world();
  const person = (name: string) => ({ id: w.id(name), username: name, displayName: `Display ${name}` });
  const names = ['ann', 'bob', 'cat', 'dan', 'eve', 'fay'];
  const entries = more.entries ?? createMemoryEntryStore();
  const c: EntryController = createEntryController({
    users: { resolve: async (t: unknown) => { const n = names.find((x) => t === w.token(x)); return n === undefined ? { ok: false, error: { code: 'UNAUTHENTICATED', message: 'not signed in' } } : { ok: true, value: { user: person(n), graphId: 'x' } }; } } as never,
    directory: { get: async (id: string) => names.map(person).find((p) => p.id === id) as never },
    circles: w.store,
    entries,
    notes: more.notes ?? createMemoryEntryNoteStore(),
    clock: () => 7,
    ...(more.newHandle === undefined ? {} : { newHandle: more.newHandle }),
  });
  const id = (await must(w.controller.create(w.token('ann'), { name: 'Ride', visibility }))).id;
  await addMember(w, id, 'bob', 'manager');
  for (const n of ['cat', 'dan']) await addMember(w, id, n, 'member');
  await addMember(w, id, 'eve', 'observer');
  return { w, c, id, entries, t: (n: string) => w.token(n) };
}

describe('entries (R-030 D7, D14)', () => {
  it('an owner and a manager make them, list them by name, rename and link them', async () => {
    const { w, c, id, t } = await ride();
    const one = await must(c.create(t('ann'), id, { name: ' Rider2 ' }));
    expect(one).toEqual({ handle: expect.stringMatching(/^entry_[a-z0-9]{6}$/), name: 'Rider2', createdAt: 7 });
    const two = await must(c.create(t('bob'), id, { name: 'Rider1', word: 'rider' }));
    expect(two.handle).toMatch(/^rider_[a-z0-9]{6}$/);
    expect(await must(c.link(t('bob'), id, two.handle, { userId: w.id('cat') }))).toEqual({ ...two, person: { userId: w.id('cat'), username: 'cat', displayName: 'Display cat' } });
    expect(await must(c.rename(t('ann'), id, two.handle, { name: 'Cat' }))).toMatchObject({ handle: two.handle, name: 'Cat', person: { username: 'cat' } });
    for (const who of ['ann', 'bob']) expect((await must(c.list(t(who), id))).items.map((e) => e.name)).toEqual(['Cat', 'Rider2']);
    expect(await must(c.unlink(t('ann'), id, two.handle))).toEqual({ ...two, name: 'Cat' });
  });

  it('a member is given their own entries and nothing that says there are others; an observer none', async () => {
    const { w, c, id, t } = await ride();
    const made = [];
    for (const name of ['Rider1', 'Rider2', 'Rider3']) made.push(await must(c.create(t('ann'), id, { name })));
    for (const who of ['cat', 'dan', 'eve']) expect(await must(c.list(t(who), id))).toEqual({ items: [] });
    await must(c.link(t('ann'), id, made[0]?.handle, { userId: w.id('cat') }));
    await must(c.link(t('ann'), id, made[1]?.handle, { userId: w.id('dan') }));
    await must(c.link(t('ann'), id, made[2]?.handle, { userId: w.id('eve') }));
    expect(await must(c.list(t('cat'), id))).toEqual({ items: [{ handle: made[0]?.handle, name: 'Rider1', createdAt: 7 }] });
    expect(await must(c.list(t('eve'), id))).toEqual({ items: [] });
  });

  it('a member and an observer may change nothing, with one answer whether or not the entry exists', async () => {
    const { w, c, id, t } = await ride();
    const made = await must(c.create(t('ann'), id, { name: 'Rider1' }));
    for (const who of ['cat', 'eve']) {
      for (const handle of [made.handle, 'entry_zzzzzz', 'nonsense']) {
        for (const r of [await c.create(t(who), id, { name: 'Rider1' }), await c.rename(t(who), id, handle, { name: 'x' }), await c.link(t(who), id, handle, { userId: w.id(who) }), await c.unlink(t(who), id, handle)]) expect(errorOf(r as Answer)).toEqual({ code: 'FORBIDDEN', message: 'your role in this circle does not allow that' });
      }
    }
  });

  it('a person outside the circle, a made-up circle and no session learn nothing', async () => {
    const { w, c, id, t } = await ride();
    const made = await must(c.create(t('ann'), id, { name: 'Rider1' }));
    const calls = (token: unknown, circle: unknown) => [c.list(token, circle), c.create(token, circle, { name: 'x' }), c.rename(token, circle, made.handle, { name: 'x' }), c.link(token, circle, made.handle, { userId: w.id('cat') }), c.unlink(token, circle, made.handle)];
    for (const r of await Promise.all([...calls(t('fay'), id), ...calls(t('ann'), 'c0000000000000999'), ...calls(t('ann'), 5)])) expect(errorOf(r as Answer)).toEqual(NO_CIRCLE);
    for (const r of await Promise.all(calls('tok-nobody', id))) expect(errorOf(r as Answer)?.code).toBe('UNAUTHENTICATED');
  });

  it('an entry of one circle is not one of another\'s, and only a person in the circle can be linked', async () => {
    const { w, c, id, t } = await ride();
    const other = (await must(w.controller.create(t('ann'), { name: 'Other', visibility: 'individual' }))).id;
    const made = await must(c.create(t('ann'), id, { name: 'Rider1' }));
    expect(errorOf(await c.rename(t('ann'), other, made.handle, { name: 'x' }) as Answer)).toEqual({ code: 'NOT_FOUND', message: 'no such entry' });
    expect(errorOf(await c.link(t('ann'), other, made.handle, { userId: w.id('ann') }) as Answer)?.message).toBe('no such entry');
    for (const userId of [w.id('fay'), 'u0000000000000099', 'x']) expect(errorOf(await c.link(t('ann'), id, made.handle, { userId }) as Answer), userId).toEqual({ code: 'NOT_FOUND', message: 'no such member', field: 'userId' });
  });

  it('refuses a bad name, a name that is taken, a bad word, a stray field and a shared circle', async () => {
    const { c, id, t } = await ride();
    await must(c.create(t('ann'), id, { name: 'Rider1' }));
    for (const [input, field] of [[{ name: '' }, 'name'], [{ name: 'everyone' }, 'name'], [{}, 'name'], [{ name: 'x', word: 'Rider' }, 'word'], [{ name: 'x', word: 'a_b' }, 'word'], [{ name: 'x', userId: 'u1' }, 'userId'], [{ name: 'x', handle: 'entry_aaaaaa' }, 'handle'], [null, 'body'], ['x', 'body']] as const) expect(errorOf(await c.create(t('ann'), id, input) as Answer), JSON.stringify(input)).toMatchObject({ code: 'INVALID_INPUT', field });
    expect(errorOf(await c.create(t('ann'), id, { name: 'RIDER1' }) as Answer)).toMatchObject({ code: 'CONFLICT', field: 'name' });
    const shared = await ride('shared');
    expect(errorOf(await shared.c.create(shared.t('ann'), shared.id, { name: 'x' }) as Answer)).toMatchObject({ code: 'INVALID_INPUT', field: 'circle' });
  });

  it('draws another handle when one is taken, gives up on a generator that repeats, and never says what a store threw', async () => {
    const drawn = ['entry_aaaaaa', 'entry_aaaaaa', 'entry_bbbbbb'];
    const a = await ride('individual', { newHandle: () => drawn.shift() as string });
    expect((await must(a.c.create(a.t('ann'), a.id, { name: 'One' }))).handle).toBe('entry_aaaaaa');
    expect((await must(a.c.create(a.t('ann'), a.id, { name: 'Two' }))).handle).toBe('entry_bbbbbb');
    const b = await ride('individual', { newHandle: () => 'entry_aaaaaa' });
    await must(b.c.create(b.t('ann'), b.id, { name: 'One' }));
    expect(errorOf(await b.c.create(b.t('ann'), b.id, { name: 'Two' }) as Answer)?.code).toBe('STORAGE_ERROR');
    const broken = await ride('individual', { entries: { ...createMemoryEntryStore(), list: async () => { throw new Error('/secret/path'); } } });
    expect(errorOf(await broken.c.list(broken.t('ann'), broken.id) as Answer)).toEqual({ code: 'STORAGE_ERROR', message: 'the circle service could not complete the request' });
  });
});

runEntryNoteStoreConformance(() => createMemoryEntryNoteStore(), { describe, it });

describe('comments on an entry (R-030 D5, D18)', () => {
  /** Rider1 is linked to cat and Rider2 to dan. */
  const riders = async () => {
    const r = await ride();
    const one = (await must(r.c.create(r.t('ann'), r.id, { name: 'Rider1' }))).handle;
    const two = (await must(r.c.create(r.t('ann'), r.id, { name: 'Rider2' }))).handle;
    await must(r.c.link(r.t('ann'), r.id, one, { userId: r.w.id('cat') }));
    await must(r.c.link(r.t('ann'), r.id, two, { userId: r.w.id('dan') }));
    return { ...r, one, two };
  };
  const NO_ENTRY = { code: 'NOT_FOUND', message: 'no such entry' };

  it('the person it is linked to writes them; they and the organisers read them, and only an organiser is told who', async () => {
    const { c, id, t, one } = await riders();
    const said = await must(c.addNote(t('cat'), id, one, { text: '  I have paid.\nSee you there. ' }));
    expect(said).toEqual({ id: expect.stringMatching(/^n[a-z0-9]{16}$/), text: 'I have paid.\nSee you there.', at: 7, mine: true });
    expect(await must(c.notes(t('cat'), id, one))).toEqual({ items: [said] });
    for (const who of ['ann', 'bob']) expect(await must(c.notes(t(who), id, one))).toEqual({ items: [{ ...said, mine: false, by: { username: 'cat', displayName: 'Display cat' } }] });
  });

  it('another member, an observer, a stranger and a made-up entry all get the one not-found, for reading, writing and deleting', async () => {
    const { c, id, t, one } = await riders();
    const said = await must(c.addNote(t('cat'), id, one, { text: 'hello' }));
    for (const who of ['dan', 'eve']) for (const handle of [one, 'entry_zzzzzz', 'x', undefined]) {
      for (const r of [await c.notes(t(who), id, handle), await c.addNote(t(who), id, handle, { text: 'x' }), await c.deleteNote(t(who), id, handle, said.id)]) expect(errorOf(r as Answer), `${who} ${String(handle)}`).toEqual(NO_ENTRY);
    }
    for (const r of [await c.notes(t('fay'), id, one), await c.addNote(t('fay'), id, one, { text: 'x' }), await c.deleteNote(t('fay'), id, one, said.id)]) expect(errorOf(r as Answer)).toEqual(NO_CIRCLE);
    expect((await must(c.notes(t('ann'), id, one))).items).toHaveLength(1);
  });

  it('an observer has no entry, even when one is linked to them', async () => {
    const { w, c, id, t, one } = await riders();
    await must(c.link(t('ann'), id, one, { userId: w.id('eve') }));
    expect(errorOf(await c.notes(t('eve'), id, one) as Answer)).toEqual(NO_ENTRY);
    expect(errorOf(await c.addNote(t('eve'), id, one, { text: 'x' }) as Answer)).toEqual(NO_ENTRY);
  });

  it('an organiser cannot answer one, except on an entry of their own', async () => {
    const { w, c, id, t, one } = await riders();
    expect(errorOf(await c.addNote(t('ann'), id, one, { text: 'Thanks' }) as Answer)).toEqual({ code: 'FORBIDDEN', message: 'only the person an entry is linked to can comment on it' });
    const own = (await must(c.create(t('ann'), id, { name: 'Ann' }))).handle;
    await must(c.link(t('ann'), id, own, { userId: w.id('ann') }));
    expect((await must(c.addNote(t('ann'), id, own, { text: 'Riding too' }))).mine).toBe(true);
  });

  it('unlinking ends it at once, and whoever is linked next does not see what the last person wrote; the organisers still do', async () => {
    const { w, c, id, t, one } = await riders();
    const said = await must(c.addNote(t('cat'), id, one, { text: 'private to the organisers' }));
    await must(c.link(t('ann'), id, one, { userId: w.id('dan') }));
    expect(errorOf(await c.notes(t('cat'), id, one) as Answer)).toEqual(NO_ENTRY);
    expect(await must(c.notes(t('dan'), id, one))).toEqual({ items: [] });
    expect(errorOf(await c.deleteNote(t('dan'), id, one, said.id) as Answer)).toEqual({ code: 'NOT_FOUND', message: 'no such comment' });
    expect((await must(c.notes(t('ann'), id, one))).items).toHaveLength(1);
  });

  it('its writer or an organiser deletes one, and nobody can change one', async () => {
    const { c, id, t, one, two } = await riders();
    const first = await must(c.addNote(t('cat'), id, one, { text: 'one' }));
    const second = await must(c.addNote(t('cat'), id, one, { text: 'two' }));
    expect(errorOf(await c.deleteNote(t('ann'), id, two, first.id) as Answer)?.message).toBe('no such comment');
    expect(await must(c.deleteNote(t('cat'), id, one, first.id))).toBe(true);
    expect(await must(c.deleteNote(t('bob'), id, one, second.id))).toBe(true);
    for (const bad of [first.id, 'x', undefined]) expect(errorOf(await c.deleteNote(t('cat'), id, one, bad) as Answer)?.code).toBe('NOT_FOUND');
    expect(Object.keys(c).filter((k) => /note/i.test(k)).sort()).toEqual(['addNote', 'deleteNote', 'notes']);
  });

  it('refuses a comment that is empty, too long or not text, and a stray field, and says when there are too many', async () => {
    const { c, id, t, one } = await riders();
    for (const [input, field] of [[{ text: '' }, 'text'], [{ text: ' \n ' }, 'text'], [{ text: 'x'.repeat(1001) }, 'text'], [{ text: 5 }, 'text'], [{ text: `a${String.fromCharCode(0)}b` }, 'text'], [{ text: 'x', to: 'ann' }, 'to'], [null, 'body']] as const) expect(errorOf(await c.addNote(t('cat'), id, one, input) as Answer), JSON.stringify(input)).toMatchObject({ code: 'INVALID_INPUT', field });
    expect(parseEntryNote('x'.repeat(1000)).ok).toBe(true);
    for (let i = 0; i < 100; i++) await must(c.addNote(t('cat'), id, one, { text: `n${i}` }));
    expect(errorOf(await c.addNote(t('cat'), id, one, { text: 'one more' }) as Answer)?.code).toBe('LIMIT_REACHED');
  });
});
