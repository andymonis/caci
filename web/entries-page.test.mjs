import { describe, expect, it } from 'vitest';
import { ALL_NOTE, mountEntries, NO_COMMENTS, NO_ENTRIES, NO_ENTRY, NO_FACTS } from './entries-page.js';
import { fakePage, settle } from './fake-page.test-util.mjs';

const C = 'c0000000000000001';
const okv = (value) => ({ ok: true, value });
const bad = (kind, message, extra = {}) => ({ ok: false, error: { kind, message, ...extra } });
const E1 = { handle: 'entry_aaaaaa', name: 'Rider1', person: { userId: 'u0000000000000002', username: 'cat', displayName: 'Cat' } };
const E2 = { handle: 'entry_bbbbbb', name: 'Rider2' };
const PEOPLE = [{ userId: 'u0000000000000002', username: 'cat', displayName: 'Cat', role: 'member' }, { userId: 'u0000000000000003', username: 'dan', displayName: 'Dan', role: 'member' }];
const comment = (n, extra = {}) => ({ id: `n000000000000000${n}`, text: `Comment ${n}`, at: Date.UTC(2028, 2, 20, 9), mine: true, ...extra });

function set({ list = [E1], facts = [{ id: 'f1', text: 'Rider1 has paid.' }], notes = [comment(1)], over = {} } = {}) {
  const page = fakePage('user.html');
  const calls = [];
  const rec = (name, fn) => (...a) => (calls.push([name, ...a]), Promise.resolve(fn(...a)));
  const state = { list, notes };
  const entries = Object.fromEntries(Object.entries({
    list: () => okv({ items: state.list }), facts: () => okv({ items: facts }), notes: () => okv({ items: state.notes }),
    addNote: (_c, _h, text) => { state.notes = [...state.notes, comment(2, { text })]; return okv(comment(2, { text })); },
    deleteNote: (_c, _h, id) => { state.notes = state.notes.filter((n) => n.id !== id); return okv(true); },
    link: (_c, h, userId) => { state.list = state.list.map((e) => (e.handle === h ? { ...e, person: PEOPLE.find((p) => p.userId === userId) } : e)); return okv({}); },
    unlink: (_c, h) => { state.list = state.list.map((e) => (e.handle === h ? { handle: e.handle, name: e.name } : e)); return okv({}); },
    create: (_c, name) => { state.list = [...state.list, { handle: 'entry_cccccc', name }]; return okv({}); },
    ...over,
  }).map(([k, f]) => [k, rec(k, f)]));
  let signedOut = 0;
  const view = mountEntries(page.document, { entries, circles: { listMembers: rec('listMembers', () => okv({ items: PEOPLE, nextCursor: null })) }, onSignedOut: () => signedOut++ });
  const rows = () => page.el('entries-list').children;
  const at = (row, name) => row.querySelector(`[data-slot="${name}"]`);
  return { page, calls, view, rows, at, state, signedOut: () => signedOut, named: (n) => calls.filter((c) => c[0] === n) };
}
const as = (role, extra = {}) => ({ circleId: C, role, individual: true, ...extra });

describe('My entry, for a member', () => {
  it('shows what is noted about them and their comments, with a box, and nothing that manages anything', async () => {
    const { page, view, rows, at, named } = set();
    view.show(as('member'));
    await settle();
    expect(page.el('entries-section').hidden).toBe(false);
    expect(page.el('entries-heading').textContent).toBe('My entry');
    const [row] = rows();
    expect(at(row, 'facts').children.map((f) => at(f, 'text').textContent)).toEqual(['Rider1 has paid.']);
    expect(at(row, 'comments').children.map((c) => [at(c, 'text').textContent, at(c, 'meta').textContent])).toEqual([['Comment 1', 'You, 2028-03-20 09:00 UTC']]);
    expect([at(row, 'detail').hidden, at(row, 'write').hidden, at(row, 'linkRow').hidden, at(row, 'open').hidden, page.el('entry-form').hidden]).toEqual([false, false, true, true, true]);
    expect(named('listMembers')).toEqual([]);
  });

  it('adds a comment, empties the box and says so; a refusal keeps the words', async () => {
    const s = set();
    s.view.show(as('member'));
    await settle();
    s.at(s.rows()[0], 'text').value = 'I have paid';
    s.at(s.rows()[0], 'add').fire('click');
    await settle();
    expect(s.named('addNote')).toEqual([['addNote', C, E1.handle, 'I have paid']]);
    expect(s.at(s.rows()[0], 'comments').children).toHaveLength(2);
    expect(s.at(s.rows()[0], 'text').value).toBe('');
    expect(s.page.focused().id).toBe('entries-notice');
    const r = set({ over: { addNote: () => bad('limit', 'an entry may have at most 100 comments') } });
    r.view.show(as('member'));
    await settle();
    r.at(r.rows()[0], 'text').value = 'one more';
    r.at(r.rows()[0], 'add').fire('click');
    await settle();
    expect(r.page.el('entries-error').textContent).toContain('at most 100');
    expect(r.page.focused().id).toBe('entries-error');
    expect(r.at(r.rows()[0], 'text').value).toBe('one more');
  });

  it('asks before deleting a comment', async () => {
    const { view, rows, at, named, page } = set();
    view.show(as('member'));
    await settle();
    const button = () => at(at(rows()[0], 'comments').children[0], 'delete');
    button().fire('click');
    await settle();
    expect(named('deleteNote')).toEqual([]);
    expect(button().textContent).toBe('Yes, delete it');
    expect(page.focused()).toBe(button());
    button().fire('click');
    await settle();
    expect(named('deleteNote')).toEqual([['deleteNote', C, E1.handle, comment(1).id]]);
    expect(at(rows()[0], 'commentsEmpty').textContent).toBe(NO_COMMENTS);
  });

  it('says so when they are linked to nothing, or nothing is noted', async () => {
    const none = set({ list: [] });
    none.view.show(as('member'));
    await settle();
    expect(none.page.el('entries-empty').textContent).toBe(NO_ENTRY);
    const quiet = set({ facts: [], notes: [] });
    quiet.view.show(as('member'));
    await settle();
    expect(quiet.at(quiet.rows()[0], 'factsEmpty').textContent).toBe(NO_FACTS);
  });
});

