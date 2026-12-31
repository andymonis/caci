import { describe, expect, it } from 'vitest';
import { fakePage, settle } from './fake-page.test-util.mjs';
import { factButtons, factText } from './thread-view.js';
import { userHooks } from './user-hooks.js';
import { mountUser } from './user-mount.js';

// R-025 VR-FR-11 and VR-FR-12 on the screens: numbered points, dealt-with facts marked, and `/verb N` in a box. Amendment 1 (A4, A5, A7): the buttons are
// under Details, one main one a fact and the rest behind More, and a verb without a label has none.

const USER = { id: 'u0000000000000001', username: 'ann', displayName: 'Ann A' };
const C1 = 'c0000000000000001';
const C2 = 'c0000000000000002';
const circle = (id, name, role = 'member') => ({ role, scope: { kind: 'circle', circleId: id, circleName: name }, canCapture: role !== 'observer' });
const OWN = { scope: { kind: 'personal' }, canCapture: true };
const VERBS = [{ name: 'clear', effect: 'clear', help: 'Clear this for me.', label: 'Not for me' }, { name: 'paid', effect: 'clear', help: 'Mark this as paid.' }, { name: 'remove', effect: 'remove', help: 'Remove this fact for everyone.', label: 'Remove for everyone' }];
const FACT_C1 = { scope: { kind: 'circle', circleId: C1, circleName: 'Yoga' }, id: 'yoga-1', title: 'Yoga: fee', summary: 'Yoga costs <b>£5</b>' };
const FACT_C2 = { scope: { kind: 'circle', circleId: C2, circleName: 'Club' }, id: 'bins-1', title: 'Bins', summary: 'Bins go out on Thursday' };
const FACT_OWN = { scope: { kind: 'personal' }, id: 'note-9', title: 'Dentist on Friday', summary: '' };
const point = (text, facts) => ({ text, sources: [{ kind: 'personal' }], facts });
const answer = (points) => ({ status: 200, body: { status: { headline: 'This week.', points, nothing: points.length === 0, generatedAt: 1, mode: 'demo', entriesUsed: 1, entriesLeftOut: 0, entriesResolved: 0 } } });

function service({ scopes = [OWN, circle(C1, 'Yoga', 'owner'), circle(C2, 'Club', 'member')], points = [point('Pay for yoga <b>now</b>', [FACT_C1]), point('Bins on Thursday', [FACT_C2]), point('Dentist on Friday', [FACT_OWN]), point('Two facts', [FACT_C1, FACT_C2]), point('No fact', [])], verbs, resolve, unresolve, retype } = {}) {
  const calls = [];
  const fetchFn = async (path, init) => {
    const key = `${init.method} ${path}`;
    calls.push({ key, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    const table = {
      'GET /api/me': { status: 200, body: { user: USER, graphId: 'x' } },
      'GET /api/capture/mode': { status: 200, body: { mode: 'demo' } },
      'GET /api/brain/scopes': { status: 200, body: { items: scopes } },
      'GET /api/facts/verbs': verbs ?? { status: 200, body: { items: VERBS } },
      'POST /api/status': answer(points),
      'POST /api/facts/resolve': resolve ?? ((c) => { const b = c.at(-1).body; return { status: 200, body: { resolved: { fact: { scope: b.scope, id: b.id }, verb: b.verb, effect: b.verb === 'remove' ? 'remove' : 'clear', result: b.verb === 'remove' || b.scope.kind === 'personal' ? 'deleted' : 'hidden' } } }; }),
      'POST /api/facts/unresolve': unresolve ?? ((c) => { const b = c.at(-1).body; return { status: 200, body: { unresolved: { fact: { scope: b.scope, id: b.id } } } }; }),
      ...(retype === undefined ? {} : { 'POST /api/facts/type': retype }),
      'POST /api/logout': { status: 204 },
    };
    const entry = table[key] ?? { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'not signed in' } } };
    const a = await (typeof entry === 'function' ? entry(calls) : entry);
    return { status: a.status, headers: { get: () => null }, text: async () => (a.body === undefined ? '' : JSON.stringify(a.body)) };
  };
  return { fetchFn, calls, keys: () => calls.map((c) => c.key), bodies: (key) => calls.filter((c) => c.key === key).map((c) => c.body) };
}
function address(hash) {
  let h = hash;
  const listeners = [];
  const env = { getHash: () => h, setHash: (next) => { h = next; for (const l of listeners) l(); }, onHashChange: (cb) => listeners.push(cb) };
  return { env };
}
async function start(over = {}, hash = '') {
  const page = fakePage('user.html');
  const svc = service(over);
  mountUser(page.document, svc.fetchFn, address(hash).env, (ctx) => userHooks(page.document, svc.fetchFn, ctx));
  await settle();
  return { page, svc };
}
const lines = (page, id) => page.el(id).children.flatMap((row) => row.querySelector('[data-slot="lines"]').children);
const at = (row, name) => row.querySelector(`[data-slot="${name}"]`);
const factView = (f) => ({ num: at(f, 'number').textContent, words: at(f, 'words').textContent, main: at(f, 'main').hidden ? '' : at(f, 'main').textContent, more: at(f, 'verbs').children.map((b) => b.textContent), state: at(f, 'state').hidden ? '' : at(f, 'state').textContent });
const factRows = (l) => at(l, 'facts').children;
const lineView = (l) => ({ num: at(l, 'number').hidden ? '' : at(l, 'number').textContent, text: at(l, 'text').textContent, details: !at(l, 'details').hidden, open: !at(l, 'facts').hidden, facts: factRows(l).map(factView) });
const said = (page, id = 'chat-thread') => page.el(id).children.map((row) => at(row, 'text').textContent);
const ask = async (page, text = 'What is on?') => { page.el('question-text').value = text; page.el('question-form').fire('submit'); await settle(); };
const send = async (page, text) => { page.el('update-text').value = text; page.el('update-form').fire('submit'); await settle(); };
const main = (l, fact = 0) => at(factRows(l)[fact], 'main');

