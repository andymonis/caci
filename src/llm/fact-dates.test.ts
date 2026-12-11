import { describe, expect, it } from 'vitest';
import { factDateProblems, factDateText, factRange, isDue, isMonthCategoryId, monthCategoryId, monthName, monthsOf, overlaps, parseFactDate } from './fact-dates.js';

describe('parseFactDate (R-028 D2)', () => {
  it('reads a day and a month as the days they cover', () => {
    expect(parseFactDate('2027-06-06')).toEqual({ start: '2027-06-06', end: '2027-06-06' });
    expect(parseFactDate('2027-06')).toEqual({ start: '2027-06-01', end: '2027-06-30' });
    expect(parseFactDate('2027-12')).toEqual({ start: '2027-12-01', end: '2027-12-31' });
  });
  it('knows month ends and leap years', () => {
    expect(parseFactDate('2028-02')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(parseFactDate('2027-02')).toEqual({ start: '2027-02-01', end: '2027-02-28' });
    expect(parseFactDate('2028-02-29')).toBeDefined();
    expect(parseFactDate('2027-02-29')).toBeUndefined();
    expect(parseFactDate('2027-04-31')).toBeUndefined();
  });
  it.each(['2027-13', '2027-00', '2027-06-00', '2027-06-32', '1899-12', '2200-01', '27-06-06', '2027-6-6', '2027/06/06', 'June 2027', '2027-06-06T10:00', '', ' 2027-06'])('refuses %j', (text) => {
    expect(parseFactDate(text)).toBeUndefined();
  });
  it('refuses what is not text', () => {
    for (const v of [undefined, null, 20270606, true, {}, ['2027-06']]) expect(parseFactDate(v)).toBeUndefined();
  });
});

describe('factDateProblems (R-028 D6)', () => {
  const problems = (data: Record<string, unknown>): string => factDateProblems('ops[0]', data).join('\n');
  it('accepts no date, a day, a month, a range and a due date', () => {
    for (const data of [{}, { when: '2027-06-06' }, { when: '2027-06' }, { when: '2027-06-06', until: '2027-06-08' }, { when: '2027-06', until: '2027-08' }, { when: '2027-02-01', due: true }, { when: '2027-01-01', until: '2028-01-01' }, { when: '2027-06', until: '2028-05' }]) {
      expect(factDateProblems('x', data), JSON.stringify(data)).toEqual([]);
    }
  });
  it('names each problem with where it is', () => {
    expect(problems({ when: '2027-02-30' })).toContain('ops[0]: data.when must be a real day');
    expect(problems({ until: '2027-06-08' })).toContain('data.until needs data.when');
    expect(problems({ when: '2027-06-06', until: 'soon' })).toContain('data.until must be a real day');
    expect(problems({ when: '2027-06-06', until: '2027-06-05' })).toContain('must not be before data.when');
    expect(problems({ when: '2027-06', until: '2027-05-31' })).toContain('must not be before data.when');
    expect(problems({ when: '2027-01-01', until: '2028-01-02' })).toContain('nor more than 365 days');
    expect(problems({ when: '2027-06', until: '2028-06' })).toContain('nor more than 365 days');
    expect(problems({ when: '2027-06-06', due: false })).toContain('data.due may only be true');
    expect(problems({ due: true })).toContain('data.due needs data.when');
  });
  it('lists every problem at once', () => {
    expect(factDateProblems('w', { when: 'x', until: 'y', due: 'yes' })).toHaveLength(3);
  });
});

describe('factRange and isDue', () => {
  it('give the days a fact covers, or undefined when its date is missing or bad (undated, D4)', () => {
    expect(factRange({ when: '2027-06-06' })).toEqual({ start: '2027-06-06', end: '2027-06-06' });
    expect(factRange({ when: '2027-06', until: '2027-08' })).toEqual({ start: '2027-06-01', end: '2027-08-31' });
    expect(factRange({ when: '2027-06-06', until: '2027-06-08' })).toEqual({ start: '2027-06-06', end: '2027-06-08' });
    expect(factRange({ when: 'June' })).toBeUndefined();
    expect(factRange({ when: '2027-06-06', until: '2027-06-01' })).toBeUndefined();
    expect(factRange({})).toBeUndefined();
    expect(factRange(undefined)).toBeUndefined();
  });
  it('a fact is due only with true and a good date', () => {
    expect(isDue({ when: '2027-02-01', due: true })).toBe(true);
    expect(isDue({ when: '2027-02-01' })).toBe(false);
    expect(isDue({ when: 'bad', due: true })).toBe(false);
    expect(isDue(undefined)).toBe(false);
  });
});

describe('months and windows', () => {
  it('lists the months a range touches, across a year end, at most 13 for the longest range', () => {
    expect(monthsOf(factRange({ when: '2027-01-31', until: '2028-01-31' }) as never)).toHaveLength(13);
    expect(monthsOf(factRange({ when: '2028-01-31', until: '2029-01-30' }) as never)).toHaveLength(13);
    expect(monthsOf({ start: '2027-06-06', end: '2027-06-06' })).toEqual(['2027-06']);
    expect(monthsOf({ start: '2027-11-20', end: '2028-02-03' })).toEqual(['2027-11', '2027-12', '2028-01', '2028-02']);
    expect(monthsOf(factRange({ when: '2027-01-01', until: '2028-01-01' }) as never)).toHaveLength(13);
  });
  it('overlap counts a shared first or last day, and a month as all of its days', () => {
    const week = { start: '2027-06-08', end: '2027-06-14' };
    expect(overlaps({ start: '2027-06-14', end: '2027-06-14' }, week)).toBe(true);
    expect(overlaps({ start: '2027-06-08', end: '2027-06-08' }, week)).toBe(true);
    expect(overlaps({ start: '2027-06-15', end: '2027-06-15' }, week)).toBe(false);
    expect(overlaps({ start: '2027-06-07', end: '2027-06-07' }, week)).toBe(false);
    expect(overlaps(parseFactDate('2027-06') as never, week)).toBe(true);
    expect(overlaps({ start: '2027-06-01', end: '2027-06-20' }, week)).toBe(true);
  });
  it('month categories have a fixed id and a readable name', () => {
    expect(monthCategoryId('2027-06')).toBe('when-2027-06');
    expect(isMonthCategoryId('when-2027-06')).toBe(true);
    for (const id of ['when-2027-13', 'when-2027-6', 'when-2027-06-01', 'whenever', 'x-when-2027-06']) expect(isMonthCategoryId(id), id).toBe(false);
    expect(monthName('2027-06')).toBe('June 2027');
    expect(monthName('2028-01')).toBe('January 2028');
  });
});

describe('factDateText (R-028 D10)', () => {
  it.each([
    [{ when: '2027-06-06' }, '6 Jun 2027'],
    [{ when: '2027-06' }, 'June 2027'],
    [{ when: '2027-06-06', until: '2027-06-08' }, '6 to 8 Jun 2027'],
    [{ when: '2027-06-28', until: '2027-07-02' }, '28 Jun 2027 to 2 Jul 2027'],
    [{ when: '2027-06', until: '2027-08' }, 'June to August 2027'],
    [{ when: '2027-12', until: '2028-01' }, 'December 2027 to January 2028'],
    [{ when: '2027-02-01', due: true }, '1 Feb 2027 (due)'],
  ])('%j is %j', (data, text) => {
    expect(factDateText(data)).toBe(text);
  });
  it('is undefined for a fact with no valid date', () => {
    expect(factDateText({ title: 'x' })).toBeUndefined();
    expect(factDateText({ when: '2027-02-30' })).toBeUndefined();
  });
});