describe('People taking part, for an organiser', () => {
  it('lists every entry with who it is linked to; comments are read on asking, with no box to answer', async () => {
    const { page, view, rows, at, named } = set({ list: [E1, E2], notes: [comment(1, { mine: false, by: { username: 'cat', displayName: 'Cat' } })] });
    view.show(as('manager'));
    await settle();
    expect(page.el('entries-note').textContent).toBe(ALL_NOTE);
    expect(rows().map((r) => [at(r, 'name').textContent, at(r, 'person').textContent])).toEqual([['Rider1', 'Linked to Cat (cat)'], ['Rider2', 'Not linked to anyone']]);
    expect(named('notes')).toEqual([]);
    at(rows()[0], 'open').fire('click');
    await settle();
    expect(at(rows()[0], 'open').getAttribute('aria-expanded')).toBe('true');
    expect(at(at(rows()[0], 'comments').children[0], 'meta').textContent).toContain('Cat, ');
    for (const r of rows()) expect(at(r, 'write').hidden).toBe(true);
    at(rows()[0], 'open').fire('click');
    await settle();
    expect(at(rows()[0], 'detail').hidden).toBe(true);
  });

  it('links, changes and unlinks a person, says who, and does nothing when nothing was changed', async () => {
    const { page, view, rows, at, named } = set({ list: [E1, E2] });
    view.show(as('owner'));
    await settle();
    at(rows()[1], 'save').fire('click');
    await settle();
    expect(named('link')).toEqual([]);
    at(rows()[1], 'link').value = PEOPLE[1].userId;
    at(rows()[1], 'save').fire('click');
    await settle();
    expect(named('link')).toEqual([['link', C, E2.handle, PEOPLE[1].userId]]);
    expect(at(rows()[1], 'person').textContent).toBe('Linked to Dan (dan)');
    expect(page.el('entries-notice').textContent).toBe('Rider2 is linked to Dan (dan).');
    at(rows()[0], 'link').value = '';
    at(rows()[0], 'save').fire('click');
    await settle();
    expect(named('unlink')).toEqual([['unlink', C, E1.handle]]);
  });

  it('adds an entry by name, and says what to do when there are none', async () => {
    const { page, view, rows, at, named } = set({ list: [] });
    view.show(as('owner'));
    await settle();
    expect(page.el('entries-empty').textContent).toBe(NO_ENTRIES);
    page.el('entry-name').value = 'Rider3';
    page.el('entry-form').fire('submit');
    await settle();
    expect(named('create')).toEqual([['create', C, 'Rider3']]);
    expect(rows().map((r) => at(r, 'name').textContent)).toEqual(['Rider3']);
    expect(page.el('entry-name').value).toBe('');
  });

  it('someone linked who has left the circle is still named, so the link can be seen and taken away', async () => {
    const { view, rows, at } = set({ list: [{ ...E1, person: { userId: 'u0000000000000009', username: 'gus', displayName: 'Gus' } }] });
    view.show(as('owner'));
    await settle();
    expect(at(rows()[0], 'link').children.at(-1).textContent).toBe('Gus (gus), no longer in the circle');
    expect(at(rows()[0], 'link').value).toBe('u0000000000000009');
  });
});

describe('when it is not shown, and what it shows', () => {
  it('a shared circle and an observer have none, and nothing is asked', async () => {
    const { page, view, calls } = set();
    for (const c of [as('owner', { individual: false }), as('observer')]) view.show(c);
    await settle();
    expect(page.el('entries-section').hidden).toBe(true);
    expect(calls).toEqual([]);
  });

  it('an answer for a circle that is no longer shown is dropped, and leaving forgets what was typed', async () => {
    let release;
    const { page, view, rows } = set({ over: { list: () => new Promise((r) => (release = () => r(okv({ items: [E1] })))) } });
    view.show(as('member'));
    await settle();
    view.hide();
    release();
    await settle();
    expect(rows()).toEqual([]);
    expect(page.el('entries-section').hidden).toBe(true);
  });

  it('a list that cannot be read says so without taking the focus from what the person is doing', async () => {
    const { page, view } = set({ over: { list: () => bad('server', 'Something went wrong.') } });
    view.show(as('member'));
    await settle();
    expect(page.el('entries-error').textContent).toBe('Something went wrong.');
    expect(page.focused()).toBeUndefined();
    expect(page.el('entries-empty').hidden).toBe(true);
  });

  it('an ended session is passed on; hostile words are only text', async () => {
    const out = set({ over: { list: () => bad('signed-out', 'ended') } });
    out.view.show(as('member'));
    await settle();
    expect(out.signedOut()).toBe(1);
    const evil = '<img src=x onerror=alert(1)>';
    const { view, rows, at } = set({ list: [{ ...E1, name: evil }], facts: [{ id: 'f', text: evil }], notes: [comment(1, { text: evil })] });
    view.show(as('member'));
    await settle();
    expect(at(rows()[0], 'name').textContent).toBe(evil);
    expect(at(at(rows()[0], 'facts').children[0], 'text').textContent).toBe(evil);
    expect(at(at(rows()[0], 'comments').children[0], 'text').textContent).toBe(evil);
  });
});
