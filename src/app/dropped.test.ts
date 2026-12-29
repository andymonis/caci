import { describe, expect, it } from 'vitest';
import type { Mutation } from '../graph_store/index.js';
import { droppedValues } from './dropped.js';
import { describeSummary, summarise } from './summary.js';

// T-453 (R-015): what a replacement would drop is found in code, before anything is approved.

describe('droppedValues', () => {
  it('finds the time a correction of the day leaves out', () => {
    expect(droppedValues('Yoga is every Thursday at 7pm.', ['Yoga is every Friday.'])).toEqual(['7pm']);
  });

  it('says nothing when the value changed, was carried over, or was never there', () => {
    expect(droppedValues('Yoga starts at 7pm.', ['Yoga starts at 6pm.'])).toEqual([]);
    expect(droppedValues('Yoga is every Thursday at 7pm.', ['Yoga is every Friday.', 'Yoga starts at 7pm.'])).toEqual([]);
    expect(droppedValues('Yoga is every Thursday.', ['Yoga is every Friday.'])).toEqual([]);
  });

  it('looks at each kind by itself, and lists every value of a kind that went, once', () => {
    expect(droppedValues('Choir is at 7pm, £8 a time, call Jo on 07700 900123. £8!', ['Choir is at 6pm.'])).toEqual(['£8', '07700 900123']);
    expect(droppedValues('Doors 6:30pm, start 7pm.', ['It is on Friday.'])).toEqual(['6:30pm', '7pm']);
  });

  it.each([
    ['7pm', '7pm'], ['7 pm', '7 pm'], ['7:30pm', '7:30pm'], ['7.30 pm', '7.30 pm'], ['7 a.m.', '7 a.m.'], ['19:00', '19:00'], ['7-8pm', '7-8pm'], ["7 o'clock", "7 o'clock"], ['noon', 'noon'],
    ['£8', '£8'], ['£8.50', '£8.50'], ['£1,200', '£1,200'], ['€5', '€5'], ['8 pounds', '8 pounds'], ['50p', '50p'],
    ['07700 900123', '07700 900123'], ['+44 7700 900123', '+44 7700 900123'], ['(01632) 960123', '(01632) 960123'],
  ])('reads %s', (text, value) => {
    expect(droppedValues(`It says ${text} here`, ['It is on Friday.'])).toEqual([value]);
  });

  it.each(['45 minutes', '20 March 2027', '2027-03-20', '05-10-2027', '2.5 ml', '1 x Tablet A', '3 Park Close', 'edition 12', 'on the 7th', '1080p'])('leaves %s alone: it is none of the three kinds', (text) => {
    expect(droppedValues(`It says ${text} here`, ['Something else.'])).toEqual([]);
  });

  it('takes a time or a price said in words as one of its kind', () => {
    expect(droppedValues('Yoga is at 7pm.', ["Yoga is at six o'clock."])).toEqual([]);
    expect(droppedValues('Yoga is at 7pm.', ['Yoga is at half past six.'])).toEqual([]);
    expect(droppedValues('Yoga is £8.', ['Yoga is free now.'])).toEqual([]);
  });

  it('is quick on long odd text', () => {
    const started = Date.now();
    droppedValues('0 '.repeat(4000) + '1,'.repeat(4000) + '7 '.repeat(4000), ['x']);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('the preview', () => {
  const OLD = { id: 'old', title: 'Yoga: when', summary: 'Yoga is every Thursday at 7pm.' };
  const mutation = (...facts: Array<readonly [string, string]>): Mutation => ({
    version: 1, graphId: 'g',
    ops: [
      ...facts.map(([title, summary], i) => ({ op: 'upsertNode', partition: 'item', id: `n${i}`, mode: 'merge', data: { title, summary } })),
      { op: 'upsertNode', partition: 'item', id: 'old', mode: 'merge', data: { state: 'superseded', supersededBy: 'n0', supersededAt: 1 } },
    ],
  }) as unknown as Mutation;
  const read = (m: Mutation) => {
    const r = summarise(m, { items: ['old'], categories: [] }, [OLD]);
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  };

  it('says "This drops: 7pm" under the fact it replaces', () => {
    const s = read(mutation(['Yoga: day', 'Yoga is every Friday.']));
    expect(s.removed).toEqual([{ ...OLD, drops: ['7pm'] }]);
    expect(describeSummary(s)).toContain('  - Yoga: when: Yoga is every Thursday at 7pm.\n    This drops: 7pm');
  });

  it('says nothing when a fact of the note holds the time, in its title or its summary', () => {
    for (const time of [['Yoga: time', 'Yoga starts at 7pm.'], ['Yoga at 6pm', '']] as const) {
      const s = read(mutation(['Yoga: day', 'Yoga is every Friday.'], time));
      expect(s.removed).toEqual([OLD]);
      expect(describeSummary(s)).not.toContain('This drops');
    }
  });
});
