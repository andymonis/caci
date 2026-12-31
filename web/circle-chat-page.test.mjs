import { describe, expect, it } from 'vitest';
import { fakePage, settle } from './fake-page.test-util.mjs';
import { CHAT_MODE_WORDS, CIRCLE_READ_ONLY, CIRCLE_VISIBLE } from './chat-view.js';
import { userHooks } from './user-hooks.js';
import { mountUser } from './user-mount.js';

const USER = { id: 'u0000000000000001', username: 'ann', displayName: 'Ann A' };
const C1 = 'c0000000000000001';
const C2 = 'c0000000000000002';
const circle = (id, name, role = 'member') => ({ role, scope: { kind: 'circle', circleId: id, circleName: name }, canCapture: role !== 'observer' });
const OWN = { scope: { kind: 'personal' }, canCapture: true };
const SUMMARY = { newItems: ['i1'], updatedItems: [], newCategories: [], updatedCategories: [], reusedCategories: [], newLinks: [], problems: [], notes: [], facts: [{ id: 'i1', title: 'Bins', summary: 'Thursday' }], removed: [] };
const proposal = { id: 'prop-aaa-1', createdAt: 1, expiresAt: 2, mode: 'demo', text: 'x', operations: [{ op: 'upsertNode', partition: 'item', id: 'i1' }], summary: SUMMARY };
const answer = (headline, points = []) => ({ status: 200, body: { status: { headline, points, nothing: points.length === 0, generatedAt: 1, mode: 'demo', entriesUsed: 1, entriesLeftOut: 0 } } });
const gate = () => { let release; const promise = new Promise((r) => (release = r)); return { promise, release }; };

function service(over = {}) {
  const calls = [];
  const state = { scopes: [OWN, circle(C1, 'Parent care'), circle(C2, 'Club', 'observer')], table: {} };
  const table = () => ({
    'GET /api/me': { status: 200, body: { user: USER, graphId: 'x' } },
    'GET /api/capture/mode': { status: 200, body: { mode: 'demo' } },
    'POST /api/capture/propose': { status: 201, body: { proposal } },
    'POST /api/capture/proposals/prop-aaa-1/approve': { status: 200, body: { written: { id: 'prop-aaa-1', applied: 3, summary: SUMMARY } } },
    'POST /api/capture/proposals/prop-aaa-1/reject': { status: 204 },
    'POST /api/status': answer('The circle is quiet.', [{ text: 'Bins on Thursday', sources: [{ kind: 'circle', circleId: C1, circleName: 'Parent care' }] }]),
    'POST /api/logout': { status: 204 },
    ...over,
    ...state.table,
  });
  const fetchFn = async (path, init) => {
    const key = `${init.method} ${path}`;
    calls.push({ key, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    let entry = table()[key];
    if (key === 'GET /api/brain/scopes') entry = { status: 200, body: { items: state.scopes } };
    entry ??= { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'not signed in' } } };
    const a = await (typeof entry === 'function' ? entry(calls) : entry);
    return { status: a.status, headers: { get: () => null }, text: async () => (a.body === undefined ? '' : JSON.stringify(a.body)) };
  };
  return { fetchFn, calls, state, keys: () => calls.map((c) => c.key), bodies: (key) => calls.filter((c) => c.key === key).map((c) => c.body) };
}
function address(initial = '') {
  let hash = initial;
  const listeners = [];
  const env = { getHash: () => hash, setHash: (h) => { hash = h; for (const l of listeners) l(); }, onHashChange: (fn) => listeners.push(fn) };
  return { env, get: () => hash, go: (h) => env.setHash(h) };
}
async function start(over = {}, hash = `#/circle/${C1}`) {
  const page = fakePage('user.html');
  const svc = service(over);
  const addr = address(hash);
  mountUser(page.document, svc.fetchFn, addr.env, (ctx) => userHooks(page.document, svc.fetchFn, ctx));
  await settle();
  return { page, svc, addr };
}
const thread = (page) => page.el('circle-thread').children.map((row) => ({ cls: row.getAttribute('class'), text: row.querySelector('[data-slot="text"]').textContent, lines: row.querySelector('[data-slot="lines"]').children.map((l) => l.querySelector('[data-slot="text"]').textContent) }));
const send = async (page, text) => { page.el('circle-update-text').value = text; page.el('circle-update-form').fire('submit'); await settle(); };
const pulse = async (page) => { page.el('circle-pulse').fire('click'); await settle(); };

