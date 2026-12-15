import { describe, expect, it } from 'vitest';
import { audienceRows, changedAudiences, optionsFor, valueOf, whyText } from './audience-view.js';
import { createEntriesClient } from './entries-client.js';
import { fakePage } from './fake-page.test-util.mjs';
import { createNotesClient } from './notes-client.js';

const A = (fact, audience, extra = {}) => ({ fact, title: `T${fact}`, summary: `Fact ${fact}.`, audience, ...extra });
const RIDER1 = { handle: 'entry_aaaaaa', name: 'Rider1' };
const ENTRIES = [RIDER1, { handle: 'entry_bbbbbb', name: 'Rider2' }];

describe('the choices for a fact', () => {
  it('are everyone, the organisers and each entry; a name with no entry adds making one', () => {
    expect(optionsFor(A(1, 'everyone'), ENTRIES).map((o) => o.value)).toEqual(['everyone', 'organisers', 'entry:entry_aaaaaa', 'entry:entry_bbbbbb']);
    expect(optionsFor(A(1, 'organisers', { unknownName: 'Rider9' }), ENTRIES).at(-1)).toEqual({ value: 'new', label: 'Rider9 (a new entry) and the organisers' });
  });
  it('always have the one the fact has now, even when the entries could not be read', () => {
    expect(optionsFor(A(1, 'entry', { entry: RIDER1 }))).toContainEqual({ value: 'entry:entry_aaaaaa', label: 'Rider1 and the organisers' });
  });
  it('say why a fact was kept back, and nothing when it was not', () => {
    expect(whyText(A(1, 'organisers', { names: ['Ann', 'Rider2'] }))).toBe('Kept to the organisers because it names Ann, Rider2.');
    expect(whyText(A(1, 'organisers', { unknownName: 'Rider9' }))).toContain('No entry is called "Rider9"');
    for (const a of [A(1, 'everyone'), A(1, 'organisers'), A(1, 'entry', { entry: RIDER1 })]) expect(whyText(a)).toBe('');
  });
  it('only what was changed is sent, in the shape the service takes', () => {
    const audiences = [A(1, 'everyone'), A(2, 'organisers', { unknownName: 'Rider9' }), A(3, 'entry', { entry: RIDER1 }), A(4, 'organisers')];
    expect(changedAudiences(audiences, new Map())).toEqual([]);
    expect(changedAudiences(audiences, new Map([[1, 'everyone'], [3, valueOf(audiences[2])]]))).toEqual([]);
    expect(changedAudiences(audiences, new Map([[1, 'organisers'], [2, 'new'], [3, 'everyone'], [4, 'entry:entry_bbbbbb']]))).toEqual([{ fact: 1, audience: 'organisers' }, { fact: 2, audience: 'entry', name: 'Rider9' }, { fact: 3, audience: 'everyone' }, { fact: 4, audience: 'entry', entry: 'entry_bbbbbb' }]);
  });
});

for (const file of ['index.html', 'user.html']) {
  it(`the rows on ${file} say the fact and the names as text, label each choice, and tell of a change`, () => {
    const page = fakePage(file);
    const evil = '<img src=x onerror=alert(1)>';
    const changes = [];
    const rows = audienceRows({ rowTemplate: page.document.getElementById('audience-row-template'), optionTemplate: page.document.getElementById(file === 'index.html' ? 'capture-scope-option-template' : 'option-template'), audiences: [A(1, 'organisers', { summary: evil, names: [evil] }), A(2, 'everyone')], entries: [{ handle: 'entry_aaaaaa', name: evil }], chosen: new Map([[2, 'organisers']]), busy: false, onChange: (...c) => changes.push(c) });
    const at = (row, name) => row.querySelector(`[data-slot="${name}"]`);
    expect(at(rows[0], 'text').textContent).toBe(evil);
    expect(at(rows[0], 'why').hidden).toBe(false);
    expect(at(rows[1], 'why').hidden).toBe(true);
    expect(at(rows[0], 'who').children.map((o) => o.textContent)).toContain(`${evil} and the organisers`);
    expect(at(rows[0], 'who').getAttribute('aria-label')).toBe(`Who will see: ${evil}`);
    expect([at(rows[0], 'who').value, at(rows[1], 'who').value]).toEqual(['organisers', 'organisers']);
    at(rows[0], 'who').value = 'everyone';
    at(rows[0], 'who').fire('change');
    expect(changes).toEqual([[1, 'everyone']]);
  });
}

