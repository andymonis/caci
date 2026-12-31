import { describe, expect, it } from 'vitest';
import { fakePage, fill, settle, visibleScreens } from './fake-page.test-util.mjs';
import { mount } from './mount.js';

const USER = { id: 'u0000000000000001', username: 'ann', displayName: 'Ann A' };
const P = 'prop-0abc12345-00-abcdef';
const SUMMARY = { newItems: ['note-1'], updatedItems: [], newCategories: ['health'], updatedCategories: [], reusedCategories: [], newLinks: [{ item: 'note-1', category: 'health' }], problems: [], notes: [] };
const OPS = [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Blood test', summary: 'S' } }, { op: 'upsertNode', partition: 'category', id: 'health', data: { name: 'Health' } }, { op: 'link', item: 'note-1', category: 'health', weight: 0.9 }];
const PROPOSAL = (extra = {}) => ({ id: P, createdAt: Date.UTC(2026, 9, 9, 14, 0), expiresAt: Date.UTC(2026, 9, 9, 14, 15), mode: 'demo', text: 'New items\n  note-1', summary: SUMMARY, operations: OPS, rationale: 'Because it is about health.', ...extra });
const refuse = (status, code, message, extra = {}) => ({ status, body: { error: { code, message, ...extra } } });
const proposed = (extra) => ({ status: 201, body: { proposal: PROPOSAL(extra) } });
const written = { status: 200, body: { written: { id: P, applied: 3, summary: SUMMARY } } };
const gate = () => {
  let release;
  const promise = new Promise((r) => (release = r));
  return { promise, release };
};

function service(table = {}) {
  const calls = [];
  const fetchFn = async (path, init) => {
    const key = `${init.method} ${path}`;
    calls.push({ key, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    const entry = table[key] ?? (key === 'GET /api/brain/scopes' ? { status: 200, body: { items: [{ scope: { kind: 'personal' }, canCapture: true }] } } : /^GET \/api\/(invitations|circles)/.test(key) ? { status: 200, body: { items: [], nextCursor: null } } : refuse(401, 'UNAUTHENTICATED', 'not signed in'));
    const a = await (typeof entry === 'function' ? entry(calls.length) : entry);
    if (a instanceof Error) throw a;
    return { status: a.status, headers: { get: (n) => (a.headers && a.headers[n]) ?? null }, text: async () => (a.body === undefined ? '' : JSON.stringify(a.body)) };
  };
  return { fetchFn, calls, keys: () => calls.map((c) => c.key) };
}
function address(initial = '') {
  let hash = initial;
  const listeners = [];
  const env = { getHash: () => hash, setHash: (h) => { hash = h; for (const l of listeners) l(); }, onHashChange: (fn) => listeners.push(fn) };
  return { env, get: () => hash, change: (h) => env.setHash(h) };
}
const ME = { 'GET /api/me': { status: 200, body: { user: USER } }, 'GET /api/capture/mode': { status: 200, body: { mode: 'demo' } } };
async function start(table = {}, hash = '#/capture') {
  const page = fakePage();
  const svc = service({ ...ME, ...table });
  const addr = address(hash);
  mount(page.document, svc.fetchFn, addr.env);
  await settle();
  return { page, svc, addr };
}
const rows = (page, id) => page.el(id).children;
const text = (row) => row.querySelector('[data-slot="text"]').textContent;
const propose = async (page, note = 'Dr Patel booked my blood test') => {
  fill(page, 'capture', { note });
  page.el('capture-form').fire('submit');
  await settle();
};

describe('the capture screen before anything is sent', () => {
  it('shows the screen, takes the focus and the title, and says which model files notes before a note is sent', async () => {
    const { page, svc } = await start();
    expect(page.el('view-capture').hidden).toBe(false);
    expect(page.document.title).toBe('Capture – CaCi');
    expect(page.focused().id).toBe('capture-heading');
    expect(page.el('capture-mode-notice').textContent).toBe('Filed by the free demo model: nothing leaves this machine.');
    expect(page.el('capture-form-section').hidden).toBe(false);
    expect(page.el('capture-submit').disabled).toBe(false);
    expect(page.el('capture-mode-retry').hidden).toBe(true);
    expect(page.el('capture-count').textContent).toBe('0 / 8,000');
    expect(svc.keys()).toContain('GET /api/capture/mode');
    expect(svc.keys().some((k) => k.startsWith('POST'))).toBe(false);
  });

  it('says the other mode too, with what is sent and that it is not anonymised', async () => {
    const { page } = await start({ 'GET /api/capture/mode': { status: 200, body: { mode: 'anthropic' } } });
    expect(page.el('capture-mode-notice').textContent).toBe("Filed by Anthropic's model: your note and the names of your categories are sent to Anthropic and are not anonymised.");
  });

  it('while the mode is unknown nothing can be proposed, and the person can try again', async () => {
    let n = 0;
    const { page, svc } = await start({ 'GET /api/capture/mode': () => (++n === 1 ? refuse(500, 'STORAGE_ERROR', 'x') : { status: 200, body: { mode: 'demo' } }) });
    expect(page.el('capture-mode-notice').textContent).toBe('Could not tell which model files your notes.');
    expect(page.el('capture-submit').disabled).toBe(true);
    expect(page.el('capture-mode-retry').hidden).toBe(false);
    fill(page, 'capture', { note: 'a note' });
    page.el('capture-form').fire('submit');
    await settle();
    expect(svc.keys().some((k) => k.startsWith('POST'))).toBe(false);
    page.el('capture-mode-retry').fire('click');
    await settle();
    expect(page.el('capture-mode-notice').textContent).toBe('Filed by the free demo model: nothing leaves this machine.');
    expect(page.el('capture-submit').disabled).toBe(false);
    expect(page.el('capture-mode-retry').hidden).toBe(true);
  });

  it('shows the checking line while the mode is being read', async () => {
    const g = gate();
    const { page } = await start({ 'GET /api/capture/mode': () => g.promise });
    expect(page.el('capture-mode-notice').textContent).toBe('Checking which model files your notes…');
    expect(page.el('capture-submit').disabled).toBe(true);
    g.release({ status: 200, body: { mode: 'demo' } });
    await settle();
    expect(page.el('capture-submit').disabled).toBe(false);
  });

  it('the count follows what is typed, counted as characters', async () => {
    const { page } = await start();
    page.el('capture-note').value = '😀😀😀';
    page.el('capture-note').fire('input');
    expect(page.el('capture-count').textContent).toBe('3 / 8,000');
  });
});

describe('proposing', () => {
  it('an empty note is refused beside the box with the focus there and nothing is sent', async () => {
    const { page, svc } = await start();
    await propose(page, '   ');
    expect(page.el('capture-note-error').hidden).toBe(false);
    expect(page.el('capture-note-error').textContent).toBe('Write a note first.');
    expect(page.el('capture-note').getAttribute('aria-invalid')).toBe('true');
    expect(page.focused().id).toBe('capture-note');
    expect(svc.keys().some((k) => k.startsWith('POST'))).toBe(false);
  });

  it('sends the trimmed note and shows the preview as text: the service\'s text, the operations, the reason, the mode and the expiry; nothing is written', async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': proposed() });
    await propose(page, '  Dr Patel booked my blood test  ');
    expect(svc.calls.find((c) => c.key === 'POST /api/capture/propose').body).toEqual({ text: 'Dr Patel booked my blood test', timeZone: expect.any(String) });
    expect(page.el('capture-preview').hidden).toBe(false);
    expect(page.el('capture-form-section').hidden).toBe(true);
    expect(page.focused().id).toBe('capture-preview-heading');
    expect(page.el('capture-preview-notice').textContent).toBe('Filed by the free demo model: nothing leaves this machine.');
    expect(page.el('capture-text').textContent).toBe('New items\n  note-1');
    expect(rows(page, 'capture-ops').map(text)).toEqual(['Add or update item note-1 "Blood test"', 'Add or update category health "Health"', 'Link item note-1 to category health (weight 0.9)']);
    expect(page.el('capture-rationale').textContent).toBe('Why: Because it is about health.');
    expect(page.el('capture-expires').textContent).toBe('Expires 2026-10-09 14:15 UTC. After that it is forgotten and nothing is written.');
    expect(svc.keys().some((k) => k.includes('approve'))).toBe(false);
  });

  it('problems and notes in the summary are listed so a person can see approving may be refused', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed({ summary: { ...SUMMARY, problems: ['link to a category that is not there'], notes: ['repeats an earlier link'] } }) });
    await propose(page);
    expect(rows(page, 'capture-lines').map(text)).toEqual(['Problem: link to a category that is not there', 'Note: repeats an earlier link']);
  });

  it('a missing rationale is not shown', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed({ rationale: undefined }) });
    await propose(page);
    expect(page.el('capture-rationale').hidden).toBe(true);
  });

  it('markup in the note, the model\'s text and a name stays text', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    const { page } = await start({ 'POST /api/capture/propose': proposed({ text: evil, rationale: evil, operations: [{ op: 'upsertNode', partition: 'item', id: evil, data: { title: evil } }] }) });
    await propose(page, evil);
    expect(page.el('capture-text').textContent).toBe(evil);
    expect(page.el('capture-rationale').textContent).toBe(`Why: ${evil}`);
    expect(text(rows(page, 'capture-ops')[0])).toBe(`Add or update item ${evil} "${evil}"`);
    expect(page.el('capture-text').children).toEqual([]);
  });

  it('the service\'s refusals show at the top in its words, with the wait, and the note stays in the box', async () => {
    const cases = [
      [refuse(429, 'THROTTLED', 'you have made the most proposals allowed in an hour', {}), 'you have made the most proposals allowed in an hour'],
      [{ ...refuse(429, 'TOO_MANY_PENDING', 'you have too many proposals waiting: approve or reject one first'), headers: { 'retry-after': '90' } }, 'you have too many proposals waiting: approve or reject one first Try again in 90 seconds.'],
      [refuse(502, 'MODEL_TIMEOUT', 'the model took too long: try again'), 'the model took too long: try again'],
      [refuse(502, 'MODEL_REFUSED', 'the model declined to file this note'), 'the model declined to file this note'],
      [{ ...refuse(503, 'MODEL_BUSY', 'the model is busy: try again shortly'), headers: { 'retry-after': '30' } }, 'the model is busy: try again shortly Try again in 30 seconds.'],
    ];
    for (const [answer, words] of cases) {
      const { page } = await start({ 'POST /api/capture/propose': answer });
      await propose(page, 'my note');
      expect(page.el('capture-error').hidden).toBe(false);
      expect(page.el('capture-error').textContent).toBe(words);
      expect(page.focused().id).toBe('capture-error');
      expect(page.el('capture-note').value).toBe('my note');
      expect(page.el('capture-preview').hidden).toBe(true);
    }
  });

  it('a second try clears the old message', async () => {
    let n = 0;
    const { page } = await start({ 'POST /api/capture/propose': () => (++n === 1 ? refuse(502, 'MODEL_ERROR', 'the model could not file this note: try again') : proposed()) });
    await propose(page, 'my note');
    expect(page.el('capture-error').hidden).toBe(false);
    await propose(page, 'my note');
    expect(page.el('capture-error').hidden).toBe(true);
    expect(page.el('capture-preview').hidden).toBe(false);
  });

  it('while a request is out the controls are disabled and a second submit does nothing', async () => {
    const g = gate();
    const { page, svc } = await start({ 'POST /api/capture/propose': () => g.promise });
    fill(page, 'capture', { note: 'a note' });
    page.el('capture-form').fire('submit');
    await settle();
    expect(page.el('capture-submit').disabled).toBe(true);
    expect(page.el('capture-note').disabled).toBe(true);
    expect(page.el('capture-form').getAttribute('aria-busy')).toBe('true');
    page.el('capture-form').fire('submit');
    await settle();
    expect(page.el('capture-error').hidden).toBe(true);
    expect(svc.keys().filter((k) => k === 'POST /api/capture/propose')).toHaveLength(1);
    g.release(proposed());
    await settle();
    expect(page.el('capture-preview').hidden).toBe(false);
  });
});

