import { describe, expect, it } from 'vitest';
import { notesHashOf } from './cli.mjs';
import { controls, demoClient, lib } from './lib.test-util.mjs';
import { formatReport } from './report.mjs';
import { validateScenario } from './scenario.mjs';
import { runSharedArm } from './shared-arm.mjs';
import { isOpen, judgeFiling, judgeTypes, namesAKind, typeCounts, typeOf } from './types.mjs';

const FAST = { label: 'fast', choice: { tier: 'fast' } };
const fact = (summary, extra = {}) => ({ title: 'T', summary, ...extra });

describe('the type of a fact', () => {
  it('is a note when it has none, or one that is not on the list', () => {
    expect([undefined, {}, { type: 'reminder' }, { type: 'task' }].map(typeOf)).toEqual(['note', 'note', 'note', 'task']);
  });
  it('is open for a task or a question until closed, and for a payment only when it asks for money', () => {
    expect([{ type: 'task' }, { type: 'question' }, { type: 'payment', open: true }].map(isOpen)).toEqual([true, true, true]);
    expect([{}, { type: 'event' }, { type: 'payment' }, { type: 'note', open: true }, { type: 'task', state: 'closed' }].map(isOpen)).toEqual([false, false, false, false, false]);
  });
});

describe('judging a filing', () => {
  const judge = (expected, ...facts) => judgeTypes([expected], facts)[0];
  it('finds the fact by its words, whole ones only, and compares its type', () => {
    expect(judge({ says: '£4', type: 'payment' }, fact('The match fee is £4', { type: 'payment' }), fact('Subs are £45'))).toMatchObject({ ok: true, got: [{ type: 'payment', open: false }] });
    expect(judge({ says: 'toilets', type: ['task', 'question'] }, fact('Toilets need sorting', { type: 'question' })).ok).toBe(true);
    expect(judge({ says: 'toilets', type: 'task' }, fact('Toilets need sorting')).ok).toBe(false);
  });
  it('is wrong when no fact says it: the filing lost it', () => {
    expect(judge({ says: 'toilets', type: 'note' }, fact('Insurance'))).toMatchObject({ ok: false, got: [] });
  });
  it('one fact of the type is enough, but a note is expected of every fact that says it', () => {
    const [day, time] = [fact('The quiz is on 12 March', { type: 'event' }), fact('The quiz on 12 March starts at 7pm')];
    expect(judge({ says: '12 March', type: 'event' }, day, time).ok).toBe(true);
    expect(judge({ says: '12 March', type: 'note' }, day, time).ok).toBe(false);
  });
  it('checks open when it is stated, and not otherwise', () => {
    const paid = fact('Omar has paid', { type: 'payment' });
    expect(judge({ says: 'paid', type: 'payment', open: false }, paid).ok).toBe(true);
    expect(judge({ says: 'paid', type: 'payment', open: true }, paid).ok).toBe(false);
    expect(judge({ says: 'paid', type: 'payment' }, paid).ok).toBe(true);
  });
  it('checks the date when it is stated, on the same fact as the type: a deadline filed apart from its amount does not count', () => {
    const wanted = { says: '£45', type: 'payment', open: true, when: '2027-01-31', due: true };
    const pay = (summary, extra = {}) => fact(summary, { type: 'payment', open: true, ...extra });
    expect(judge(wanted, pay('Subs are £45 by 31 January', { when: '2027-01-31', due: true })).ok).toBe(true);
    expect(judge(wanted, pay('Subs are £45'), pay('Subs are due by 31 January', { when: '2027-01-31', due: true }))).toMatchObject({ ok: false, got: [{ type: 'payment', open: true }] });
    expect(judge(wanted, pay('Subs are £45', { when: '2027-01-31' }))).toMatchObject({ ok: false, got: [{ when: '2027-01-31' }] });
    expect(judge(wanted, pay('Subs are £45', { when: '2028-01-31', due: true })).ok).toBe(false);
    expect(judge({ says: 'ride', type: 'event', when: ['2027-06', '2027-06-06'], due: false }, fact('The ride', { type: 'event', when: '2027-06' })).ok).toBe(true);
  });
  it('names the open facts no expectation is about', () => {
    const upsert = [fact('Subs are £45', { type: 'payment', open: true }), fact('Subs are due soon', { type: 'task' }), fact('Subs are for the year')].map((data, i) => ({ partition: 'item', id: `f${i}`, data }));
    expect(judgeFiling({ expect: [{ says: '£45', type: 'payment' }] }, { upsert }, new Set()).extraOpen).toEqual(['Subs are due soon']);
  });
  it('looks at new facts and new categories only', () => {
    const delta = { upsert: [
      { partition: 'item', id: 'a', data: fact('Toilets are sorted', { type: 'task', state: 'superseded' }) },
      { partition: 'item', id: 'b', data: fact('Toilets need sorting') },
      { partition: 'category', id: 'payments', data: { name: 'Payments' } }, { partition: 'category', id: 'to-do' }, { partition: 'category', id: 'fact-type-task', data: { name: 'Tasks' } }, { partition: 'category', id: 'tennis', data: { name: 'Tennis payments' } },
    ] };
    const r = judgeFiling({ expect: [{ says: 'toilets', type: 'task' }] }, delta, new Set(['payments']));
    expect(r).toEqual({ types: [{ says: 'toilets', type: ['task'], got: [{ type: 'note', open: false }], ok: false }], kindCategories: ['to-do'], extraOpen: [] });
  });
  it('a category names a kind only when nothing else is in its name', () => {
    expect(['Payments', 'to-do', 'Open questions', 'financial'].map(namesAKind)).toEqual([true, true, true, true]);
    expect(['Toilets', 'Charity event', 'Coach trip', ''].map(namesAKind)).toEqual([false, false, false, false]);
  });
});

