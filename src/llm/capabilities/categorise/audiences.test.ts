import { describe, expect, it } from 'vitest';
import { createLlm } from '../../create-llm.js';
import { parseCategoriseSettings } from '../../controls/settings.js';
import { validFiles } from '../../controls/fixtures.test-util.js';
import { createDemoModelClient } from '../../demo-client.js';
import type { ModelClient, ModelRequest } from '../../model-client.js';
import { createScriptedModelClient } from '../../testing/index.js';
import { SHIPPED_CONTROLS } from '../../testing/shipped-controls.test-util.js';
import type { CategoriseInput } from './categorise.js';
import { guardSettingsOf, inspectReply } from './guard.js';

// Who each fact is for (R-030 D11): asked of the model only for a brain whose members see only their own entries, as plain words that
// trusted code turns into an audience. Every other brain's request and reply are as they were.

const INPUT: CategoriseInput = { text: 'Rider1 and Rider2 have paid. The ride starts at 9am.', graphId: 'g', itemId: 'note-1', categories: [], today: '2028-03-20' };
const fact = (data: object, id = 'note-1') => ({ op: 'upsertNode', partition: 'item', id, data: { title: 't', summary: 's', ...data } });
const reply = (data: object, category: object = { name: 'Payments' }) => ({ ops: [fact(data), { op: 'upsertNode', partition: 'category', id: 'payments', data: category }, { op: 'link', item: 'note-1', category: 'payments' }] });
const inspect = (value: unknown, audiences?: boolean) => inspectReply({ kind: 'json', value: value as never }, { graphId: 'g', itemId: 'note-1', ...(audiences === undefined ? {} : { audiences }) }, guardSettingsOf(SHIPPED_CONTROLS.categorise.settings));
const problems = (value: unknown, audiences?: boolean): string => {
  const r = inspect(value, audiences);
  return r.ok ? '' : r.error.join('\n');
};

async function asked(input: CategoriseInput): Promise<ModelRequest> {
  const requests: ModelRequest[] = [];
  const demo = createDemoModelClient();
  const client: ModelClient = { complete: (r) => (requests.push(r), demo.complete(r)) };
  const r = await createLlm({ controls: SHIPPED_CONTROLS, client, now: () => 0 }).categorise(input);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return requests[0] as ModelRequest;
}
const RULES = SHIPPED_CONTROLS.categorise.settings.audienceRules;

describe('what the model is asked', () => {
  it('with audiences, the rules follow the instructions and every fact must say who it is for', async () => {
    const plain = await asked(INPUT);
    const with_ = await asked({ ...INPUT, audiences: true });
    expect(with_.system).toBe(`${(plain.system as string).trimEnd()}\n\nWho each fact is for\n${RULES}`);
    expect(with_.messages).toEqual(plain.messages); // nothing about who is in the circle
    const items = (schema: unknown) => (schema as { properties: { ops: { items: { oneOf: Array<{ properties: { partition?: { const: string }; data?: { properties: object; required: string[] } } }> } } } }).properties.ops.items.oneOf;
    const data = (r: ModelRequest, partition: string) => items(r.outputSchema).find((v) => v.properties.partition?.const === partition)?.properties.data;
    expect(data(with_, 'item')?.required).toEqual(['title', 'summary', 'key', 'for', 'type', 'when']);
    expect(data(with_, 'item')?.properties).toMatchObject({ for: { type: 'string', maxLength: 80 } });
    expect(data(with_, 'category')?.properties).not.toHaveProperty('for');
  });

  it('without them, and with `false`, nothing of it is there', async () => {
    const plain = await asked(INPUT);
    expect(await asked({ ...INPUT, audiences: false })).toEqual(plain);
    const all = JSON.stringify(plain);
    for (const word of ['Who each fact is for', '"for"', 'organisers', 'audience']) expect(all, word).not.toContain(word);
  });

  it('a value that is not true or false is refused before the model is asked', async () => {
    const client = createScriptedModelClient([]);
    const r = await createLlm({ controls: SHIPPED_CONTROLS, client }).categorise({ ...INPUT, audiences: 'yes' as never });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONFIG' } });
  });
});