describe('a circle screen\'s chat', () => {
  it('shows which model answers and who can read it before anything is sent, with no question field', async () => {
    const { page, svc } = await start();
    expect(page.el('circle-model-notice').textContent).toBe(CHAT_MODE_WORDS.demo);
    expect(page.el('circle-visible').textContent).toBe(CIRCLE_VISIBLE);
    expect(page.el('circle-readonly').hidden).toBe(true);
    expect(page.el('circle-update-send').disabled).toBe(false);
    expect(page.el('circle-pulse').disabled).toBe(false);
    expect(svc.keys().filter((k) => k === 'GET /api/capture/mode')).toHaveLength(1);
    expect(svc.keys().filter((k) => k.startsWith('POST'))).toEqual([]);
    expect(page.ids.filter((id) => id.startsWith('circle-') && id.includes('question'))).toEqual([]);
  });

  it('Send records against this circle (kind and id only), says so by name, lists the facts, clears the box and keeps the focus there', async () => {
    const { page, svc } = await start();
    await send(page, 'Bins go out on Thursday');
    expect(svc.bodies('POST /api/capture/propose')).toEqual([{ text: 'Bins go out on Thursday', scope: { kind: 'circle', circleId: C1 }, timeZone: expect.any(String) }]);
    expect(svc.keys().filter((k) => k.includes('/approve'))).toHaveLength(1);
    expect(thread(page).map((m) => [m.cls, m.text])).toEqual([['msg me', 'Bins go out on Thursday'], ['msg cacci', 'Recorded against the circle "Parent care"']]);
    expect(thread(page)[1].lines).toEqual(['Bins: Thursday']);
    expect(page.el('circle-update-text').value).toBe('');
    expect(page.focused().id).toBe('circle-update-text');
  });

  it('the Pulse sends only the circle (never words), shows a Pulse message and the answer with its sources', async () => {
    const { page, svc } = await start();
    await pulse(page);
    const body = svc.bodies('POST /api/status')[0];
    expect(Object.keys(body).sort()).toEqual(expect.arrayContaining(['pulse', 'scope']));
    expect(body.pulse).toBe(true);
    expect(body.scope).toEqual({ kind: 'circle', circleId: C1 });
    expect(body.text).toBeUndefined();
    expect(thread(page).map((m) => [m.cls, m.text])).toEqual([['msg me', 'Pulse'], ['msg cacci', 'The circle is quiet.']]);
    expect(thread(page)[1].lines).toEqual(['Bins on Thursday']);
    expect(svc.keys().filter((k) => k.includes('/propose'))).toEqual([]);
  });

  it('an observer reads: they are told they may not add, a note they type is refused in words and sent nowhere, and the Pulse and the lists work', async () => {
    const { page, svc } = await start({}, `#/circle/${C2}`);
    expect(page.el('circle-readonly').textContent).toBe(CIRCLE_READ_ONLY);
    expect(page.el('circle-readonly').hidden).toBe(false);
    expect(page.el('circle-update-text').disabled).toBe(false); // for commands, such as /tasks (R-031 D18)
    expect(page.el('circle-pulse').disabled).toBe(false);
    await send(page, 'let me in');
    expect(svc.keys().filter((k) => k.startsWith('POST'))).toEqual([]);
    expect(page.el('circle-update-error').textContent).toBe('You can read this circle but not add to it.');
    expect(page.focused().id).toBe('circle-update-text');
    expect(thread(page)).toEqual([]);
    await send(page, '/help');
    expect(page.el('circle-update-error').hidden).toBe(true);
    expect(thread(page).at(-1).text).toBe('What you can type');
    await pulse(page);
    expect(thread(page).at(-1).text).toBe('The circle is quiet.');
  });

  it('an empty update is refused beside the box and sends nothing', async () => {
    const { page, svc } = await start();
    await send(page, '   ');
    expect(page.el('circle-update-error').hidden).toBe(false);
    expect(page.focused().id).toBe('circle-update-text');
    expect(svc.keys().filter((k) => k.startsWith('POST'))).toEqual([]);
    await send(page, 'ok');
    expect(page.el('circle-update-error').hidden).toBe(true);
  });

  it('each circle has its own thread, kept while moving between screens, and forgotten on sign-out', async () => {
    const { page, addr } = await start();
    await send(page, 'First circle note');
    addr.go(`#/circle/${C2}`);
    await settle();
    expect(thread(page)).toEqual([]);
    await pulse(page);
    expect(thread(page).map((m) => m.text)).toEqual(['Pulse', 'The circle is quiet.']);
    addr.go('#/');
    await settle();
    addr.go(`#/circle/${C1}`);
    await settle();
    expect(thread(page).map((m) => m.text)).toEqual(['First circle note', 'Recorded against the circle "Parent care"']);
    page.el('signout').fire('click');
    await settle();
    expect(thread(page)).toEqual([]);
    expect(page.el('circle-update-text').value).toBe('');
  });

  it('asks which model answers once, says it is not known when it cannot be read, and Try again asks again', async () => {
    let n = 0;
    const { page, svc } = await start({ 'GET /api/capture/mode': () => (++n === 1 ? { status: 500, body: { error: { code: 'STORAGE_ERROR', message: 'x' } } } : { status: 200, body: { mode: 'demo' } }) });
    expect(page.el('circle-retry').hidden).toBe(false);
    expect(page.el('circle-mode-error').hidden).toBe(false);
    expect(page.el('circle-update-send').disabled).toBe(true);
    expect(page.el('circle-pulse').disabled).toBe(true);
    expect(page.el('circle-model-notice').textContent).toContain('Could not tell');
    page.el('circle-retry').fire('click');
    await settle();
    expect(page.el('circle-retry').hidden).toBe(true);
    expect(page.el('circle-pulse').disabled).toBe(false);
    expect(svc.keys().filter((k) => k === 'GET /api/capture/mode')).toHaveLength(2);
  });

  it('controls are disabled while a request is out, and a second press sends nothing', async () => {
    const g = gate();
    const { page, svc } = await start({ 'POST /api/status': () => g.promise });
    page.el('circle-pulse').fire('click');
    await settle();
    expect(page.el('circle-pulse').disabled).toBe(true);
    expect(page.el('circle-update-send').disabled).toBe(true);
    expect(page.el('circle-update-form').getAttribute('aria-busy')).toBe('true');
    page.el('circle-pulse').fire('click');
    await settle();
    expect(svc.keys().filter((k) => k === 'POST /api/status')).toHaveLength(1);
    g.release(answer('Done.'));
    await settle();
    expect(page.el('circle-pulse').disabled).toBe(false);
  });

  it('a limit, a refusal and a missing circle are said in the thread in words', async () => {
    const limited = await start({ 'POST /api/status': { status: 429, body: { error: { code: 'THROTTLED', message: 'Too many statuses' } } } });
    await pulse(limited.page);
    expect(thread(limited.page).at(-1).cls).toBe('msg cacci problem');
    const gone = await start({ 'POST /api/capture/propose': { status: 404, body: { error: { code: 'NOT_FOUND', message: 'no such circle' } } } });
    await send(gone.page, 'x');
    expect(thread(gone.page).at(-1).text).toBe('Not recorded: No such circle, or you are not in it.');
  });

  it('hostile text, from the person or the model, is only text', async () => {
    const evil = '<img src=x onerror=alert(1)><script>x</script>';
    const { page } = await start({ 'POST /api/status': answer(evil, [{ text: evil, sources: [{ kind: 'circle', circleId: C1, circleName: evil }] }]) });
    await send(page, evil);
    await pulse(page);
    const t = thread(page);
    expect(t[0].text).toBe(evil);
    expect(t.at(-1).text).toBe(evil);
    expect(t.at(-1).lines[0]).toContain(evil);
    for (const row of page.el('circle-thread').children) expect(row.children.map((c) => c.tagName)).toEqual(['p', 'ul', 'p']);
  });

  it('a changed right starts a fresh thread so the buttons follow the service', async () => {
    const { page, svc, addr } = await start();
    await send(page, 'a note');
    svc.state.scopes = [OWN, circle(C1, 'Parent care', 'observer'), circle(C2, 'Club', 'observer')];
    addr.go('#/settings');
    await settle();
    addr.go(`#/circle/${C1}`);
    await settle();
    expect(page.el('circle-readonly').hidden).toBe(false);
    expect(thread(page)).toEqual([]);
    const sent = svc.keys().filter((k) => k.includes('/propose')).length;
    await send(page, 'another note');
    expect(svc.keys().filter((k) => k.includes('/propose'))).toHaveLength(sent);
  });

  it('an answer that arrives after leaving the screen is there when the person comes back', async () => {
    const g = gate();
    const { page, addr } = await start({ 'POST /api/status': () => g.promise });
    page.el('circle-pulse').fire('click');
    await settle();
    addr.go('#/');
    await settle();
    g.release(answer('Late but here.'));
    await settle();
    addr.go(`#/circle/${C1}`);
    await settle();
    expect(thread(page).map((m) => m.text)).toEqual(['Pulse', 'Late but here.']);
  });

  it('a pulse that finds the session ended re-checks once and sends no loop', async () => {
    let me = 0;
    const { page } = await start({ 'GET /api/me': () => (++me, { status: 200, body: { user: USER, graphId: 'x' } }), 'POST /api/status': { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'not signed in' } } } });
    await pulse(page);
    await pulse(page);
    expect(me).toBe(2);
  });

  it('a renamed circle starts a fresh thread so the words follow the service', async () => {
    const { page, svc, addr } = await start();
    await send(page, 'a note');
    svc.state.scopes = [OWN, circle(C1, 'Parents', 'member'), circle(C2, 'Club', 'observer')];
    addr.go('#/settings');
    await settle();
    addr.go(`#/circle/${C1}`);
    await settle();
    expect(thread(page)).toEqual([]);
    await send(page, 'another');
    expect(thread(page).at(-1).text).toBe('Recorded against the circle "Parents"');
  });

  it('pressing the Pulse clears an old problem beside the box', async () => {
    const { page } = await start();
    await send(page, '  ');
    expect(page.el('circle-update-error').hidden).toBe(false);
    await pulse(page);
    expect(page.el('circle-update-error').hidden).toBe(true);
  });

  it('a late answer for one circle never shows on another circle\'s screen', async () => {
    const g = gate();
    const { page, addr } = await start({ 'POST /api/status': () => g.promise });
    page.el('circle-pulse').fire('click');
    await settle();
    addr.go(`#/circle/${C2}`);
    await settle();
    g.release(answer('From the first circle.'));
    await settle();
    expect(thread(page)).toEqual([]);
    expect(JSON.stringify(thread(page))).not.toContain('first circle');
  });

  it('signing out forgets every thread, even for the next person on the same page, and drops an answer still on its way', async () => {
    let me = 0;
    const g = gate();
    const { page, svc, addr } = await start({ 'GET /api/me': () => (++me, { status: 200, body: { user: USER, graphId: 'x' } }), 'POST /api/login': { status: 200, body: { user: USER, graphId: 'x' } }, 'POST /api/status': () => g.promise });
    await send(page, 'private note for ann');
    page.el('circle-update-text').value = 'a draft';
    page.el('circle-pulse').fire('click');
    await settle();
    page.el('signout').fire('click');
    await settle();
    expect(page.el('circle-update-text').value).toBe('');
    g.release({ status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'not signed in' } } });
    await settle();
    expect(me).toBe(1); // the dropped answer did not make the page ask who is signed in again
    // the next person signs in on the same page, still at the same address: nothing of the earlier thread is there
    page.el('signin-username').value = 'ann';
    page.el('signin-password').value = 'correct horse 7 staple';
    page.el('signin-form').fire('submit');
    await settle();
    expect(addr.get()).toBe(`#/circle/${C1}`);
    expect(page.el('view-circle').hidden).toBe(false);
    expect(thread(page)).toEqual([]);
    expect(svc.keys()).toContain('POST /api/login');
  });
});

