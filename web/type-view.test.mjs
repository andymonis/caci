import { describe, expect, it } from 'vitest';
import { FACT_TYPES } from '../src/llm/index.ts';
import { changedTypes, countedTypes, TYPES, typeValue, typeWords } from './type-view.js';

// R-031 D7, D11, D16: the words and the choices; the rows are tested through the pages that show them.
describe('the choice of type', () => {
  it('offers the service\'s own list', () => {
    expect(TYPES).toEqual(FACT_TYPES);
  });
  it('sends only what was changed, a payment still to be paid as open', () => {
    const types = [{ fact: 1, type: 'event' }, { fact: 2, type: 'note' }, { fact: 3, type: 'payment', open: true }, { fact: 4, type: 'payment' }];
    expect(types.map(typeValue)).toEqual(['event', 'note', 'payment-open', 'payment']);
    expect(changedTypes(types, new Map())).toEqual([]);
    expect(changedTypes(types, new Map([[1, 'event'], [3, 'payment-open']]))).toEqual([]);
    expect(changedTypes(types, new Map([[1, 'task'], [2, 'payment-open'], [3, 'payment'], [4, 'payment-open']]))).toEqual([{ fact: 1, type: 'task' }, { fact: 2, type: 'payment', open: true }, { fact: 3, type: 'payment' }, { fact: 4, type: 'payment', open: true }]);
  });
});

describe('the receipt', () => {
  it('counts what was filed, and says nothing of a plain note', () => {
    const of = (...types) => types.map((t) => (t === 'open' ? { type: 'payment', open: true } : t === 'note' ? {} : { type: t }));
    expect(countedTypes([])).toBe('');
    expect(countedTypes(of('note', 'note'))).toBe('');
    expect(countedTypes(Array.from({ length: 8 }, () => ({ type: 'task' })))).toBe('8 tasks');
    expect(countedTypes(of('note', 'event', 'note'))).toBe('1 event and 2 notes');
    expect(countedTypes(of('note', 'open', 'task', 'question', 'payment', 'open'))).toBe('1 task, 1 question, 2 payments to be paid, 1 payment and 1 note');
  });
  it('names each fact that is not a note', () => {
    expect([{ type: 'task' }, { type: 'payment', open: true }, { type: 'payment' }, {}, { type: 'note' }].map(typeWords)).toEqual(['task', 'to be paid', 'payment', '', '']);
  });
});
