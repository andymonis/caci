import { describe, expect, it } from 'vitest';
import { createChatSession } from './chat-session.js';

// R-031 D18, D19: a quick command lists facts with no model, and the list works like any answer.
const C1 = 'c0123456789abcdef';
const okv = (value) => ({ ok: true, value });
const VERBS = [{ name: 'clear', effect: 'clear', help: 'Clear this for me.' }, { name: 'paid', effect: 'clear', help: 'Mark this as paid.' }];
const task = (n, extra = {}) => ({ scope: { kind: 'circle', circleId: C1, circleName: 'Yoga' }, id: `t${n}`, title: '', summary: `Task ${n}`, type: 'task', open: true, ...extra });
const page = (items, extra = {}) => okv({ type: 'task', items, total: items.length, nextCursor: null, cut: false, ...extra });

function make({ lists = [page([task(1), task(2)])], circle, verbs = () => okv({ items: VERBS }) } = {}) {
  const calls = [];
  const rec = (name, fn) => (...a) => (calls.push([name, ...a]), Promise.resolve(fn(...a)));
  const notes = Object.fromEntries(['mode', 'propose', 'approve', 'reject', 'status', 'check', 'pulse'].map((m) => [m, rec(m, () => okv({ mode: 'demo', headline: 'An answer.', nothing: false, points: [{ text: 'P', sources: [{ kind: 'personal' }], facts: [task(9)] }] }))]));
  let at = 0;
  const facts = { verbs: rec('verbs', verbs), resolve: rec('resolve', (fact, verb) => okv({ fact, verb, effect: 'clear', result: 'hidden' })), unresolve: rec('unresolve', (fact) => okv({ fact })), ofType: rec('ofType', () => lists[Math.min(at++, lists.length - 1)]) };
  const s = createChatSession({ notes, facts, timeZone: () => 'Europe/London', ...(circle === undefined ? {} : { circle }) });
  return { s, calls, last: () => s.getState().messages.at(-1), named: (n) => calls.filter((c) => c[0] === n).map((c) => c.slice(1)) };
}
const YOGA = { circleId: C1, circleName: 'Yoga', canCapture: true };

describe('a list in the thread', () => {
  it('on Home it reads everything the person can read; in a circle that circle; before the model is known, and asking none', async () => {
    const home = make();
    expect(await home.s.send('/tasks')).toEqual({ ok: true });
    expect(home.named('ofType')).toEqual([['task', { all: false, timeZone: 'Europe/London' }]]);
    expect(home.last()).toMatchObject({ from: 'cacci', kind: 'answer', text: '2 open tasks.', lines: ['Task 1', 'Task 2'], origin: 'From: "Yoga"' });
    expect(home.calls.map((c) => c[0])).toEqual(['ofType']);
    const there = make({ circle: { ...YOGA, canCapture: false } }); // someone who may only read
    await there.s.send('/tasks all');
    expect(there.named('ofType')).toEqual([['task', { all: true, timeZone: 'Europe/London', scope: { kind: 'circle', circleId: C1 } }]]);
  });
  it('each command lists its type, through either box on Home', async () => {
    const h = make();
    for (const [i, c] of ['/questions', '/payments', '  /events '].entries()) await h.s[i % 2 === 0 ? 'ask' : 'send'](c);
    expect(h.named('ofType').map((a) => a[0])).toEqual(['question', 'payment', 'event']);
    for (const never of ['propose', 'status']) expect(h.named(never)).toEqual([]);
  });
  it('/verb N acts on the line of the list, by its exact fact', async () => {
    const h = make();
    await h.s.send('/tasks');
    expect(await h.s.send('/paid 2')).toEqual({ ok: true, result: 'hidden' });
    expect(h.named('resolve')[0]).toEqual([expect.objectContaining({ id: 't2' }), 'paid']);
  });
  it('what the person has hidden is open, says so and can be undone', async () => {
    const h = make({ lists: [page([task(1), task(2, { hidden: true })])] });
    await h.s.send('/tasks');
    const m = h.last();
    expect(m.openLines).toEqual([1]);
    expect([h.s.outcomeOf(m.id, 0), h.s.outcomeOf(m.id, 1)]).toEqual([undefined, 'hidden']);
    expect((await h.s.undo(m.id, 1)).ok).toBe(true);
    expect(h.named('unresolve')[0][0]).toMatchObject({ id: 't2' });
    expect(h.s.outcomeOf(m.id, 1)).toBeUndefined();
  });
  it('an empty list says so', async () => {
    const h = make({ lists: [page([])] });
    await h.s.send('/tasks');
    expect(h.last()).toMatchObject({ kind: 'answer', text: 'No open tasks.', lines: [], origin: '' });
  });
});

