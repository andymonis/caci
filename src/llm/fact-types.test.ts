import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACT_TYPES, factTypeOf, isFactType, withTidyType } from './fact-types.js';

// R-031 D7 to D11: one type a fact, from a fixed list, and never a reason to refuse a note.
describe('the types of facts', () => {
  it('are the five of the spec, and anything else is a note', () => {
    expect(FACT_TYPES).toEqual(['note', 'task', 'question', 'event', 'payment']);
    for (const type of FACT_TYPES) expect(factTypeOf({ type })).toBe(type);
    for (const data of [undefined, null, 'task', {}, { type: 'reminder' }, { type: 3 }, { type: 'Task' }, { type: 'toString' }]) expect(factTypeOf(data)).toBe('note');
    expect([isFactType('event'), isFactType('to-do')]).toEqual([true, false]);
  });

  it('are stored tidily: a note has no type, and only a payment is open', () => {
    expect(withTidyType({ title: 'T', type: 'task' })).toEqual({ title: 'T', type: 'task' });
    expect(withTidyType({ title: 'T', type: 'payment', open: true })).toEqual({ title: 'T', type: 'payment', open: true });
    for (const odd of [{ type: 'note' }, { type: 'todo' }, { type: null }, { type: ['task'] }, { open: true }, { type: 'note', open: true }]) expect(withTidyType({ title: 'T', ...odd }), JSON.stringify(odd)).toEqual({ title: 'T' });
    expect(withTidyType({ type: 'task', open: true })).toEqual({ type: 'task' });
    for (const open of [false, 'true', 1]) expect(withTidyType({ type: 'payment', open })).toEqual({ type: 'payment' });
  });

  it('changes nothing it is given, and returns a fact with neither field as it is', () => {
    const plain = { title: 'T' };
    expect(withTidyType(plain)).toBe(plain);
    const given = Object.freeze({ type: 'note', open: true });
    withTidyType(given);
    expect(given).toEqual({ type: 'note', open: true });
  });

  it('are each explained to the model in the shipped controls, which name no other', () => {
    const rules = readFileSync(new URL('../../controls/categorise/system.txt', import.meta.url), 'utf8');
    const rule = rules.slice(rules.indexOf('12. Give every fact a "type"'), rules.indexOf('What to return'));
    expect([...rule.matchAll(/^ {2}- "([a-z]+)":/gm)].map((m) => m[1]).sort()).toEqual([...FACT_TYPES].sort());
  });
});