describe('approving and rejecting', () => {
  const t = (extra = {}) => ({ 'POST /api/capture/propose': proposed(), ...extra });

  it('approving writes, says how many operations and what they were, clears the note, and takes the focus', async () => {
    const { page, svc } = await start(t({ [`POST /api/capture/proposals/${P}/approve`]: written }));
    await propose(page, 'my note');
    page.el('capture-approve').fire('click');
    await settle();
    expect(svc.keys()).toContain(`POST /api/capture/proposals/${P}/approve`);
    expect(page.el('capture-outcome').hidden).toBe(false);
    expect(page.el('capture-outcome-text').textContent).toBe('Written: 3 operations (1 new item, 1 new category, 1 link).');
    expect(page.el('capture-preview').hidden).toBe(true);
    expect(page.el('capture-note').value).toBe('');
    expect(page.focused().id).toBe('capture-outcome-heading');
  });

  it('rejecting writes nothing, says so, and keeps the note for editing', async () => {
    const { page, svc } = await start(t({ [`POST /api/capture/proposals/${P}/reject`]: { status: 204 } }));
    await propose(page, 'my note');
    page.el('capture-reject').fire('click');
    await settle();
    expect(svc.keys()).not.toContain(`POST /api/capture/proposals/${P}/approve`);
    expect(page.el('capture-outcome-text').textContent).toBe('Rejected. Nothing was written.');
    expect(page.el('capture-note').value).toBe('my note');
    expect(page.focused().id).toBe('capture-outcome-heading');
  });

  it('"File another note" shows the form again with the focus in the box', async () => {
    const { page } = await start(t({ [`POST /api/capture/proposals/${P}/reject`]: { status: 204 } }));
    await propose(page, 'my note');
    page.el('capture-reject').fire('click');
    await settle();
    page.el('capture-again').fire('click');
    expect(page.el('capture-outcome').hidden).toBe(true);
    expect(page.el('capture-form-section').hidden).toBe(false);
    expect(page.focused().id).toBe('capture-note');
  });

  it('a refused write shows the service\'s words, keeps the proposal and the focus on the message', async () => {
    const { page } = await start(t({ [`POST /api/capture/proposals/${P}/approve`]: refuse(409, 'WRITE_REFUSED', 'this proposal can no longer be applied') }));
    await propose(page);
    page.el('capture-approve').fire('click');
    await settle();
    expect(page.el('capture-action-error').hidden).toBe(false);
    expect(page.el('capture-action-error').textContent).toBe('this proposal can no longer be applied');
    expect(page.focused().id).toBe('capture-action-error');
    expect(page.el('capture-preview').hidden).toBe(false);
    expect(page.el('capture-approve').disabled).toBe(false);
  });

  it('an expired proposal and one the service forgot end in words and write nothing', async () => {
    for (const answer of [refuse(410, 'EXPIRED', 'that proposal has expired: make it again'), refuse(404, 'NOT_FOUND', 'no such proposal')]) {
      const { page } = await start(t({ [`POST /api/capture/proposals/${P}/approve`]: answer }));
      await propose(page, 'my note');
      page.el('capture-approve').fire('click');
      await settle();
      expect(page.el('capture-outcome').hidden).toBe(false);
      expect(page.el('capture-outcome-text').textContent).toBe('That proposal is gone or has expired. Make it again.');
      expect(page.el('capture-preview').hidden).toBe(true);
      expect(page.el('capture-note').value).toBe('my note');
      expect(page.focused().id).toBe('capture-outcome-heading');
    }
  });

  it('a failed reject (the service is down) keeps the proposal with the words', async () => {
    const { page } = await start(t({ [`POST /api/capture/proposals/${P}/reject`]: refuse(500, 'STORAGE_ERROR', 'x') }));
    await propose(page);
    page.el('capture-reject').fire('click');
    await settle();
    expect(page.el('capture-preview').hidden).toBe(false);
    expect(page.el('capture-action-error').hidden).toBe(false);
    expect(page.focused().id).toBe('capture-action-error');
  });

  it('a reject of a proposal that has gone ends in the outcome', async () => {
    const { page } = await start(t({ [`POST /api/capture/proposals/${P}/reject`]: refuse(404, 'NOT_FOUND', 'no such proposal') }));
    await propose(page);
    page.el('capture-reject').fire('click');
    await settle();
    expect(page.el('capture-outcome').hidden).toBe(false);
    expect(page.el('capture-outcome-text').textContent).toBe('That proposal is gone or has expired. Make it again.');
  });

  it('the buttons are disabled while a request is out, and an older message goes on the next try', async () => {
    const g = gate();
    let n = 0;
    const { page } = await start(t({ [`POST /api/capture/proposals/${P}/approve`]: () => (++n === 1 ? refuse(409, 'WRITE_REFUSED', 'no') : g.promise) }));
    await propose(page);
    page.el('capture-approve').fire('click');
    await settle();
    expect(page.el('capture-action-error').hidden).toBe(false);
    page.el('capture-approve').fire('click');
    await settle();
    expect(page.el('capture-action-error').hidden).toBe(true);
    expect(page.el('capture-approve').disabled).toBe(true);
    expect(page.el('capture-reject').disabled).toBe(true);
    g.release(written);
    await settle();
    expect(page.el('capture-outcome').hidden).toBe(false);
  });
});