describe('Send in a shared circle (T-453)', () => {
  it('records straight away, except when it would drop a detail: then it shows what, and waits', async () => {
    const drops = { ...SUMMARY, facts: [{ id: 'i1', title: 'Day', summary: 'Yoga is every Friday.' }], removed: [{ id: 'o', title: 'Yoga', summary: 'Thursdays at 7pm', drops: ['7pm'] }] };
    const { page, svc, addr } = await start({ 'GET /api/brain/scopes': undefined, 'POST /api/capture/propose': { status: 201, body: { proposal: { ...proposal, scope: { kind: 'circle', circleId: C1, circleName: 'Ride' }, summary: drops } } } }, '#/');
    svc.state.scopes = [OWN, { role: 'member', visibility: 'shared', scope: { kind: 'circle', circleId: C1, circleName: 'Ride' }, canCapture: true }];
    addr.go(`#/circle/${C1}`);
    await settle();
    await send(page, 'Yoga is every Friday');
    expect(page.el('circle-preview').hidden).toBe(false);
    expect(page.el('circle-preview-heading').textContent).toBe('Check this update');
    expect(page.el('circle-preview-lines').children.map((l) => l.querySelector('[data-slot="text"]').textContent)).toEqual([
      'This note records: Yoga is every Friday.',
      'This note replaces: Yoga (Thursdays at 7pm). The old note will be kept as an earlier version when you approve.',
      'This drops: 7pm. To keep it, add it to your note and send it again.',
    ]);
    expect(svc.keys().filter((k) => k.endsWith('/approve'))).toEqual([]);
  });
});

