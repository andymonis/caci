import { describe, expect, it } from 'vitest';
import { changedEditions, editionWords, latestKnown, levelOptions, levelValue, levelWhy } from './edition-view.js';

// Each fact's level in the previews (R-029 D5, D7, T-440): the words, the choices, and what is sent.

const E = (fact, level) => ({ fact, title: `t${fact}`, summary: `Fact ${fact}`, ...level });

describe('the words', () => {
  it('a year, a month and a class day', () => {
    expect(editionWords('2028')).toBe('The 2028 edition');
    expect(editionWords('2027-03')).toBe('March 2027');
    expect(editionWords('2027-01-28')).toBe('The one on Thursday 28 January 2027');
  });

  it('every time, with its from; the editions offered, the assumed one marked', () => {
    expect(levelOptions(E(1, { standing: true, from: '2027-03' }), ['2027'])).toEqual([{ value: 'standing', label: 'Every time, from March 2027' }, { value: 'edition:2027', label: 'The 2027 edition' }]);
    expect(levelOptions(E(1, { edition: '2028', assumed: true }), ['2027'])).toEqual([{ value: 'standing', label: 'Every time' }, { value: 'edition:2027', label: 'The 2027 edition' }, { value: 'edition:2028', label: "The 2028 edition (from the note's date)" }]);
    expect(levelWhy(E(1, { edition: '2028', assumed: true }))).toContain('worked out from when the note was made');
    expect(levelWhy(E(1, { edition: '2028' }))).toBe('');
    expect(levelValue(E(1, { standing: true }))).toBe('standing');
  });
});

describe('what is sent', () => {
  const editions = [E(1, { edition: '2028', assumed: true }), E(2, { standing: true, from: '2027-03' }), E(3, { edition: '2027' })];

  it('only the facts whose level changed', () => {
    expect(changedEditions(editions, new Map())).toEqual({ editions: [], newEditions: [] });
    expect(changedEditions(editions, new Map([[1, 'standing'], [2, 'standing'], [3, 'edition:2028']]))).toEqual({ editions: [{ fact: 1, standing: true }, { fact: 3, edition: '2028' }], newEditions: [] });
  });

  it('a new edition not started moves its facts to the latest the circle has; a date goes only with an edition still started', () => {
    const dates = new Map([['2028', '2028-06-04']]);
    expect(changedEditions(editions, new Map(), new Set(), dates, ['2028'], '2027')).toEqual({ editions: [], newEditions: [{ edition: '2028', date: '2028-06-04' }] });
    expect(changedEditions(editions, new Map(), new Set(['2028']), dates, ['2028'], '2027')).toEqual({ editions: [{ fact: 1, edition: '2027' }], newEditions: [] });
    expect(changedEditions(editions, new Map([[1, 'edition:2027']]), new Set(), dates, ['2028'], '2027')).toEqual({ editions: [{ fact: 1, edition: '2027' }], newEditions: [] }); // no fact needs it any more
    expect(changedEditions(editions, new Map(), new Set(), new Map([['2028', '']]), ['2028'], '2027').newEditions).toEqual([]);
  });

  it('the latest the circle has is the newest offered that is not new; none when it has none', () => {
    expect(latestKnown(['2026', '2027', '2028'], ['2028'])).toBe('2027');
    expect(latestKnown(['2028'], ['2028'])).toBeUndefined();
  });
});