describe('details the first mutation run found', () => {
  it('the invalid mark goes with the next try', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed() });
    await propose(page, '   ');
    expect(page.el('capture-note').getAttribute('aria-invalid')).toBe('true');
    await propose(page, 'a real note');
    expect(page.el('capture-note').getAttribute('aria-invalid')).toBeNull();
    expect(page.el('capture-note-error').hidden).toBe(true);
  });

  it('an older message goes on the next reject, and a reject of a gone proposal moves the focus to the outcome without an error', async () => {
    let n = 0;
    const { page } = await start({ 'POST /api/capture/propose': proposed(), [`POST /api/capture/proposals/${P}/reject`]: () => (++n === 1 ? refuse(500, 'STORAGE_ERROR', 'x') : { status: 204 }) });
    await propose(page);
    page.el('capture-reject').fire('click');
    await settle();
    expect(page.el('capture-action-error').hidden).toBe(false);
    page.el('capture-reject').fire('click');
    await settle();
    expect(page.el('capture-action-error').hidden).toBe(true);
    const gone = await start({ 'POST /api/capture/propose': proposed(), [`POST /api/capture/proposals/${P}/reject`]: refuse(404, 'NOT_FOUND', 'no such proposal') });
    await propose(gone.page);
    gone.page.el('capture-reject').fire('click');
    await settle();
    expect(gone.page.el('capture-action-error').hidden).toBe(true);
    expect(gone.page.focused().id).toBe('capture-outcome-heading');
  });

  it('leaving the screen forgets old messages too', async () => {
    const { page, addr } = await start({ 'POST /api/capture/propose': refuse(502, 'MODEL_ERROR', 'the model could not file this note: try again') });
    await propose(page, 'my note');
    expect(page.el('capture-error').hidden).toBe(false);
    addr.change('#/');
    await settle();
    addr.change('#/capture');
    await settle();
    expect(page.el('capture-error').hidden).toBe(true);
    expect(page.el('capture-note-error').hidden).toBe(true);
  });
});