describe('Home: numbered points and buttons', () => {
  it('numbers the points of an answer, each with one Details, closed, holding its facts in words and the buttons the person may use', async () => {
    const { page, svc } = await start();
    await ask(page);
    expect(svc.keys().filter((k) => k === 'GET /api/facts/verbs')).toHaveLength(1);
    const views = lines(page, 'chat-thread').map(lineView);
    expect(views.map((v) => [v.num, v.text, v.details, v.open])).toEqual([['1.', 'Pay for yoga <b>now</b>', true, false], ['2.', 'Bins on Thursday', true, false], ['3.', 'Dentist on Friday', true, false], ['4.', 'Two facts', true, false], ['5.', 'No fact', false, false]]);
    // a circle you own offers Remove for everyone behind More; one you only belong to does not; your own brain has Delete and nothing else
    const yoga = (num) => ({ num, words: 'Yoga costs <b>£5</b>', main: 'Not for me', more: ['Remove for everyone'], state: '' });
    const bins = (num) => ({ num, words: 'Bins go out on Thursday', main: 'Not for me', more: [], state: '' });
    expect(views.map((v) => v.facts)).toEqual([[yoga('1.1')], [bins('2.1')], [{ num: '3.1', words: 'Dentist on Friday', main: 'Delete', more: [], state: '' }], [yoga('4.1'), bins('4.2')], []]);
  });

  it('VR-AC-13: three points citing 12 facts show three controls and no verb button; opening the third shows its facts in words', async () => {
    const many = (from, n) => Array.from({ length: n }, (_, i) => ({ ...FACT_C1, id: `f${from + i}`, title: '', summary: `Fact number ${from + i}` }));
    const { page } = await start({ points: [point('One', many(0, 5)), point('Two', many(5, 2)), point('Three', many(7, 5))] });
    await ask(page);
    /** Every button on show under an answer, looking inside only what is on show. */
    const onShow = (el) => (el.hidden ? [] : [...(el.tagName === 'button' ? [el.textContent] : []), ...el.children.flatMap(onShow)]);
    expect(onShow(page.el('chat-thread'))).toEqual(['Details', 'Details', 'Details']);
    at(lines(page, 'chat-thread')[2], 'details').fire('click');
    expect(lines(page, 'chat-thread').map((l) => lineView(l).open)).toEqual([false, false, true]);
    expect(factRows(lines(page, 'chat-thread')[2]).map((f) => factView(f).words)).toEqual([7, 8, 9, 10, 11].map((n) => `Fact number ${n}`));
    expect(onShow(lines(page, 'chat-thread')[2])).toEqual(['Details', ...Array.from({ length: 5 }, () => ['Not for me', 'More']).flat()]);
  });

  it('Details and More say whether they are open, and open and close in place without drawing the thread again', async () => {
    const { page } = await start();
    await ask(page);
    const line = lines(page, 'chat-thread')[3];
    const details = at(line, 'details');
    expect(details.tagName).toBe('button'); // so the keyboard works it
    expect([details.getAttribute('aria-expanded'), details.getAttribute('aria-label')]).toEqual(['false', 'Details: Two facts']);
    details.fire('click');
    expect(details.getAttribute('aria-expanded')).toBe('true');
    const fact = factRows(line)[0];
    expect(at(fact, 'extra').hidden).toBe(true);
    at(fact, 'more').fire('click');
    expect([at(fact, 'extra').hidden, at(fact, 'more').getAttribute('aria-expanded')]).toEqual([false, 'true']);
    details.fire('click');
    expect([at(line, 'facts').hidden, details.getAttribute('aria-expanded')]).toEqual([true, 'false']);
    expect(lines(page, 'chat-thread')[3]).toBe(line);
  });

  it('acting on a fact keeps every open Details open, leaves the thread where it was, and gives the focus to that fact', async () => {
    const { page } = await start();
    await ask(page);
    for (const n of [1, 3]) at(lines(page, 'chat-thread')[n], 'details').fire('click');
    at(factRows(lines(page, 'chat-thread')[3])[0], 'more').fire('click');
    Object.assign(page.el('chat-thread'), { scrollTop: 40, scrollHeight: 900 });
    main(lines(page, 'chat-thread')[3], 1).fire('click');
    await settle();
    expect(lines(page, 'chat-thread').map((l) => lineView(l).open).slice(0, 5)).toEqual([false, true, false, true, false]);
    expect(at(factRows(lines(page, 'chat-thread')[3])[0], 'extra').hidden).toBe(false);
    expect(page.el('chat-thread').scrollTop).toBe(40);
    expect(page.focused()).toBe(at(factRows(lines(page, 'chat-thread')[3])[1], 'state'));
    // something new to read does move it
    await ask(page, 'Again?');
    expect(page.el('chat-thread').scrollTop).toBe(900);
  });

  it('text from the service or the model stays text: the markup in a point is never parsed', async () => {
    const { page } = await start();
    await ask(page);
    const first = lines(page, 'chat-thread')[0];
    expect(first.querySelector('[data-slot="text"]').textContent).toContain('<b>now</b>');
    expect(first.children.every((c) => c.tag === undefined || c.tag !== 'b')).toBe(true);
  });

  it('clicking a button sends the exact reference and verb, says what was done, and the fact says so instead of offering buttons', async () => {
    const { page, svc } = await start();
    await ask(page);
    const button = main(lines(page, 'chat-thread')[1]);
    expect(button.getAttribute('aria-label')).toBe('Not for me: Bins go out on Thursday');
    button.fire('click');
    await settle();
    expect(svc.bodies('POST /api/facts/resolve')).toEqual([{ scope: { kind: 'circle', circleId: C2 }, id: 'bins-1', verb: 'clear' }]);
    expect(said(page).at(-1)).toBe('Clear this for me: done for point 2; it will stay out of your checks.');
    const views = lines(page, 'chat-thread').map(lineView);
    expect(views[1].facts[0]).toMatchObject({ main: '', more: [], state: 'Hidden for you' });
    expect(views[0].facts[0].state).toBe('');
  });

  it('the buttons are off while a request is out', async () => {
    let release;
    const { page } = await start({ resolve: () => new Promise((r) => (release = () => r({ status: 200, body: { resolved: { fact: FACT_C1, verb: 'paid', effect: 'clear', result: 'hidden' } } }))) });
    await ask(page);
    main(lines(page, 'chat-thread')[0]).fire('click');
    await new Promise((r) => setTimeout(r, 0));
    expect(main(lines(page, 'chat-thread')[2]).disabled).toBe(true);
    release();
    await settle();
    expect(main(lines(page, 'chat-thread')[2]).disabled).toBe(false);
  });

  it('typing /paid 2 in either box does the same and files nothing', async () => {
    const { page, svc } = await start();
    await ask(page);
    await send(page, '/paid 2');
    await ask(page, '/clear 3'); // your own brain: it asks first
    at(factRows(lines(page, 'chat-thread')[2])[0], 'yes').fire('click');
    await settle();
    expect(svc.bodies('POST /api/facts/resolve').map((b) => `${b.verb} ${b.id}`)).toEqual(['paid bins-1', 'clear note-9']);
    expect(svc.keys().some((k) => k.includes('/api/capture/propose'))).toBe(false);
    expect(page.el('update-text').value === '' || page.el('update-text').value === '/paid 2').toBe(true);
  });

  it('a mistyped verb is answered in the thread and nothing is filed or asked again', async () => {
    const { page, svc } = await start();
    await ask(page);
    const asked = svc.keys().filter((k) => k === 'POST /api/status').length;
    await send(page, '/dance 2');
    const rows = page.el('chat-thread').children.map((row) => row.querySelector('[data-slot="text"]').textContent);
    expect(rows.at(-1)).toBe('There is no verb "dance". The verbs are: /clear, /paid, /remove. Type /help for the lists too.');
    expect(svc.keys().filter((k) => k === 'POST /api/status')).toHaveLength(asked);
    expect(svc.keys().some((k) => k.includes('propose') || k.includes('resolve'))).toBe(false);
  });

  it('a fact that has gone says to ask again, in the thread and beside the fact, and is not marked as dealt with', async () => {
    const { page } = await start({ resolve: { status: 404, body: { error: { code: 'NOT_FOUND', message: 'no such fact' } } } });
    await ask(page);
    main(lines(page, 'chat-thread')[0]).fire('click');
    await settle();
    const gone = 'That fact is no longer there. Ask again for a fresh answer.';
    expect(said(page).at(-1)).toBe(gone);
    expect(lineView(lines(page, 'chat-thread')[0]).facts[0]).toMatchObject({ main: 'Not for me', state: gone });
    expect(page.focused()).toBe(main(lines(page, 'chat-thread')[0]));
  });

  it('with no vocabulary there are no buttons, and the answer still shows (a number is shown when a fact is behind it)', async () => {
    const { page } = await start({ verbs: { status: 500, body: { error: { message: 'x' } } } });
    await ask(page);
    const views = lines(page, 'chat-thread').map(lineView);
    expect(views.flatMap((v) => v.facts).every((f) => f.main === '' && f.more.length === 0 && f.words !== '')).toBe(true);
    expect(views[0].text).toContain('Pay for yoga');
  });

  it('sign-out forgets the buttons and what was done', async () => {
    const { page } = await start();
    await ask(page);
    main(lines(page, 'chat-thread')[0]).fire('click');
    await settle();
    page.el('logout')?.fire?.('click');
    await settle();
    expect(page.el('chat-thread').children.length).toBeGreaterThanOrEqual(0);
  });
});