describe('Send in a circle whose members see only their own entries (R-030 D13)', () => {
  const ORGANISER = { role: 'owner', visibility: 'individual', scope: { kind: 'circle', circleId: C1, circleName: 'Ride' }, canCapture: true };
  const IN = { kind: 'circle', circleId: C1, circleName: 'Ride' };
  const A = (fact, audience, extra = {}) => ({ fact, title: '', summary: `Fact ${fact}`, audience, ...extra });
  const held = (audiences, extra = {}) => ({ ...proposal, scope: IN, audiences, ...extra });
  const P = '/api/capture/proposals/prop-aaa-1';
  const ENTRIES = { status: 200, body: { items: [{ handle: 'entry_aaaaaa', name: 'Rider1', createdAt: 1 }] } };
  const open = async (audiences, over = {}) => {
    const s = await start({ 'GET /api/brain/scopes': undefined, 'POST /api/capture/propose': { status: 201, body: { proposal: held(audiences) } }, [`GET /api/circles/${C1}/entries`]: ENTRIES, ...over }, '#/');
    s.svc.state.scopes = [OWN, ORGANISER];
    s.addr.go(`#/circle/${C1}`);
    await settle();
    return s;
  };
  const approvals = (svc) => svc.bodies(`POST ${P}/approve`);
  const who = (page, i) => page.el('circle-preview-facts').children[i].querySelector('[data-slot="who"]');

  it('records nothing until it is approved: it shows who will see each fact, takes the focus, and holds the box', async () => {
    const { page, svc } = await open([A(1, 'entry', { entry: { handle: 'entry_aaaaaa', name: 'Rider1' } }), A(2, 'everyone')]);
    expect(page.el('circle-visible').textContent).toContain('After Send you check who will see each fact');
    expect(page.el('circle-preview').hidden).toBe(true);
    await send(page, 'Rider1 has paid');
    expect(page.el('circle-preview').hidden).toBe(false);
    expect(page.focused().id).toBe('circle-preview-heading');
    expect(approvals(svc)).toEqual([]);
    expect([who(page, 0).value, who(page, 1).value]).toEqual(['entry:entry_aaaaaa', 'everyone']);
    expect(page.el('circle-update-text').disabled).toBe(true);
    expect(page.el('circle-update-send').disabled).toBe(true);
    page.el('circle-preview-approve').fire('click');
    await settle();
    expect(approvals(svc)).toEqual([undefined]);
    expect(page.el('circle-preview').hidden).toBe(true);
    expect(thread(page).at(-1).text).toBe('Recorded against the circle "Ride"');
    expect(page.focused().id).toBe('circle-update-text');
  });

  it('sends what was changed, and discarding sends a reject and records nothing', async () => {
    const { page, svc } = await open([A(1, 'organisers', { unknownName: 'Rider9' }), A(2, 'everyone')]);
    await send(page, 'Rider9 has paid');
    for (const [i, value] of [[0, 'new'], [1, 'entry:entry_aaaaaa']]) { who(page, i).value = value; who(page, i).fire('change'); }
    page.el('circle-preview-approve').fire('click');
    await settle();
    expect(approvals(svc)).toEqual([{ audiences: [{ fact: 1, audience: 'entry', name: 'Rider9' }, { fact: 2, audience: 'entry', entry: 'entry_aaaaaa' }] }]);
    await send(page, 'again');
    page.el('circle-preview-discard').fire('click');
    await settle();
    expect(svc.keys()).toContain(`POST ${P}/reject`);
    expect(approvals(svc)).toHaveLength(1);
    expect(page.el('circle-preview').hidden).toBe(true);
    expect(thread(page).at(-1).text).toBe('Discarded: nothing was recorded.');
  });

  it('a change that alters what is replaced shows the new preview, with nothing carried over, and waits for another approval', async () => {
    let n = 0;
    const again = held([A(1, 'everyone')], { summary: { ...SUMMARY, removed: [{ id: 'o', title: 'Old', summary: 'Old price' }] } });
    const { page, svc } = await open([A(1, 'organisers', { names: ['Ann'] })], {
      [`POST ${P}/approve`]: () => (++n === 1 ? { status: 409, body: { error: { code: 'PREVIEW_CHANGED', message: 'read again' } } } : { status: 200, body: { written: { id: 'prop-aaa-1', applied: 1, summary: SUMMARY } } }),
      [`GET ${P}`]: { status: 200, body: { proposal: again } },
    });
    await send(page, 'x');
    who(page, 0).value = 'everyone';
    who(page, 0).fire('change');
    page.el('circle-preview-approve').fire('click');
    await settle();
    expect(page.el('circle-preview').hidden).toBe(false);
    expect(page.el('circle-preview-error').textContent).toContain('Nothing has been written: read it again');
    expect(page.focused().id).toBe('circle-preview-heading');
    expect(page.el('circle-preview-lines').children[0].querySelector('[data-slot="text"]').textContent).toContain('This note replaces: Old');
    page.el('circle-preview-approve').fire('click');
    await settle();
    expect(approvals(svc)).toEqual([{ audiences: [{ fact: 1, audience: 'everyone' }] }, undefined]);
    expect(page.el('circle-preview').hidden).toBe(true);
  });

  it('a refusal keeps it waiting with the words beside it; a proposal that is gone ends it', async () => {
    let status = 429;
    const { page } = await open([A(1, 'everyone')], { [`POST ${P}/approve`]: () => (status === 429 ? { status, body: { error: { code: 'LIMIT_REACHED', message: 'a circle may have at most 500 entries' } } } : { status: 410, body: { error: { code: 'EXPIRED', message: 'x' } } }) });
    await send(page, 'x');
    page.el('circle-preview-approve').fire('click');
    await settle();
    expect(page.el('circle-preview-error').textContent).toContain('at most 500 entries');
    expect(page.el('circle-preview').hidden).toBe(false);
    status = 410;
    page.el('circle-preview-approve').fire('click');
    await settle();
    expect(page.el('circle-preview').hidden).toBe(true);
    expect(thread(page).at(-1).text).toContain('Not recorded');
  });

  it('a shared circle files at once, as before', async () => {
    const { page, svc } = await start();
    await send(page, 'Bins on Thursday');
    expect(approvals(svc)).toEqual([undefined]);
    expect(page.el('circle-preview').hidden).toBe(true);
  });

  it('a member cannot add, and is told why in words; what they type as a note is sent nowhere', async () => {
    const { page, svc, addr } = await open([]);
    svc.state.scopes = [OWN, { ...ORGANISER, role: 'member', canCapture: false }];
    addr.go('#/');
    await settle();
    addr.go(`#/circle/${C1}`);
    await settle();
    await send(page, 'I have paid');
    expect(svc.keys().filter((k) => k.includes('/propose'))).toEqual([]);
    expect(page.el('circle-update-error').textContent).toBe('You can read this circle but not add to it.');
    expect(page.el('circle-readonly').textContent).toBe('Only the organisers add updates here. You can type /help for your lists, such as /payments.');
    expect(page.el('circle-visible').textContent).toContain('Other members do not see yours');
  });
});