describe('leaving clears the action message and the invalid mark', () => {
  it('a refused approval and an empty note do not follow the person to the next visit', async () => {
    const { page, addr } = await start({ 'POST /api/capture/propose': proposed(), [`POST /api/capture/proposals/${P}/approve`]: refuse(409, 'WRITE_REFUSED', 'no') });
    await propose(page, '   ');
    expect(page.el('capture-note').getAttribute('aria-invalid')).toBe('true');
    await propose(page, 'my note');
    page.el('capture-approve').fire('click');
    await settle();
    expect(page.el('capture-action-error').hidden).toBe(false);
    addr.change('#/');
    await settle();
    addr.change('#/capture');
    await settle();
    expect(page.el('capture-action-error').hidden).toBe(true);
    expect(page.el('capture-action-error').textContent).toBe('');
    await propose(page, '   ');
    expect(page.el('capture-note').getAttribute('aria-invalid')).toBe('true');
    addr.change('#/');
    await settle();
    addr.change('#/capture');
    await settle();
    expect(page.el('capture-note').getAttribute('aria-invalid')).toBeNull();
  });
});

describe('leaving and signing out', () => {
  it('going to another screen forgets the proposal and the typed note; coming back asks the mode again', async () => {
    const { page, addr, svc } = await start({ 'POST /api/capture/propose': proposed() });
    await propose(page, 'my note');
    expect(page.el('capture-preview').hidden).toBe(false);
    addr.change('#/');
    await settle();
    addr.change('#/capture');
    await settle();
    expect(page.el('capture-preview').hidden).toBe(true);
    expect(page.el('capture-note').value).toBe('');
    expect(page.el('capture-form-section').hidden).toBe(false);
    expect(svc.keys().filter((k) => k === 'GET /api/capture/mode')).toHaveLength(2);
  });

  it('signing out forgets everything, and signing in as someone else starts clean', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed(), 'POST /api/logout': { status: 204 } });
    await propose(page, 'my note');
    page.el('nav-home').fire('click');
    page.el('signout').fire('click');
    await settle();
    expect(visibleScreens(page)).toEqual(['signed-out']);
    expect(page.el('capture-preview').hidden).toBe(true);
    expect(page.el('capture-note').value).toBe('');
    expect(rows(page, 'capture-ops')).toHaveLength(0);
  });

  it('a note typed and not sent is not kept when the screen is left', async () => {
    const { page, addr } = await start();
    fill(page, 'capture', { note: 'half typed' });
    addr.change('#/brain');
    await settle();
    expect(page.el('capture-note').value).toBe('');
  });

  it('mounting fails loudly if the page lacks an element the capture screen needs', () => {
    const page = fakePage();
    const broken = { title: '', getElementById: (id) => (id === 'capture-approve' ? null : page.document.getElementById(id)) };
    expect(() => mount(broken, service().fetchFn)).toThrow(/no element "capture-approve"/);
  });
});