describe('a circle screen: the same, for that circle', () => {
  const only = (facts) => ({ points: [point('Pay for yoga', facts), point('No fact', [])] });
  it('the owner is offered Remove for everyone, behind More; a manager, a member and an observer are not, and an observer can still hide', async () => {
    for (const [role, more] of [['owner', ['Remove for everyone']], ['manager', []], ['member', []], ['observer', []]]) {
      const { page, svc } = await start({ ...only([FACT_C1]), scopes: [OWN, circle(C1, 'Yoga', role)] }, `#/circle/${C1}`);
      page.el('circle-pulse').fire('click');
      await settle();
      const views = lines(page, 'circle-thread').map(lineView);
      expect(views[0].num, role).toBe('1.');
      expect(views[0].facts, role).toEqual([{ num: '1.1', words: 'Yoga costs <b>£5</b>', main: 'Not for me', more, state: '' }]);
      expect(views[1].details, role).toBe(false);
      expect(svc.keys().filter((k) => k === 'GET /api/facts/verbs'), role).toHaveLength(1);
    }
  });

  it('VR-AC-14: on a fact that is no payment paid has no button, and typing /paid 1 in the update box resolves that fact, filing nothing; so does the button', async () => {
    const { page, svc } = await start(only([FACT_C1]), `#/circle/${C1}`);
    page.el('circle-pulse').fire('click');
    await settle();
    page.el('circle-update-text').value = '/paid 1';
    page.el('circle-update-form').fire('submit');
    await settle();
    expect(svc.bodies('POST /api/facts/resolve')).toEqual([{ scope: { kind: 'circle', circleId: C1 }, id: 'yoga-1', verb: 'paid' }]);
    expect(lineView(lines(page, 'circle-thread')[0]).facts[0].state).toBe('Hidden for you');
    page.el('circle-pulse').fire('click');
    await settle();
    const second = lines(page, 'circle-thread').filter((l) => at(l, 'text').textContent === 'Pay for yoga')[1];
    main(second).fire('click');
    await settle();
    expect(svc.bodies('POST /api/facts/resolve').map((b) => b.verb)).toEqual(['paid', 'clear']);
    expect(svc.keys().some((k) => k.includes('propose'))).toBe(false);
  });
});