describe('what the guard lets through', () => {
  it('a word or a name, as written, and a fact that does not say (the controller then keeps it to organisers)', () => {
    for (const who of ['everyone', 'organisers', 'Rider1', 'Anna O\'Brien', 'x'.repeat(80)]) {
      const r = inspect(reply({ for: who }), true);
      expect(r.ok && r.value.mutation.ops[0], who).toMatchObject({ data: { for: who } });
    }
    expect(problems(reply({}), true)).toBe('');
  });

  it('not an empty, long, many-line or non-text one, nor one on a category', () => {
    for (const bad of ['', '  ', 'x'.repeat(81), 'a\nb', true, null, ['Rider1', 'Rider2'], 5]) expect(problems(reply({ for: bad }), true), JSON.stringify(bad)).toContain('data.for must be');
    expect(problems(reply({ for: 'everyone' }, { name: 'Payments', for: 'everyone' }), true)).toContain('data.for is only for facts');
  });

  it('not `for` in any other brain', () => {
    for (const audiences of [undefined, false]) expect(problems(reply({ for: 'everyone' }), audiences)).toContain('data.for is not used in this brain');
  });

  it('never an audience or an entry from the model, in any brain, on a fact or a category', () => {
    for (const audiences of [undefined, true]) {
      for (const [field, value] of [['audience', 'everyone'], ['entry', 'entry_aaaaaa'], ['audience', null]] as const) {
        expect(problems(reply({ for: 'everyone', [field]: value }), audiences), field).toContain(`data.${field} is set by the system, not by you`);
        expect(problems(reply({}, { name: 'Payments', [field]: value }), audiences), field).toContain(`data.${field} is set by the system`);
      }
    }
  });
});

describe('the demo model', () => {
  const demo = async (text: string) => {
    const r = await createLlm({ controls: SHIPPED_CONTROLS, client: createDemoModelClient() }).categorise({ ...INPUT, text, audiences: true });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.value.mutation.ops.filter((o) => o.op === 'upsertNode' && o.partition === 'item').map((o) => { const d = (o as unknown as { data: { for?: string; summary: string } }).data; return [d.for, d.summary]; });
  };
  it('gives each person a fact of their own, details to everyone and money to organisers', async () => {
    expect(await demo('Rider1 and Rider6 have entered and paid for 2028. Rider2 has entered but not paid yet.')).toEqual([['Rider1', 'Rider1 has entered and paid for 2028.'], ['Rider6', 'Rider6 has entered and paid for 2028.'], ['Rider2', 'Rider2 has entered but not paid yet.']]);
    expect(await demo('The ride starts at 9am from Riverside Park.')).toEqual([['everyone', 'The ride starts at 9am from Riverside Park.']]);
    expect(await demo('£175 taken so far.')).toEqual([['organisers', '£175 taken so far.']]);
    expect(await demo('Rider2 has still not paid.')).toEqual([['Rider2', 'Rider2 has still not paid.']]);
  });
});

describe('the rules in the controls', () => {
  const FILE = 'categorise/settings.json';
  const base = JSON.parse(validFiles()[FILE] as string) as Record<string, unknown>;
  const parse = (extra: object) => parseCategoriseSettings(FILE, JSON.stringify({ ...base, ...extra }));
  it('may be left out of an older folder, which then uses the same words as the shipped one', () => {
    const r = parse({});
    expect(r.ok && r.value.audienceRules).toBe(RULES);
    expect(r.ok && r.value.descriptions.for).toBe(SHIPPED_CONTROLS.categorise.settings.descriptions.for);
  });
  it('are one line of 1 to 2,000 characters', () => {
    expect(parse({ audienceRules: 'Say who.' })).toMatchObject({ ok: true, value: { audienceRules: 'Say who.' } });
    for (const bad of ['', ' ', 'x'.repeat(2001), 'a\nb', 5, null]) expect(parse({ audienceRules: bad }), JSON.stringify(bad)).toMatchObject({ ok: false, problems: [expect.stringContaining('"audienceRules"')] });
  });
});