describe('choosing where a note goes', () => {
  const C1 = 'c0123456789abcdef';
  const C2 = 'cabcdefghij012345';
  const HOSTILE = '<b>Club</b>';
  const LIST = { 'GET /api/brain/scopes': { status: 200, body: { items: [{ scope: { kind: 'personal' }, canCapture: true }, { scope: { kind: 'circle', circleId: C1, circleName: HOSTILE }, role: 'member', canCapture: true }, { scope: { kind: 'circle', circleId: C2, circleName: 'Read only' }, role: 'observer', canCapture: false }] } } };
  const inCircle = (extra = {}) => proposed({ scope: { kind: 'circle', circleId: C1, circleName: HOSTILE }, ...extra });
  const options = (page) => page.el('capture-scope').children.map((o) => [o.value, o.textContent]);
  const choose = (page, key) => {
    page.el('capture-scope').value = key;
    page.el('capture-scope').fire('change');
  };
  const posts = (svc) => svc.calls.filter((c) => c.key === 'POST /api/capture/propose');

  it('offers the own notes and each circle the person may add to, and names the ones they may only read', async () => {
    const { page, svc } = await start(LIST);
    expect(svc.keys()).toContain('GET /api/brain/scopes');
    expect(options(page)).toEqual([['personal', 'My own notes'], [`circle:${C1}`, HOSTILE]]);
    expect(page.el('capture-scope').children.every((o) => o.children.length === 0)).toBe(true);
    expect(page.el('capture-scope').value).toBe('personal');
    expect(page.el('capture-scope-notice').textContent).toBe('This note will be added to your own notes. Only you can read it.');
    expect(page.el('capture-scope-readonly').hidden).toBe(false);
    expect(page.el('capture-scope-readonly').textContent).toBe('You can read, but not add notes to: "Read only".');
    expect(page.el('capture-scope-error').hidden).toBe(true);
  });

  it('keeps the same options when only the choice changes, and hides the read-only line when there is nothing to say', async () => {
    const { page } = await start(LIST);
    const before = page.el('capture-scope').children[1];
    choose(page, `circle:${C1}`);
    expect(page.el('capture-scope').children[1]).toBe(before);
    const solo = await start();
    expect(solo.page.el('capture-scope-readonly').hidden).toBe(true);
    expect(solo.page.el('capture-scope-readonly').textContent).toBe('');
  });

  it('a note for the own notes sends only the text and the browser zone (R-028 D5)', async () => {
    const { page, svc } = await start({ ...LIST, 'POST /api/capture/propose': proposed({ scope: { kind: 'personal' } }) });
    await propose(page);
    expect(posts(svc)[0].body).toEqual({ text: 'Dr Patel booked my blood test', timeZone: expect.any(String) });
    expect(page.el('capture-preview-scope').textContent).toBe('Goes to your own notes.');
    expect(page.el('capture-preview-scope-notice').textContent).toBe('This note will be added to your own notes. Only you can read it.');
  });

  it('choosing a circle says who can read it and that it cannot be taken back, before and on the preview, and sends the circle id only', async () => {
    const { page, svc } = await start({ ...LIST, 'POST /api/capture/propose': inCircle(), 'POST /api/capture/proposals/prop-0abc12345-00-abcdef/approve': written });
    choose(page, `circle:${C1}`);
    const said = `This note will be added to the circle "${HOSTILE}". Everyone in the circle can read it, and it cannot be taken back once approved.`;
    expect(page.el('capture-scope-notice').textContent).toBe(said);
    expect(page.el('capture-scope').value).toBe(`circle:${C1}`);
    await propose(page);
    expect(posts(svc)[0].body).toEqual({ text: 'Dr Patel booked my blood test', scope: { kind: 'circle', circleId: C1 }, timeZone: expect.any(String) });
    expect(page.el('capture-preview-scope').textContent).toBe(`Goes to the circle "${HOSTILE}".`);
    expect(page.el('capture-preview-scope-notice').textContent).toBe(said);
    expect(page.el('capture-scope').disabled).toBe(true);
    page.el('capture-approve').fire('click');
    await settle();
    expect(page.el('capture-outcome-text').textContent).toBe(`Written: 3 operations (1 new item, 1 new category, 1 link). Added to the circle "${HOSTILE}".`);
    expect(page.el('capture-scope').disabled).toBe(false);
  });

  it('with the real model the circle notice also says the note goes to Anthropic, unanonymised', async () => {
    const { page } = await start({ ...LIST, 'GET /api/capture/mode': { status: 200, body: { mode: 'anthropic' } } });
    choose(page, `circle:${C1}`);
    expect(page.el('capture-scope-notice').textContent).toContain('sent to Anthropic and are not anonymised');
  });

  it('a circle the person may only read cannot be chosen, even if the page is told to', async () => {
    const { page } = await start(LIST);
    choose(page, `circle:${C2}`);
    expect(page.el('capture-scope').value).toBe('personal');
    expect(page.el('capture-scope-notice').textContent).toContain('your own notes');
  });

  it('the choice cannot change while a proposal is pending, and rejecting frees it', async () => {
    const { page } = await start({ ...LIST, 'POST /api/capture/propose': inCircle(), 'POST /api/capture/proposals/prop-0abc12345-00-abcdef/reject': { status: 204 } });
    choose(page, `circle:${C1}`);
    await propose(page);
    expect(page.el('capture-scope').disabled).toBe(true);
    page.el('capture-reject').fire('click');
    await settle();
    expect(page.el('capture-scope').disabled).toBe(false);
    expect(page.el('capture-scope').value).toBe(`circle:${C1}`);
  });

  it('a circle that is gone: the words are shown, the note stays, the list is asked again and the choice falls back to the own notes', async () => {
    let n = 0;
    const { page, svc } = await start({
      'GET /api/brain/scopes': () => (++n === 1 ? LIST['GET /api/brain/scopes'] : { status: 200, body: { items: [{ scope: { kind: 'personal' }, canCapture: true }] } }),
      'POST /api/capture/propose': refuse(404, 'NOT_FOUND', 'no such circle'),
    });
    choose(page, `circle:${C1}`);
    await propose(page);
    expect(page.el('capture-error').textContent).toBe('No such circle, or you are not in it.');
    expect(page.el('capture-note').value).toBe('Dr Patel booked my blood test');
    expect(svc.keys().filter((k) => k === 'GET /api/brain/scopes')).toHaveLength(2);
    expect(options(page)).toEqual([['personal', 'My own notes']]);
    expect(page.el('capture-scope').value).toBe('personal');
  });

  it('if the list cannot be read, only the own notes are offered and the person is told', async () => {
    const { page, svc } = await start({ 'GET /api/brain/scopes': refuse(500, 'STORAGE_ERROR', 'x'), 'POST /api/capture/propose': proposed() });
    expect(options(page)).toEqual([['personal', 'My own notes']]);
    expect(page.el('capture-scope-error').hidden).toBe(false);
    expect(page.el('capture-scope-error').textContent).toContain('Notes go to your own notes.');
    await propose(page);
    expect(posts(svc)[0].body).toEqual({ text: 'Dr Patel booked my blood test', timeZone: expect.any(String) });
  });

  it('leaving the screen forgets the choice', async () => {
    const { page, addr } = await start(LIST);
    choose(page, `circle:${C1}`);
    addr.change('#/');
    await settle();
    addr.change('#/capture');
    await settle();
    expect(page.el('capture-scope').value).toBe('personal');
    expect(page.el('capture-scope-notice').textContent).toContain('your own notes');
  });
});