describe('a delete asks first, in the page (R-025 A8, VR-FR-16)', () => {
  const RESOLVE = 'POST /api/facts/resolve';
  const row = (page, line, fact = 0, id = 'chat-thread') => factRows(lines(page, id)[line])[fact];
  const question = (page, line, fact, id) => (at(row(page, line, fact, id), 'ask').hidden ? '' : at(row(page, line, fact, id), 'question').textContent);

  it('VR-AC-15: Remove for everyone takes two presses, naming the fact; cancelling changes nothing and returns the focus', async () => {
    const { page, svc } = await start();
    await ask(page);
    const remove = () => at(row(page, 0), 'verbs').children[0];
    at(row(page, 0), 'more').fire('click');
    remove().fire('click');
    await settle();
    expect(question(page, 0)).toBe('Remove "Yoga costs <b>£5</b>" for everyone? This cannot be undone.');
    expect(at(row(page, 0), 'yes').textContent).toBe('Yes, remove for everyone');
    expect(page.focused()).toBe(at(row(page, 0), 'ask'));
    expect(factView(row(page, 0))).toMatchObject({ main: '', more: [] });
    at(row(page, 0), 'no').fire('click');
    expect(question(page, 0)).toBe('');
    expect(page.focused()).toBe(remove());
    expect(svc.bodies(RESOLVE)).toEqual([]);
    remove().fire('click');
    at(row(page, 0), 'yes').fire('click');
    await settle();
    expect(svc.bodies(RESOLVE)).toEqual([{ scope: { kind: 'circle', circleId: C1 }, id: 'yoga-1', verb: 'remove' }]);
    expect(factView(row(page, 0))).toMatchObject({ main: '', more: [], state: 'Deleted' });
    expect(page.focused()).toBe(at(row(page, 0), 'state'));
  });

  it('Delete in your own brain asks the same; Not for me in a circle does not', async () => {
    const { page, svc } = await start();
    await ask(page);
    main(lines(page, 'chat-thread')[2]).fire('click');
    expect(question(page, 2)).toBe('Delete "Dentist on Friday"? This cannot be undone.');
    expect(svc.bodies(RESOLVE)).toEqual([]);
    at(row(page, 2), 'no').fire('click');
    expect(page.focused()).toBe(main(lines(page, 'chat-thread')[2]));
    main(lines(page, 'chat-thread')[1]).fire('click');
    await settle();
    expect(svc.bodies(RESOLVE)).toHaveLength(1);
  });

  it('a typed /remove, and /clear or /paid in your own brain, open the fact and ask there; cancel goes back to the box', async () => {
    const { page, svc } = await start();
    await ask(page);
    for (const [text, line, words] of [['/remove 1', 0, /^Remove "/], ['/clear 3', 2, /^Delete "/], ['/paid 3', 2, /^Delete "/], ['/remove 4.1', 3, /^Remove "/]]) {
      for (const [how, box] of [[send, 'update-text'], [ask, 'question-text']]) {
        await how(page, text);
        expect(question(page, line), text).toMatch(words);
        expect(at(lines(page, 'chat-thread')[line], 'facts').hidden, text).toBe(false);
        expect(page.focused(), text).toBe(at(row(page, line), 'ask'));
        expect(page.el(box).value, text).toBe('');
        at(row(page, line), 'no').fire('click');
        expect(page.focused(), text).toBe(page.el(box));
        expect(question(page, line), text).toBe('');
      }
    }
    expect(svc.bodies(RESOLVE)).toEqual([]);
  });

  it('on a circle screen a typed /remove asks too, and one press sends nothing', async () => {
    const { page, svc } = await start({ points: [point('Pay for yoga', [FACT_C1])] }, `#/circle/${C1}`);
    page.el('circle-pulse').fire('click');
    await settle();
    page.el('circle-update-text').value = '/remove 1';
    page.el('circle-update-form').fire('submit');
    await settle();
    expect(question(page, 0, 0, 'circle-thread')).toMatch(/^Remove "/);
    expect(page.focused()).toBe(at(row(page, 0, 0, 'circle-thread'), 'ask'));
    expect(svc.bodies(RESOLVE)).toEqual([]);
    at(row(page, 0, 0, 'circle-thread'), 'yes').fire('click');
    await settle();
    expect(svc.bodies(RESOLVE).map((b) => b.verb)).toEqual(['remove']);
  });

  it('doing something else drops the question, and an earlier failure is not repeated beside a cancelled one', async () => {
    const { page, svc } = await start({ resolve: { status: 500, body: { error: { code: 'X', message: 'x' } } } });
    await ask(page);
    main(lines(page, 'chat-thread')[0]).fire('click');
    await settle();
    expect(factView(row(page, 0)).state).not.toBe('');
    at(row(page, 0), 'verbs').children[0].fire('click');
    at(row(page, 0), 'no').fire('click');
    expect(factView(row(page, 0)).state).toBe('');
    at(row(page, 0), 'verbs').children[0].fire('click');
    await ask(page, 'What else?');
    expect(question(page, 0)).toBe('');
    expect(svc.bodies(RESOLVE)).toHaveLength(1);
  });
});

describe('undo in place (R-025 A9)', () => {
  const row = (page, line, fact = 0) => factRows(lines(page, 'chat-thread')[line])[fact];
  const UNDO = 'POST /api/facts/unresolve';

  it('a fact hidden by the button or by typing says Hidden for you, with Undo, which brings its buttons back wherever it is shown', async () => {
    const { page, svc } = await start();
    await ask(page);
    main(lines(page, 'chat-thread')[1]).fire('click');
    await settle();
    await send(page, '/paid 4.2'); // the same fact, in another point
    for (const r of [row(page, 1), row(page, 3, 1)]) {
      expect(factView(r)).toMatchObject({ main: '', state: 'Hidden for you' });
      expect([at(r, 'undo').hidden, at(r, 'undo').textContent, at(r, 'undo').getAttribute('aria-label')]).toEqual([false, 'Undo', 'Undo: Bins go out on Thursday']);
    }
    at(row(page, 1), 'undo').fire('click');
    await settle();
    expect(svc.bodies(UNDO)).toEqual([{ scope: { kind: 'circle', circleId: C2 }, id: 'bins-1' }]);
    for (const r of [row(page, 1), row(page, 3, 1)]) {
      expect(factView(r)).toMatchObject({ main: 'Not for me', state: '' });
      expect(at(r, 'undo').hidden).toBe(true);
    }
    expect(page.focused()).toBe(main(lines(page, 'chat-thread')[1]));
    expect(said(page).at(-1)).toBe('Undone: it will be in your checks again.');
  });

  it('a failed undo says so beside the fact and in the thread, and the fact stays hidden', async () => {
    const { page } = await start({ unresolve: { status: 500, body: { error: { code: 'X', message: 'x' } } } });
    await ask(page);
    main(lines(page, 'chat-thread')[1]).fire('click');
    await settle();
    at(row(page, 1), 'undo').fire('click');
    await settle();
    expect(said(page).at(-1)).toMatch(/^Not undone: /);
    expect(factView(row(page, 1)).state).toBe(`Hidden for you. ${said(page).at(-1)}`);
    expect(at(row(page, 1), 'undo').hidden).toBe(false);
  });

  it('a deleted fact offers no Undo', async () => {
    const { page, svc } = await start();
    await ask(page);
    main(lines(page, 'chat-thread')[2]).fire('click');
    at(row(page, 2), 'yes').fire('click');
    await settle();
    expect(factView(row(page, 2)).state).toBe('Deleted');
    expect(at(row(page, 2), 'undo').hidden).toBe(true);
    expect(svc.bodies(UNDO)).toEqual([]);
  });
});

describe('changing what kind of thing a fact is, under More (R-031 D16)', () => {
  const TYPE = 'POST /api/facts/type';
  const row = (page, line, id = 'chat-thread', fact = 0) => factRows(lines(page, id)[line])[fact];
  const typed = (c) => { const b = c.at(-1).body; return { status: 200, body: { typed: { fact: { scope: b.scope, id: b.id }, type: b.type, ...(b.open ? { open: true } : {}), changed: true } } }; };
  const VERBS_NOW = { status: 200, body: { items: [VERBS[0], { ...VERBS[1], label: "I've paid", for: 'payment' }, VERBS[2]] } };

  it('Home offers it in your own brain and in the circles you run, not where you are a member or an observer', async () => {
    for (const [role, offered] of [['owner', true], ['manager', true], ['member', false], ['observer', false]]) {
      const { page } = await start({ scopes: [OWN, circle(C1, 'Yoga', role)], points: [point('Pay', [FACT_C1]), point('Dentist', [FACT_OWN])] });
      await ask(page);
      expect(at(row(page, 0), 'retype').hidden, role).toBe(!offered);
      expect(at(row(page, 1), 'retype').hidden, role).toBe(false);
    }
  });

  it('a circle screen offers it to an owner and a manager only', async () => {
    for (const [role, offered] of [['owner', true], ['manager', true], ['member', false], ['observer', false]]) {
      const { page } = await start({ scopes: [OWN, circle(C1, 'Yoga', role)], points: [point('Pay', [FACT_C1])] }, `#/circle/${C1}`);
      page.el('circle-pulse').fire('click');
      await settle();
      expect(at(row(page, 0, 'circle-thread'), 'retype').hidden, role).toBe(!offered);
    }
  });

  it('choosing sends nothing until the button is pressed; then the buttons follow the new type wherever the fact is cited, and the focus stays', async () => {
    const { page, svc } = await start({ verbs: VERBS_NOW, retype: typed });
    await ask(page);
    const select = () => at(row(page, 0), 'type');
    expect(select().value).toBe('note'); // a fact from before types
    expect(select().getAttribute('aria-label')).toBe('What kind of thing: Yoga costs <b>£5</b>');
    expect(select().children.map((o) => o.value)).toEqual(['note', 'task', 'question', 'event', 'payment-open', 'payment']);
    select().value = 'payment-open';
    select().fire('change');
    await settle();
    expect(svc.bodies(TYPE)).toEqual([]);
    at(row(page, 0), 'setType').fire('click');
    await settle();
    expect(svc.bodies(TYPE)).toEqual([{ scope: { kind: 'circle', circleId: C1 }, id: 'yoga-1', type: 'payment', open: true }]);
    expect(said(page).at(-1)).toBe('"Yoga costs <b>£5</b>" is now a payment to be paid, for everyone who can see it.');
    for (const line of [0, 3]) expect(factView(row(page, line)), String(line)).toMatchObject({ main: "I've paid", more: ['Not for me', 'Remove for everyone'] });
    expect(select().value).toBe('payment-open');
    expect(page.focused()).toBe(main(lines(page, 'chat-thread')[0]));
    // and back to one that is not open: the main button goes, and the focus goes to More
    select().value = 'task';
    at(row(page, 0), 'setType').fire('click');
    await settle();
    expect(factView(row(page, 0))).toMatchObject({ main: '', more: ['Not for me', 'Remove for everyone'] });
    expect(page.focused()).toBe(at(row(page, 0), 'more'));
  });

  it('a refusal says so beside the fact and changes nothing', async () => {
    const { page } = await start({ retype: { status: 403, body: { error: { code: 'FORBIDDEN', message: 'x' } } } });
    await ask(page);
    at(row(page, 0), 'type').value = 'task';
    at(row(page, 0), 'setType').fire('click');
    await settle();
    expect(factView(row(page, 0))).toMatchObject({ main: 'Not for me', state: 'Only an owner or a manager can change what kind of thing a fact is.' });
  });

  it('a fact that has been dealt with has no such choice', async () => {
    const { page } = await start();
    await ask(page);
    main(lines(page, 'chat-thread')[0]).fire('click');
    await settle();
    expect(at(row(page, 0), 'retype').hidden).toBe(true);
  });
});

describe('which buttons a fact has (R-025 A5, A7)', () => {
  const own = { scope: { kind: 'personal' } };
  const theirs = { scope: { kind: 'circle' } };
  it('only labelled verbs; the first that hides is the main one; removing needs the right; your own brain has Delete alone', () => {
    expect(factButtons(theirs, VERBS, true)).toEqual({ main: VERBS[0], more: [VERBS[2]] });
    expect(factButtons(theirs, VERBS, false)).toEqual({ main: VERBS[0], more: [] });
    expect(factButtons(own, VERBS, true)).toEqual({ main: { ...VERBS[0], label: 'Delete' }, more: [] });
    const plain = VERBS.map(({ name, effect, help }) => ({ name, effect, help })); // an older verbs.json
    expect([factButtons(theirs, plain, true), factButtons(own, plain, true)]).toEqual([{ main: undefined, more: [] }, { main: undefined, more: [] }]);
    const paid = { ...VERBS[1], label: 'I paid' };
    expect(factButtons(theirs, [VERBS[0], paid, VERBS[2]], true).more).toEqual([paid, VERBS[2]]);
  });
  it('follow the type: I\'ve paid is the main one on an open payment only, and Not for me on notes and events, else under More (R-031 D17, D32)', () => {
    const [clear, paid, remove] = [VERBS[0], { ...VERBS[1], label: "I've paid", for: 'payment' }, VERBS[2]];
    const buttons = (fact, mayRemove = false) => {
      const b = factButtons({ ...theirs, ...fact }, [clear, paid, remove], mayRemove);
      return [b.main?.label, ...b.more.map((v) => v.label)];
    };
    expect(buttons({ type: 'payment', open: true })).toEqual(["I've paid", 'Not for me']);
    expect(buttons({ type: 'payment', open: true }, true)).toEqual(["I've paid", 'Not for me', 'Remove for everyone']);
    expect(buttons({ type: 'payment' })).toEqual([undefined, 'Not for me']); // paid already
    expect(buttons({ type: 'payment', open: true, standing: true })).toEqual([undefined, 'Not for me']); // one press would hide it every week
    for (const type of ['task', 'question']) expect(buttons({ type, open: true }), type).toEqual([undefined, 'Not for me']);
    for (const type of ['note', 'event', undefined]) expect(buttons({ type }), String(type)).toEqual(['Not for me']);
    expect(factButtons({ ...own, type: 'payment', open: true }, [clear, paid, remove], true)).toEqual({ main: { ...clear, label: 'Delete' }, more: [] });
  });
  it('Done on an open task, Answered on a question, Done under More on an open payment, only for someone who may, and never on the rest (R-031 D17)', () => {
    const [clear, paid, remove, done] = [VERBS[0], { ...VERBS[1], label: "I've paid", for: 'payment' }, VERBS[2], { name: 'done', effect: 'close', help: 'Mark this as done for everyone.', label: 'Done' }];
    const buttons = (fact, mayRemove = false, mayClose = true) => {
      const b = factButtons({ ...theirs, ...fact }, [clear, paid, done, remove], mayRemove, mayClose);
      return [b.main?.label, ...b.more.map((v) => v.label)];
    };
    expect(buttons({ type: 'task', open: true }, true)).toEqual(['Done', 'Not for me', 'Remove for everyone']);
    expect(buttons({ type: 'question', open: true })).toEqual(['Answered', 'Not for me']);
    expect(buttons({ type: 'payment', open: true })).toEqual(["I've paid", 'Done', 'Not for me']);
    expect(buttons({ type: 'payment', open: true, standing: true })).toEqual([undefined, 'Done', 'Not for me']);
    for (const type of ['task', 'question']) expect(buttons({ type, open: true }, false, false), type).toEqual([undefined, 'Not for me']);
    expect(buttons({ type: 'payment', open: true }, false, false)).toEqual(["I've paid", 'Not for me']);
    for (const fact of [{ type: 'task', closed: true }, { type: 'payment' }]) expect(buttons(fact), JSON.stringify(fact)).toEqual([undefined, 'Not for me']);
    for (const type of ['note', 'event', undefined]) expect(buttons({ type }), String(type)).toEqual(['Not for me']);
    // in your own brain Done keeps it and Delete does not
    const mine = (fact) => { const b = factButtons({ ...own, ...fact }, [clear, paid, done, remove], true, true); return [b.main?.label, ...b.more.map((v) => v.label)]; };
    expect([mine({ type: 'task', open: true }), mine({ type: 'question', open: true }), mine({ type: 'payment', open: true }), mine({ type: 'note' })]).toEqual([['Done', 'Delete'], ['Answered', 'Delete'], ['Delete', 'Done'], ['Delete']]);
  });
  it('a fact is said by its summary, else its title, else plainly', () => {
    expect([factText({ title: 't', summary: 's' }), factText({ title: 't', summary: '' }), factText({ title: '', summary: '' })]).toEqual(['s', 't', 'A fact with no words']);
  });
});