describe('the clients', () => {
  const answering = (status, body) => {
    const calls = [];
    return { calls, fetchFn: async (path, init) => (calls.push([init.method, path, init.body === undefined ? undefined : JSON.parse(init.body)]), { status, headers: { get: () => null }, text: async () => (body === undefined ? '' : JSON.stringify(body)) }) };
  };
  const C = 'c0000000000000001';
  const H = 'entry_aaaaaa';

  it('a bad id sends nothing; each call goes to its route with only its fields', async () => {
    const a = answering(200, { items: [] });
    const c = createEntriesClient(a);
    for (const r of [await c.list('x'), await c.facts(C, '../me'), await c.link(C, H, 'u1'), await c.deleteNote(C, H, 'n1'), await c.addNote(C, H, ' '), await c.addNote(C, H, 'x'.repeat(1001)), await c.create(C, '')]) expect(r.ok).toBe(false);
    expect(a.calls).toEqual([]);
    await c.list(C); await c.create(C, ' Rider1 '); await c.link(C, H, 'u0000000000000002'); await c.unlink(C, H); await c.facts(C, H); await c.notes(C, H); await c.addNote(C, H, ' hi '); await c.deleteNote(C, H, 'n0000000000000001');
    const base = `/api/circles/${C}/entries`;
    expect(a.calls).toEqual([['GET', base, undefined], ['POST', base, { name: 'Rider1' }], ['PUT', `${base}/${H}/person`, { userId: 'u0000000000000002' }], ['DELETE', `${base}/${H}/person`, undefined], ['GET', `${base}/${H}/facts`, undefined], ['GET', `${base}/${H}/notes`, undefined], ['POST', `${base}/${H}/notes`, { text: 'hi' }], ['DELETE', `${base}/${H}/notes/n0000000000000001`, undefined]]);
  });
  it('answers are cut down, and a misshapen one is a server problem', async () => {
    const entry = { handle: H, name: 'Rider1', createdAt: 1, secret: 'x', person: { userId: 'u0000000000000002', username: 'cat', displayName: 'Cat', email: 'x' } };
    expect((await createEntriesClient(answering(200, { items: [entry] })).list(C)).value.items).toEqual([{ handle: H, name: 'Rider1', person: { userId: 'u0000000000000002', username: 'cat', displayName: 'Cat' } }]);
    for (const bad of [{}, { items: [{ ...entry, handle: 'x' }] }, { items: [{ ...entry, person: {} }] }]) expect((await createEntriesClient(answering(200, bad)).list(C)).error.kind).toBe('server');
    expect((await createEntriesClient(answering(404, { error: { code: 'NOT_FOUND', message: 'no such circle' } })).list(C)).error).toEqual({ kind: 'not-found', what: 'circle', message: 'No such circle, or you are not in it.' });
  });
  it('the notes client reads audiences strictly, sends choices about them, and knows a changed preview', async () => {
    const summary = { newItems: [], updatedItems: [], newCategories: [], updatedCategories: [], reusedCategories: [], newLinks: [], problems: [], notes: [] };
    const proposal = (audiences) => ({ proposal: { id: 'prop-a', createdAt: 1, expiresAt: 2, mode: 'demo', text: 'x', operations: [], summary, audiences } });
    const good = [A(1, 'entry', { entry: RIDER1 }), A(2, 'organisers', { names: ['Ann'] })];
    expect((await createNotesClient(answering(200, proposal(good))).getProposal('prop-a')).value.audiences).toEqual(good);
    for (const bad of ['x', [A(2, 'everyone')], [A(1, 'members')], [A(1, 'entry')], [A(1, 'everyone', { entry: RIDER1 })]]) expect((await createNotesClient(answering(200, proposal(bad))).getProposal('prop-a')).error?.kind, JSON.stringify(bad)).toBe('server');
    const a = answering(409, { error: { code: 'PREVIEW_CHANGED', message: 'read it again' } });
    expect((await createNotesClient(a).approve('prop-a', [], [{ fact: 1, audience: 'everyone' }])).error.kind).toBe('changed');
    expect(a.calls[0][2]).toEqual({ audiences: [{ fact: 1, audience: 'everyone' }] });
  });
});