describe('a note that replaces an older one (R-014)', () => {
  const REMOVED = [{ id: 'note-0', title: '<b>Tablet A</b>', summary: '2 x daily' }];
  const REPLACING = { summary: { ...SUMMARY, removed: REMOVED }, operations: [{ op: 'deleteNode', partition: 'item', id: 'note-0' }, ...OPS] };

  it('lists what will be removed before approval, as text, and the removal in the operations', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed(REPLACING) });
    await propose(page);
    const lines = rows(page, 'capture-lines').map(text);
    expect(lines).toEqual(['This note replaces: <b>Tablet A</b> (2 x daily). The old note will be kept as an earlier version when you approve.']);
    expect(rows(page, 'capture-ops').map(text)[0]).toBe('Remove note note-0');
    expect(rows(page, 'capture-lines')[0].querySelector('[data-slot="text"]').children.length).toBe(0);
  });

  it('shows no replace line when nothing is replaced', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed() });
    await propose(page);
    expect(rows(page, 'capture-lines')).toEqual([]);
  });

  it('the outcome says what was removed', async () => {
    const { page } = await start({
      'POST /api/capture/propose': proposed(REPLACING),
      [`POST /api/capture/proposals/${P}/approve`]: { status: 200, body: { written: { id: P, applied: 4, summary: REPLACING.summary, tidied: [{ id: 'old', name: 'Old' }] } } },
    });
    await propose(page);
    page.el('capture-approve').fire('click');
    await settle();
    expect(page.el('capture-outcome-text').textContent).toBe('Written: 4 operations (1 new item, 1 new category, 1 link, kept 1 old note as an earlier version, removed 1 empty category).');
  });
});

describe('a note of several facts (R-015)', () => {
  const FACTS = [{ id: 'note-1', title: '<b>Mum: born</b>', summary: '4 June 1950' }, { id: 'note-1-2', title: 'Mum: phone', summary: '07700 900123' }];
  it('lists the facts that will be added, as text, above the removals and the notes', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed({ summary: { ...SUMMARY, facts: FACTS, removed: [{ id: 'o', title: 'Old', summary: 'x' }], notes: ['a note'] } }) });
    await propose(page);
    const lines = rows(page, 'capture-lines').map(text);
    expect(lines).toEqual(['This note adds 2 facts:', '<b>Mum: born</b>: 4 June 1950', 'Mum: phone: 07700 900123', 'This note replaces: Old (x). The old note will be kept as an earlier version when you approve.', 'Note: a note']);
    expect(rows(page, 'capture-lines')[1].querySelector('[data-slot="text"]').children.length).toBe(0);
  });
  it('shows nothing about facts for a note of one', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed({ summary: { ...SUMMARY, facts: [FACTS[0]] } }) });
    await propose(page);
    expect(rows(page, 'capture-lines')).toEqual([]);
  });
});

describe('conflicts (R-027 D14, D15)', () => {
  const CONFLICTS = [
    { conflict: 1, kind: 'restates', current: { title: 'Start', summary: 'HydraRide starts at 9:00.' }, proposed: { title: 'Start', summary: 'Start is 8am.' } },
    { conflict: 2, kind: 'confirmed', current: { title: 'Date', summary: 'Sunday 6 June 2027.' }, proposed: { title: 'Date', summary: 'Sunday 13 June 2027.' } },
  ];
  it('lists each conflict in plain words, with a choice that keeps the value in the brain by default', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed({ conflicts: CONFLICTS }) });
    await propose(page);
    expect(page.el('capture-conflicts').hidden).toBe(false);
    expect(page.el('capture-conflicts-hint').textContent).toContain('Approving keeps the brain\'s value unless you choose the note\'s');
    expect(rows(page, 'capture-conflicts').map(text)).toEqual([
      '1. The brain holds: HydraRide starts at 9:00. This note says: Start is 8am (an earlier value).',
      '2. The brain holds: Sunday 6 June 2027 (confirmed). This note says: Sunday 13 June 2027.',
    ]);
    const button = rows(page, 'capture-conflicts')[0].querySelector('[data-slot="choice"]');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.textContent).toBe('Will keep the brain\'s value (choose to use the note\'s)');
  });

  it('approving with no choice sends no choices; choosing the note\'s value for one sends just that one', async () => {
    const approvals = [];
    const ok = async () => ({ status: 200, body: { written: { id: P, applied: 3, summary: SUMMARY } } });
    const table = { 'POST /api/capture/propose': proposed({ conflicts: CONFLICTS }), [`POST /api/capture/proposals/${P}/approve`]: ok };
    const first = await start(table);
    await propose(first.page);
    first.page.el('capture-approve').fire('click');
    await settle();
    approvals.push(first.svc.calls.find((c) => c.key.endsWith('/approve')));
    expect(approvals[0].body).toBeUndefined();

    const second = await start(table);
    await propose(second.page);
    rows(second.page, 'capture-conflicts')[1].querySelector('[data-slot="choice"]').fire('click');
    const pressed = rows(second.page, 'capture-conflicts')[1].querySelector('[data-slot="choice"]');
    expect(pressed.getAttribute('aria-pressed')).toBe('true');
    expect(pressed.textContent).toBe('Will use the note\'s value (choose to keep the brain\'s)');
    second.page.el('capture-approve').fire('click');
    await settle();
    const sent = second.svc.calls.find((c) => c.key.endsWith('/approve'));
    expect(sent.body).toEqual({ choices: [{ conflict: 2, use: 'new' }] });
  });

  it('a proposal with no conflicts shows none', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed() });
    await propose(page);
    expect(page.el('capture-conflicts').hidden).toBe(true);
    expect(page.el('capture-conflicts-hint').hidden).toBe(true);
  });
});