describe('more', () => {
  it('goes on from where the list stopped, the same way, until it ends', async () => {
    const h = make({ lists: [page([task(1), task(2)], { total: 3, nextCursor: 'abc' }), page([task(3)], { total: 3 })] });
    await h.s.send('/tasks all');
    expect(h.last()).toMatchObject({ text: '3 tasks in all: 1 to 2.', origin: 'From: "Yoga". Type /tasks more for the next ones.' });
    await h.s.send('/tasks more');
    expect(h.named('ofType')[1]).toEqual(['task', { all: true, timeZone: 'Europe/London', cursor: 'abc' }]);
    expect(h.last()).toMatchObject({ text: '3 tasks in all: 3 to 3.', lines: ['Task 3'], origin: 'From: "Yoga"' });
    expect(await h.s.send('/tasks more')).toMatchObject({ ok: false });
    expect(h.last().text).toBe('That is all of them.');
    expect(h.named('ofType')).toHaveLength(2);
  });
  it('of a list not shown, or shown before signing out, is refused', async () => {
    const h = make({ lists: [page([task(1)], { total: 9, nextCursor: 'abc' })] });
    await h.s.send('/tasks more');
    expect(h.last().text).toBe('Type /tasks first.');
    await h.s.send('/tasks');
    await h.s.send('/payments more');
    expect(h.last().text).toBe('Type /payments first.');
    h.s.reset();
    await h.s.send('/tasks more');
    expect(h.last().text).toBe('Type /tasks first.');
  });
});

describe('/help and what goes wrong', () => {
  it('/help tells the lists and the verbs, and a number still means the last answer', async () => {
    const h = make();
    await h.s.send('/tasks');
    await h.s.send('/help');
    expect(h.last()).toMatchObject({ kind: 'help', text: 'What you can type' });
    expect(h.last().lines.join('\n')).toMatch(/\/payments[\s\S]*\/paid/);
    await h.s.send('/clear 1');
    expect(h.named('resolve')[0][0]).toMatchObject({ id: 't1' });
    const bare = make({ verbs: () => ({ ok: false, error: { kind: 'server', message: 'down' } }) });
    expect(await bare.s.send('/help')).toEqual({ ok: true }); // the lists are told without the verbs
  });
  it('a wrong word after a command says how to type it, and asks for nothing', async () => {
    const h = make();
    for (const text of ['/tasks 2', '/payments 1.2']) {
      await h.s.send(text);
      expect(h.last().text).toMatch(/^Type \/(tasks|payments), /);
    }
    await h.s.send('/help 2');
    expect(h.last().text).toBe('Type /help on its own.');
    expect(h.named('ofType')).toEqual([]);
  });
  it('a refusal is said, a list cut short is said, and without the service there are no lists', async () => {
    const refused = make({ lists: [{ ok: false, error: { kind: 'not-found', message: 'No such circle, or you are not in it.' } }] });
    expect(await refused.s.send('/tasks')).toMatchObject({ ok: false, kind: 'not-found' });
    expect(refused.last()).toMatchObject({ kind: 'error', text: 'No such circle, or you are not in it.' });
    const cut = make({ lists: [page([task(1)], { cut: true })] });
    await cut.s.send('/tasks');
    expect(cut.last().text).toBe('1 open task. There are too many to read at once, so some are missing.');
    const none = createChatSession({ notes: Object.fromEntries(['mode', 'propose', 'approve', 'reject', 'status'].map((m) => [m, async () => okv({})])), timeZone: () => 'UTC' });
    await none.send('/tasks');
    expect(none.getState().messages.at(-1).text).toBe('Lists are not available here.');
  });
});
