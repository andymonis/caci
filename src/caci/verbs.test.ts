import { describe, expect, it } from 'vitest';
import { defaultVerbs, parseVerbs, QUICK_COMMANDS } from './verbs.js';

const file = (verbs: unknown[], extra: Record<string, unknown> = {}): string => JSON.stringify({ verbs, ...extra });
const good = { name: 'paid', effect: 'clear', help: 'Mark this as paid.' };
const problems = (text: string): readonly string[] => {
  const r = parseVerbs(text);
  if (r.ok) throw new Error('expected problems');
  return r.error;
};

describe('parsing the verbs file (R-025 D9)', () => {
  it('reads a good file in order and looks verbs up by name', () => {
    const r = parseVerbs(file([good, { name: 'remove-all', effect: 'remove', help: ' Remove it. ' }]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.list.map((v) => v.name)).toEqual(['paid', 'remove-all']);
    expect(r.value.get('remove-all')).toEqual({ name: 'remove-all', effect: 'remove', help: 'Remove it.' });
    expect(r.value.get('nope')).toBeUndefined();
    expect(r.value.get('__proto__')).toBeUndefined();
    expect(r.value.get('constructor')).toBeUndefined();
  });

  it('the shipped four verbs match the default vocabulary', async () => {
    const { readFileSync } = await import('node:fs');
    const r = parseVerbs(readFileSync(new URL('../../controls/verbs.json', import.meta.url), 'utf8'));
    expect(r.ok && r.value.list).toEqual(defaultVerbs().list);
    expect(defaultVerbs().list.map((v) => [v.name, v.effect])).toEqual([['clear', 'clear'], ['paid', 'clear'], ['done', 'close'], ['remove', 'remove']]);
  });

  it('refuses text that is not JSON or not an object, naming the file', () => {
    expect(problems('{')).toEqual(['verbs.json: is not valid JSON']);
    expect(problems('[]')).toEqual(['verbs.json: must be an object with a "verbs" list']);
    expect(problems('null')).toEqual(['verbs.json: must be an object with a "verbs" list']);
    expect(problems('{}')).toEqual(['verbs.json: "verbs" must be a list']);
    expect(problems('{"verbs":"x"}')).toEqual(['verbs.json: "verbs" must be a list']);
  });

  it('refuses an empty list, too many verbs and unknown fields by name', () => {
    expect(problems(file([]))).toEqual(['verbs.json: "verbs" must not be empty']);
    const many = Array.from({ length: 21 }, (_, i) => ({ name: `v${i}`, effect: 'clear', help: 'x' }));
    expect(problems(file(many))).toEqual(['verbs.json: 21 verbs, over the limit of 20']);
    expect(problems(file([good], { extra: 1 }))).toEqual(['verbs.json: unknown field "extra"']);
    expect(problems(file([{ ...good, undo: true }]))).toEqual(['verbs.json: verb 1: unknown field "undo"']);
  });

  it('refuses a bad name, effect or help and reports every problem at once', () => {
    for (const name of ['', 'Pay', 'pay now', 'a'.repeat(21), '/paid', 'pay_', 7, null]) {
      expect(problems(file([{ ...good, name }]))[0]).toContain('"name" must be 1 to 20 characters');
    }
    for (const effect of ['delete', 'Clear', '', 1, undefined]) {
      expect(problems(file([{ ...good, effect }]))[0]).toContain('"effect" must be "clear", "close" or "remove"');
    }
    for (const help of ['', '   ', 'two\nlines', 'x'.repeat(81), 5, 'bell\u0007']) {
      expect(problems(file([{ ...good, help }]))[0]).toContain('"help" must be one line');
    }
    expect(problems(file([{ name: 'A', effect: 'x', help: '' }, 5])).length).toBe(4);
  });

  it('refuses the name of a quick command, so a verb and a list cannot be mistaken (R-031 D20)', () => {
    for (const name of QUICK_COMMANDS) expect(problems(file([good, { ...good, name }]))).toEqual([`verbs.json: verb 2: the name "${name}" is one of the quick commands (/tasks, /questions, /payments, /events, /help); choose another`]);
    expect(parseVerbs(file([{ ...good, name: 'pay' }])).ok).toBe(true); // an operator's own file with the old name still loads
  });

  it('refuses a name used twice and a verb that is not an object', () => {
    expect(problems(file([good, good]))).toEqual(['verbs.json: verb 2: the name "paid" is used twice']);
    expect(problems(file([good, 'paid']))).toEqual(['verbs.json: verb 2 must be an object']);
  });

  it('takes an optional button label of one line, 1 to 30 characters; without one there is none (R-025 A7)', () => {
    const r = parseVerbs(file([{ ...good, label: ' I paid ' }, { ...good, name: 'plain' }]));
    expect(r.ok && r.value.list.map((v) => v.label)).toEqual(['I paid', undefined]);
    expect(r.ok && Object.hasOwn(r.value.get('plain') ?? {}, 'label')).toBe(false);
    expect(parseVerbs(file([{ ...good, label: 'x'.repeat(30) }])).ok).toBe(true);
    for (const label of ['', '  ', 'x'.repeat(31), 'two\nlines', 5, null]) expect(problems(file([{ ...good, label }]))[0]).toContain('verbs.json: verb 1: "label" must be one line');
  });

  it('the shipped labels: a paid button for payments only (R-031 D17)', () => {
    expect(defaultVerbs().list.map((v) => [v.name, v.label, v.for])).toEqual([['clear', 'Not for me', undefined], ['paid', "I've paid", 'payment'], ['done', 'Done', undefined], ['remove', 'Remove for everyone', undefined]]);
  });

  it('takes "for" only as payment, and only on a verb that clears', () => {
    const r = parseVerbs(file([{ ...good, for: 'payment' }, { ...good, name: 'plain' }]));
    expect(r.ok && r.value.list.map((v) => v.for)).toEqual(['payment', undefined]);
    for (const entry of [{ ...good, for: 'task' }, { ...good, for: '' }, { ...good, for: null }, { ...good, effect: 'remove', for: 'payment' }]) expect(problems(file([entry]))).toEqual(['verbs.json: verb 1: "for" may only be "payment", on a verb whose effect is "clear", or left out']);
  });

  it('accepts exactly 20 characters in a name and 80 in a help line', () => {
    expect(parseVerbs(file([{ name: 'a'.repeat(20), effect: 'clear', help: 'x'.repeat(80) }])).ok).toBe(true);
  });
});
