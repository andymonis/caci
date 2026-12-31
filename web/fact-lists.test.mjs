import { describe, expect, it } from 'vitest';
import { QUICK_COMMANDS } from '../src/caci/index.ts';
import { HELP, helpLines, listHeadline, listLine, listLines, LISTS } from './fact-lists.js';

// R-031 D18, D19, TY-12: the words of the quick commands.
const own = { kind: 'personal' };
const yoga = { kind: 'circle', circleId: 'c0123456789abcdef', circleName: 'Yoga' };
const fact = (summary, extra = {}) => ({ scope: yoga, id: 'x', title: 'T', summary, type: 'task', open: true, ...extra });

describe('the quick commands', () => {
  it('are the names the service keeps verbs from taking', () => {
    expect([...Object.keys(LISTS), HELP]).toEqual([...QUICK_COMMANDS]);
  });
  it('/help tells each of them and each verb', () => {
    const lines = helpLines([{ name: 'paid', help: 'Mark this as paid.' }]);
    for (const c of Object.keys(LISTS)) expect(lines.some((l) => l.startsWith(`/${c}:`)), c).toBe(true);
    expect(lines.at(-1)).toBe('/paid and the number of a line, such as /paid 2: Mark this as paid.');
  });
});

describe('the words of a list', () => {
  it('the headline counts them, and says which these are when they do not all fit', () => {
    const h = (command, over) => listHeadline(command, { all: false, total: 1, count: 1, from: 0, ...over });
    expect([h('tasks'), h('questions', { total: 3, count: 3 }), h('payments'), h('payments', { total: 2, count: 2 }), h('events', { total: 4, count: 4 })]).toEqual(['1 open task.', '3 open questions.', '1 payment to be paid.', '2 payments to be paid.', '4 events.']);
    expect(h('tasks', { total: 38, count: 20 })).toBe('38 open tasks: 1 to 20.');
    expect(h('tasks', { total: 38, count: 18, from: 20 })).toBe('38 open tasks: 21 to 38.');
    expect(h('payments', { all: true, total: 6, count: 6 })).toBe('6 payments in all, paid ones too.');
    expect(['tasks', 'questions', 'payments', 'events'].map((c) => h(c, { total: 0, count: 0 }))).toEqual(['No open tasks.', 'No open questions.', 'Nothing to be paid.', 'No events.']);
    expect(h('payments', { all: true, total: 0, count: 0 })).toBe('No payments.');
  });
  it('a line says the fact, an event\'s time and place, the date, and what is done with only when all are asked for', () => {
    expect(listLine(fact('The quiz is on 21 March', { type: 'event', open: undefined, date: '21 Mar 2027', details: [{ summary: 'It starts at 7pm.' }, { summary: 'It is in the hall' }] }), false)).toBe('The quiz is on 21 March. It starts at 7pm. It is in the hall. · 21 Mar 2027');
    expect(listLine(fact('Pay by Friday', { type: 'payment', date: '5 Jan 2027 (due)' }), false)).toBe('Pay by Friday · 5 Jan 2027 (due)');
    expect(listLine(fact('Omar has paid', { type: 'payment', open: undefined }), true)).toBe('Omar has paid · already paid');
    expect(listLine(fact('Pay £8', { type: 'payment', open: undefined, closed: true }), true)).toBe('Pay £8 · closed');
    expect(listLine(fact('Toilets', { open: undefined }), true)).toBe('Toilets · closed');
    expect(listLine(fact('', { title: 'Bins' }), false)).toBe('Bins');
  });
  it('where it is from is said once when it is all one place, else on each line', () => {
    expect(listLines([fact('A'), fact('B')], false)).toEqual({ origin: 'From: "Yoga"', lines: ['A', 'B'] });
    expect(listLines([fact('A'), fact('B', { scope: own })], false)).toEqual({ origin: '', lines: ['A (From: "Yoga")', 'B (From: your own notes)'] });
    expect(listLines([], false)).toEqual({ origin: '', lines: [] });
  });
});