const scenario = (expect_) => ({
  id: 'kinds', title: 'Kinds', brains: [{ id: 'b', name: 'B', visibility: 'shared', members: ['ann'], organisers: ['ann'] }],
  notes: [{ id: 'n1', at: '2027-01-04', brain: 'b', by: 'ann', text: 'Toilets need sorting.', expect: expect_ }],
  questions: [{ id: 'q', kind: 'recall', after: 'n1', as: 'ann', ask: 'What needs sorting?', must: [['toilets']] }],
});

describe('in a scenario', () => {
  it('each thing wrong with an expectation is named', () => {
    expect(validateScenario(scenario([{ says: 'toilets', type: ['task', 'question'], open: true }]))).toEqual([]);
    for (const [bad, message] of [
      ['task', 'expect must be a list'], [['task'], 'expect 1 must be an object'], [[{ says: 'toilets', type: 'todo' }], 'type must be one of note, task'], [[{ says: 'toilets', type: [] }], 'type must be one of'],
      [[{ says: ' ', type: 'task' }], 'says must be a non-empty phrase'], [[{ says: 'licence', type: 'task' }], 'the note does not say "licence"'],
      [[{ says: 'toilets', type: 'task', open: 'yes' }], 'open must be true or false'], [[{ says: 'toilets', type: 'task', due: 1 }], 'due must be true or false'], [[{ says: 'toilets', type: 'task', when: '31 January' }], 'when must be a day like'], [[{ says: 'toilets', type: 'task', when: [] }], 'when must be a day like'], [[{ says: 'toilets', type: 'task', until: '2027' }], 'unknown field "until"'],
    ]) expect(validateScenario(scenario(bad)).join('\n'), message).toContain(message);
    const alone = { ...scenario([]), brains: undefined };
    expect(validateScenario(alone).join('\n')).toContain('expect is for scenarios with brains only');
  });

  it('is judged as filed, reported, and judged again from a saved brain with no filing model', async () => {
    const run = (s, extra = {}) => runSharedArm({ lib, controls, scenario: s, fileWith: FAST, answerWith: [FAST], makeClient: demoClient, ...extra });
    const first = await run(scenario([{ says: 'toilets', type: 'payment', open: true }]), { record: true });
    expect(first.filing[0].types).toMatchObject([{ says: 'toilets', type: ['payment'], open: true, ok: false }]);
    const text = formatReport({ results: first.answers, filing: first.filing, meta: { mode: 'demo', repeat: 1, controls: 'x' } });
    expect(text).toContain('Types: 0 of 1 facts filed with the type and date their note states.');
    expect(text).toMatch(/n1 {2}"toilets": expected payment \(open\), got \w+/);

    const got = first.filing[0].types[0].got[0].type;
    const changed = scenario([{ says: 'toilets', type: got }]);
    expect(notesHashOf(changed)).toBe(notesHashOf(scenario(undefined)));
    const again = await run(changed, { saved: JSON.parse(JSON.stringify({ steps: first.steps, filing: first.filing })) });
    expect(typeCounts(again.filing)).toMatchObject({ expected: 1, right: 1, wrong: [] });
  });

  it('a run whose notes state no type says nothing about types', async () => {
    expect(typeCounts([{ note: 'n1', ok: true }])).toBeNull();
    expect(formatReport({ results: [], filing: [{ note: 'n1', ok: true }], meta: { mode: 'demo', repeat: 1, controls: 'x' } })).not.toContain('Types:');
  });
});