describe('who will see each fact, in the preview (R-030 D13)', () => {
  const C = 'c0000000000000001';
  const scope = { kind: 'circle', circleId: C, circleName: 'Ride' };
  const audiences = [{ fact: 1, title: 'A', summary: 'Rider9 has paid', audience: 'organisers', unknownName: 'Rider9' }, { fact: 2, title: 'B', summary: 'Start at 9', audience: 'everyone' }];
  const entries = { [`GET /api/circles/${C}/entries`]: { status: 200, body: { items: [{ handle: 'entry_aaaaaa', name: 'Rider1', createdAt: 1 }] } } };
  const who = (page, i) => rows(page, 'capture-audiences')[i].querySelector('[data-slot="who"]');
  const change = (page, i, value) => { who(page, i).value = value; who(page, i).fire('change'); };

  it('each fact has its choice, the entries are offered, and only what was changed is sent', async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': proposed({ scope, audiences }), [`POST /api/capture/proposals/${P}/approve`]: written, ...entries });
    await propose(page);
    expect(page.el('capture-audiences-hint').hidden).toBe(false);
    expect(page.el('capture-preview-scope-notice').textContent).toContain('members see only their own entries');
    expect(rows(page, 'capture-audiences').map(text)).toEqual(['Rider9 has paid', 'Start at 9']);
    expect(who(page, 1).children.map((o) => o.value)).toEqual(['everyone', 'organisers', 'entry:entry_aaaaaa']);
    change(page, 0, 'new');
    page.el('capture-approve').fire('click');
    await settle();
    expect(svc.calls.find((c) => c.key.endsWith('/approve')).body).toEqual({ audiences: [{ fact: 1, audience: 'entry', name: 'Rider9' }] });
  });

  it('a changed preview is shown in place of the old one, from its heading, with nothing written or carried over', async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': proposed({ scope, audiences }), [`POST /api/capture/proposals/${P}/approve`]: refuse(409, 'PREVIEW_CHANGED', 'read again'), [`GET /api/capture/proposals/${P}`]: { status: 200, body: { proposal: PROPOSAL({ scope, text: 'The new preview', audiences: [{ ...audiences[1], fact: 1 }] }) } }, ...entries });
    await propose(page);
    change(page, 1, 'organisers');
    page.el('capture-approve').fire('click');
    await settle();
    expect(page.el('capture-text').textContent).toBe('The new preview');
    expect(page.el('capture-action-error').textContent).toContain('Nothing has been written');
    expect(page.focused().id).toBe('capture-preview-heading');
    expect(who(page, 0).value).toBe('everyone');
    page.el('capture-approve').fire('click');
    await settle();
    expect(svc.calls.filter((c) => c.key.endsWith('/approve')).at(-1).body).toBeUndefined();
  });

  it('a note for anywhere else shows none of it', async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': proposed() });
    await propose(page);
    expect(page.el('capture-audiences').hidden).toBe(true);
    expect(page.el('capture-audiences-hint').hidden).toBe(true);
    expect(svc.keys().filter((k) => k.includes('/entries'))).toEqual([]);
  });
});

describe('which time each fact is about, in the preview (R-029 D5, D7)', () => {
  const scope = { kind: 'circle', circleId: 'c0000000000000001', circleName: 'Hydra' };
  const editions = [{ fact: 1, title: 'A', summary: 'Rider1 has entered', edition: '2028', assumed: true }, { fact: 2, title: 'B', summary: 'The start is at 9am', standing: true }];
  const NEW = { scope, editions, newEditions: ['2028'], editionOptions: ['2026', '2027', '2028'] };
  const level = (page, i) => rows(page, 'capture-editions')[i].querySelector('[data-slot="level"]');
  const startRow = (page) => rows(page, 'capture-new-editions')[0];
  const approveBody = async (page, svc) => {
    page.el('capture-approve').fire('click');
    await settle();
    return svc.calls.find((c) => c.key.endsWith('/approve')).body;
  };

  it('each fact shows every time or its edition, the assumed one marked and why; nothing changed sends nothing more', async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': proposed(NEW), [`POST /api/capture/proposals/${P}/approve`]: written });
    await propose(page);
    expect(page.el('capture-editions-hint').hidden).toBe(false);
    expect(rows(page, 'capture-editions').map(text)).toEqual(['Rider1 has entered', 'The start is at 9am']);
    expect(level(page, 0).children.map((o) => [o.value, o.textContent])).toEqual([['standing', 'Every time'], ['edition:2026', 'The 2026 edition'], ['edition:2027', 'The 2027 edition'], ['edition:2028', "The 2028 edition (from the note's date)"]]);
    expect(level(page, 0).value).toBe('edition:2028');
    expect(level(page, 1).value).toBe('standing');
    expect(level(page, 0).getAttribute('aria-label')).toBe('Which time: Rider1 has entered');
    expect(rows(page, 'capture-editions')[0].querySelector('[data-slot="why"]').hidden).toBe(false);
    expect(page.el('capture-new-editions').hidden).toBe(false);
    expect(startRow(page).querySelector('[data-slot="startText"]').textContent).toBe('Start the 2028 edition');
    expect(startRow(page).querySelector('[data-slot="start"]').checked).toBe(true);
    expect(await approveBody(page, svc)).toBeUndefined();
  });

  it('a changed level is sent; a date for the new edition is sent with it', async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': proposed(NEW), [`POST /api/capture/proposals/${P}/approve`]: written });
    await propose(page);
    level(page, 1).value = 'edition:2027';
    level(page, 1).fire('change');
    const date = startRow(page).querySelector('[data-slot="date"]');
    expect(date.getAttribute('aria-label')).toBe('Date of the 2028 edition (optional)');
    date.value = '2028-06-04';
    date.fire('change');
    expect(await approveBody(page, svc)).toEqual({ editions: [{ fact: 2, edition: '2027' }], newEditions: [{ edition: '2028', date: '2028-06-04' }] });
  });

  it('declining the new edition moves its facts to the latest the circle has, and sends no date for it', async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': proposed(NEW), [`POST /api/capture/proposals/${P}/approve`]: written });
    await propose(page);
    const box = startRow(page).querySelector('[data-slot="start"]');
    box.checked = false;
    box.fire('change');
    expect(startRow(page).querySelector('[data-slot="start"]').checked).toBe(false);
    expect(startRow(page).querySelector('[data-slot="date"]').disabled).toBe(true);
    expect(await approveBody(page, svc)).toEqual({ editions: [{ fact: 1, edition: '2027' }] });
  });

  it('a circle with no edition to fall back on cannot decline; a note for anywhere else shows none of it', async () => {
    const first = await start({ 'POST /api/capture/propose': proposed({ ...NEW, editionOptions: ['2028'] }) });
    await propose(first.page);
    expect(startRow(first.page).querySelector('[data-slot="start"]').disabled).toBe(true);
    const plain = await start({ 'POST /api/capture/propose': proposed() });
    await propose(plain.page);
    for (const id of ['capture-editions-hint', 'capture-editions', 'capture-new-editions']) expect(plain.page.el(id).hidden, id).toBe(true);
  });

  it('a fact\'s date shows on its "Date:" line (the Backlog item), through the client', async () => {
    const summary = { ...SUMMARY, facts: [{ id: 'note-1', title: 'Water bill', summary: 'Due', date: '1 Feb 2027 (due)' }] };
    const { page } = await start({ 'POST /api/capture/propose': proposed({ summary }) });
    await propose(page);
    expect(rows(page, 'capture-lines').map(text)).toContain('Date: Water bill, 1 Feb 2027 (due)');
  });
});