describe('Send in a circle that repeats (R-029 D5, D7, ED-AC-09)', () => {
  const P = '/api/capture/proposals/prop-aaa-1';
  const editions = [{ fact: 1, title: 'Bins', summary: 'Sue paid', edition: '2027-01-07', assumed: true }];
  const repeating = { ...proposal, scope: { kind: 'circle', circleId: C1, circleName: 'Parent care' }, editions, editionOptions: ['2026-12-31', '2027-01-07', '2027-01-14'] };
  const approvals = (svc) => svc.bodies(`POST ${P}/approve`);
  const level = (page) => page.el('circle-preview-editions').children[0].querySelector('[data-slot="level"]');

  it('even a shared circle stops at a preview that says which time each fact is about; a changed one is sent', async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': { status: 201, body: { proposal: repeating } } });
    await send(page, 'Sue paid tonight');
    expect(approvals(svc)).toEqual([]);
    expect(page.el('circle-preview').hidden).toBe(false);
    expect(page.el('circle-preview-heading').textContent).toBe('Check this update');
    expect(page.el('circle-preview-hint').hidden).toBe(true); // nothing about who sees what in a shared circle
    expect(page.el('circle-preview-editions-hint').hidden).toBe(false);
    expect(page.focused().id).toBe('circle-preview-heading');
    expect(level(page).value).toBe('edition:2027-01-07');
    expect(level(page).children.map((o) => o.textContent)).toEqual(['Every time', 'The one on Thursday 31 December 2026', "The one on Thursday 7 January 2027 (from the note's date)", 'The one on Thursday 14 January 2027']);
    level(page).value = 'edition:2027-01-14';
    level(page).fire('change');
    page.el('circle-preview-approve').fire('click');
    await settle();
    expect(approvals(svc)).toEqual([{ editions: [{ fact: 1, edition: '2027-01-14' }] }]);
    expect(page.el('circle-preview').hidden).toBe(true);
  });

  it('and what kind of thing each fact is (R-031 D16), by a select of its own; a changed one is sent with the rest', async () => {
    const typed = { ...repeating, types: [{ fact: 1, title: 'Bins', summary: 'Sue paid', type: 'note' }] };
    const { page, svc } = await start({ 'POST /api/capture/propose': { status: 201, body: { proposal: typed } } });
    await send(page, 'Sue paid tonight');
    const kind = page.el('circle-preview-types').children[0].querySelector('[data-slot="type"]');
    expect(page.el('circle-preview-types-hint').hidden).toBe(false);
    expect([kind.value, kind.disabled, kind.getAttribute('aria-label')]).toEqual(['note', false, 'What kind of thing: Sue paid']);
    expect(kind.children.map((o) => o.value)).toEqual(['note', 'task', 'question', 'event', 'payment-open', 'payment']);
    kind.value = 'payment';
    kind.fire('change');
    page.el('circle-preview-approve').fire('click');
    await settle();
    expect(approvals(svc)).toEqual([{ types: [{ fact: 1, type: 'payment' }] }]);
  });

  it('what it closes is listed, ticked, and the thread says what was closed (R-031 D14); a preview that changed meanwhile is read again', async () => {
    const closes = [{ closing: 1, title: 'T', summary: 'Toilets need to be resolved' }];
    const APPROVE = 'POST /api/capture/proposals/prop-aaa-1/approve';
    const held = { ...proposal, scope: repeating.scope, closes };
    const { page, svc } = await start({ 'POST /api/capture/propose': { status: 201, body: { proposal: held } }, [APPROVE]: { status: 200, body: { written: { id: 'prop-aaa-1', applied: 3, summary: SUMMARY, closed: [{ id: 'note-1', title: 'T', summary: 'Toilets need to be resolved' }] } } } });
    await send(page, 'Arranged with Bogs-are-us');
    expect([page.el('circle-preview').hidden, page.el('circle-preview-closes').hidden]).toEqual([false, false]);
    expect(page.el('circle-preview-closes').children.map((r) => r.querySelector('[data-slot="text"]').textContent)).toEqual(['This closes: Toilets need to be resolved']);
    page.el('circle-preview-approve').fire('click');
    await settle();
    expect(approvals(svc)).toEqual([{ leaveOpen: [] }]);
    expect(thread(page).at(-1).lines).toContain('Closed: Toilets need to be resolved');

    const again = await start({ 'POST /api/capture/propose': { status: 201, body: { proposal: held } }, [APPROVE]: { status: 409, body: { error: { code: 'PREVIEW_CHANGED', message: 'something this note closes has changed' } } }, 'GET /api/capture/proposals/prop-aaa-1': { status: 200, body: { proposal: { ...held, closes: undefined } } } });
    await send(again.page, 'Arranged with Bogs-are-us');
    const tick = again.page.el('circle-preview-closes').children[0].querySelector('[data-slot="close"]');
    tick.checked = false;
    tick.fire('change');
    again.page.el('circle-preview-approve').fire('click');
    await settle();
    expect(again.page.el('circle-preview-error').textContent).toContain('replaces, closes or disagrees with has changed');
    expect(again.page.el('circle-preview-closes').children).toEqual([]);
    again.page.el('circle-preview-approve').fire('click');
    await settle();
    expect(approvals(again.svc)).toEqual([{ leaveOpen: [1] }, undefined]); // what was unticked in the first preview is not carried to the second
  });

  it("a member's note files at once and the thread says who can close what it may settle (R-031 D15)", async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': { status: 201, body: { proposal: { ...proposal, scope: repeating.scope, maySettle: [{ title: 'T', summary: 'Toilets need to be resolved.' }] } } } });
    await send(page, 'Arranged with Bogs-are-us');
    expect(page.el('circle-preview').hidden).toBe(true);
    expect(approvals(svc)).toHaveLength(1);
    expect(thread(page).at(-1).lines).toContain('This may settle: Toilets need to be resolved. An owner or manager can mark it done.');
  });

  it('a new edition is shown to be started, with its date sent when one is given', async () => {
    const yearly = { ...repeating, editions: [{ fact: 1, title: 'x', summary: 'Rider1 has entered', edition: '2028', assumed: true }], newEditions: ['2028'], editionOptions: ['2027', '2028'] };
    const { page, svc } = await start({ 'POST /api/capture/propose': { status: 201, body: { proposal: yearly } } });
    await send(page, 'Rider1 has entered');
    const row = page.el('circle-preview-new-editions').children[0];
    expect(row.querySelector('[data-slot="startText"]').textContent).toBe('Start the 2028 edition');
    row.querySelector('[data-slot="date"]').value = '2028-06-04';
    row.querySelector('[data-slot="date"]').fire('change');
    page.el('circle-preview-approve').fire('click');
    await settle();
    expect(approvals(svc)).toEqual([{ newEditions: [{ edition: '2028', date: '2028-06-04' }] }]);
  });
});