describe('what approving closes, in the preview (R-031 D14, D15)', () => {
  const closes = [{ closing: 1, title: 'T', summary: 'Toilets need to be resolved.' }, { closing: 2, title: 'C', summary: 'A coach needs to be found', onlyWithNew: true }];
  const tick = (page, i) => rows(page, 'capture-closes')[i].querySelector('[data-slot="close"]');

  it('each is listed, ticked; one unticked is sent as left open; and what was closed is said', async () => {
    const answer = { ...written, body: { written: { ...written.body.written, closed: [{ id: 'note-1', title: 'T', summary: 'Toilets need to be resolved.' }] } } };
    const { page, svc } = await start({ 'POST /api/capture/propose': proposed({ closes }), [`POST /api/capture/proposals/${P}/approve`]: answer });
    await propose(page);
    expect(page.el('capture-closes').hidden).toBe(false);
    expect(rows(page, 'capture-closes').map(text)).toEqual(['This closes: Toilets need to be resolved', 'This closes: A coach needs to be found (only if this note\'s value is used, below)']);
    expect([tick(page, 0).checked, tick(page, 1).checked]).toEqual([true, true]);
    tick(page, 1).checked = false;
    tick(page, 1).fire('change');
    page.el('capture-approve').fire('click');
    await settle();
    expect(svc.calls.find((c) => c.key.endsWith('/approve')).body).toEqual({ leaveOpen: [2] });
    expect(page.el('capture-outcome-text').textContent).toContain('closed 1 fact');
    expect(rows(page, 'capture-closes')).toEqual([]);
  });

  it('all left ticked says it was shown and nothing is left open; someone who may not close is told who can; an odd answer is not shown as a proposal', async () => {
    const plain = await start({ 'POST /api/capture/propose': proposed({ closes }), [`POST /api/capture/proposals/${P}/approve`]: written });
    await propose(plain.page);
    plain.page.el('capture-approve').fire('click');
    await settle();
    expect(plain.svc.calls.find((c) => c.key.endsWith('/approve')).body).toEqual({ leaveOpen: [] });
    const member = await start({ 'POST /api/capture/propose': proposed({ maySettle: [{ title: 'T', summary: 'Toilets need to be resolved.' }] }) });
    await propose(member.page);
    expect(member.page.el('capture-closes').hidden).toBe(true);
    expect(rows(member.page, 'capture-lines').map(text)).toContain('This may settle: Toilets need to be resolved. An owner or manager can mark it done.');
    for (const bad of [{ closes: [{ closing: 2, title: 'T', summary: 's' }] }, { closes: 'x' }, { maySettle: [{ title: 5 }] }]) {
      const { page } = await start({ 'POST /api/capture/propose': proposed(bad) });
      await propose(page);
      expect(page.el('capture-preview').hidden, JSON.stringify(bad)).toBe(true);
    }
  });
});

describe('what kind of thing each fact is, in the preview (R-031 D16)', () => {
  const types = [{ fact: 1, title: 'A', summary: 'Toilets need sorting', type: 'task' }, { fact: 2, title: 'B', summary: 'Subs are £45', type: 'payment', open: true }];
  const kind = (page, i) => rows(page, 'capture-types')[i].querySelector('[data-slot="type"]');
  const approved = async (page, svc) => {
    page.el('capture-approve').fire('click');
    await settle();
    return svc.calls.find((c) => c.key.endsWith('/approve')).body;
  };

  it('shows each fact with its type, and sends nothing when none was changed', async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': proposed({ types }), [`POST /api/capture/proposals/${P}/approve`]: written });
    await propose(page);
    expect(page.el('capture-types-hint').hidden).toBe(false);
    expect(rows(page, 'capture-types').map(text)).toEqual(['Toilets need sorting', 'Subs are £45']);
    expect([kind(page, 0).value, kind(page, 1).value]).toEqual(['task', 'payment-open']);
    expect(kind(page, 0).getAttribute('aria-label')).toBe('What kind of thing: Toilets need sorting');
    expect(await approved(page, svc)).toBeUndefined();
    expect(rows(page, 'capture-types')).toEqual([]);
  });

  it('sends a corrected type', async () => {
    const { page, svc } = await start({ 'POST /api/capture/propose': proposed({ types }), [`POST /api/capture/proposals/${P}/approve`]: written });
    await propose(page);
    kind(page, 0).value = 'question';
    kind(page, 0).fire('change');
    kind(page, 1).value = 'payment';
    kind(page, 1).fire('change');
    expect(await approved(page, svc)).toEqual({ types: [{ fact: 1, type: 'question' }, { fact: 2, type: 'payment' }] });
  });

  it('an answer whose types are not on the list is not shown as a proposal', async () => {
    const { page } = await start({ 'POST /api/capture/propose': proposed({ types: [{ ...types[0], type: 'reminder' }] }) });
    await propose(page);
    expect(page.el('capture-preview').hidden).toBe(true);
  });
});
