import { describe, expect, it } from 'vitest';
import { createLlm } from '../../create-llm.js';
import { parseCategoriseSettings } from '../../controls/settings.js';
import { validFiles } from '../../controls/fixtures.test-util.js';
import { createDemoModelClient } from '../../demo-client.js';
import type { EditionContext } from '../../fact-editions.js';
import { editionCategoryId, editionContextProblem, editionLine, isIndexCategoryId, occurrenceProblem } from '../../fact-editions.js';
import type { ModelClient, ModelRequest } from '../../model-client.js';
import { checkRequest } from '../../request-check.js';
import { createScriptedModelClient } from '../../testing/index.js';
import { SHIPPED_CONTROLS } from '../../testing/shipped-controls.test-util.js';
import type { CategoriseInput } from './categorise.js';
import { guardSettingsOf, inspectReply } from './guard.js';

// Standing or which edition (R-029 D5, D6, D10, D12, ED-02, T-433): asked of the model only for a brain that repeats, told the note's
// edition in an <edition> block. Every other brain's request is as it was (ED-AC-06), and its guard refuses the fields.

const YEARLY: EditionContext = { repeats: 'yearly', current: '2028' };
const WEEKLY: EditionContext = { repeats: 'weekly', current: '2027-01-07', weekday: 'thursday' };
const MONTHLY: EditionContext = { repeats: 'monthly', current: '2027-01' };
const INPUT: CategoriseInput = { text: 'Rider1 has entered and paid for 2028. The start is at 8:30.', graphId: 'g', itemId: 'note-1', categories: [], today: '2028-03-20' };
const fact = (data: object, id = 'note-1') => ({ op: 'upsertNode', partition: 'item', id, data: { title: 't', summary: 's', ...data } });
const reply = (data: object, category: object = { name: 'Payments' }, categoryId = 'payments') => ({ ops: [fact(data), { op: 'upsertNode', partition: 'category', id: categoryId, data: category }, { op: 'link', item: 'note-1', category: categoryId }] });
const problems = (value: unknown, edition?: EditionContext): string => {
  const r = inspectReply({ kind: 'json', value: value as never }, { graphId: 'g', itemId: 'note-1', ...(edition === undefined ? {} : { edition }) }, guardSettingsOf(SHIPPED_CONTROLS.categorise.settings));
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
const RULES = SHIPPED_CONTROLS.categorise.settings.editionRules;
type Variant = { properties: { partition?: { const: string }; data?: { properties: Record<string, { pattern?: string }>; required: string[] } } };
const dataOf = (r: ModelRequest, partition: string) => (r.outputSchema as { properties: { ops: { items: { oneOf: Variant[] } } } }).properties.ops.items.oneOf.find((v) => v.properties.partition?.const === partition)?.properties.data;

describe('what the model is asked', () => {
  it('for a repeating brain: the rules after the instructions, the <edition> block after today, and the three fields on facts only', async () => {
    const plain = await asked(INPUT);
    const yearly = await asked({ ...INPUT, edition: YEARLY });
    expect(yearly.system).toBe(`${(plain.system as string).trimEnd()}\n\nStanding facts and editions\n${RULES}`);
    const content = (r: ModelRequest) => r.messages[0]?.content as string;
    expect(content(yearly)).toBe(content(plain).replace('</today>\n', `</today>\n<edition>\n${editionLine(YEARLY)}\n</edition>\n`));
    expect(content(yearly)).toContain('This brain repeats every year. This note\'s edition is 2028.');
    expect(dataOf(yearly, 'item')?.properties).toMatchObject({ standing: { type: 'boolean', enum: [true] }, occurrence: { pattern: '^\\d{4}$' }, from: { type: 'string' } });
    expect(dataOf(yearly, 'item')?.required).toEqual(['title', 'summary', 'key', 'type', 'when']); // a fact that says neither is about this note's edition
    expect(dataOf(yearly, 'category')?.properties).not.toHaveProperty('standing');
    expect(dataOf(await asked({ ...INPUT, edition: WEEKLY }), 'item')?.properties.occurrence?.pattern).toBe('^\\d{4}-\\d{2}-\\d{2}$');
    expect(dataOf(await asked({ ...INPUT, edition: MONTHLY }), 'item')?.properties.occurrence?.pattern).toBe('^\\d{4}-\\d{2}$');
  });

  it('with audiences too, both sets of rules, audiences first', async () => {
    const both = await asked({ ...INPUT, audiences: true, edition: YEARLY });
    expect(both.system).toMatch(/\n\nWho each fact is for\n[^]*\n\nStanding facts and editions\n/);
    expect(dataOf(both, 'item')?.required).toEqual(['title', 'summary', 'key', 'for', 'type', 'when']);
  });

  it('the block says each kind in words, with the weekday for a weekly brain', () => {
    expect(editionLine(WEEKLY)).toBe("This brain repeats every week, on Thursdays. This note's edition is the class on 2027-01-07. An edition is written as the day of its class, like 2027-01-07.");
    expect(editionLine(MONTHLY)).toBe("This brain repeats every month. This note's edition is 2027-01. An edition is written as its month, like 2027-01.");
  });

  it('any other brain: nothing of it anywhere in the request (ED-AC-06)', async () => {
    const all = JSON.stringify(await asked(INPUT));
    for (const word of ['Standing facts and editions', '<edition>', '"standing"', '"occurrence"', 'edition-']) expect(all, word).not.toContain(word);
  });

  it('an edition that is not one is refused before the model is asked, by the input check and by the request check', async () => {
    const bad: unknown[] = ['2028', { repeats: 'daily', current: '2028' }, { repeats: 'yearly', current: '28' }, { repeats: 'yearly', current: '2028', weekday: 'monday' }, { repeats: 'weekly', current: '2027-01-07' }, { repeats: 'weekly', current: '2027-01-08', weekday: 'thursday' }, { repeats: 'monthly', current: '2027-13' }, { ...YEARLY, extra: 1 }];
    for (const edition of bad) {
      const client = createScriptedModelClient([]);
      const r = await createLlm({ controls: SHIPPED_CONTROLS, client }).categorise({ ...INPUT, edition: edition as never });
      expect(r, JSON.stringify(edition)).toMatchObject({ ok: false, error: { code: 'CONFIG', message: expect.stringContaining('categorise input.edition') } });
      expect(editionContextProblem(edition), JSON.stringify(edition)).toBeDefined();
      const sent = checkRequest({ model: 'm', system: 's', messages: [{ role: 'user', content: 'x' }], maxOutputTokens: 10, timeoutMs: 10, meta: { capability: 'categorise', itemId: 'i', edition: edition as never } });
      expect(sent, JSON.stringify(edition)).toBeDefined();
    }
    for (const edition of [YEARLY, WEEKLY, MONTHLY]) expect(editionContextProblem(edition)).toBeUndefined();
  });
});

describe('what the guard lets through', () => {
  it('standing (with or without from), a named occurrence in the brain\'s form, or neither', () => {
    for (const data of [{ standing: true }, { standing: true, from: '2027-03' }, { standing: true, from: '2027-03-01' }, { occurrence: '2027' }, {}]) expect(problems(reply(data), YEARLY), JSON.stringify(data)).toBe('');
    expect(problems(reply({ occurrence: '2027-01-14' }), WEEKLY)).toBe('');
    expect(problems(reply({ occurrence: '2027-02' }), MONTHLY)).toBe('');
    const r = inspectReply({ kind: 'json', value: reply({ standing: true, from: '2027-03' }) as never }, { graphId: 'g', itemId: 'note-1', edition: YEARLY }, guardSettingsOf(SHIPPED_CONTROLS.categorise.settings));
    expect(r.ok && r.value.mutation.ops[0]).toMatchObject({ data: { standing: true, from: '2027-03' } });
  });

  it('a label in the wrong form, not a real date, or a weekly one not on the class day, says what it must be (D6)', () => {
    const cases: Array<[EditionContext, unknown, string]> = [
      [YEARLY, '2027-06', 'must be a year, like "2027"'], [YEARLY, 2027, 'must be a year'], [YEARLY, '1850', 'must be a year'], [YEARLY, 'last year', 'must be a year'],
      [MONTHLY, '2027', 'must be a month, like "2027-06"'], [MONTHLY, '2027-13', 'must be a month'],
      [WEEKLY, '2027-01', 'must be the day of the class'], [WEEKLY, '2027-02-30', 'must be the day of the class'], [WEEKLY, '2027-01-08', 'must be a Thursday, the day of the class'],
    ];
    for (const [edition, occurrence, words] of cases) expect(problems(reply({ occurrence }), edition), `${edition.repeats} ${JSON.stringify(occurrence)}`).toContain(`data.occurrence ${words}`);
    expect(occurrenceProblem({ repeats: 'weekly' }, '2027-01-08')).toBeUndefined(); // without a weekday, only the form
  });

  it('standing only true, never both, from only with standing and only a day or month', () => {
    for (const standing of [false, 'yes', null, 1]) expect(problems(reply({ standing }), YEARLY)).toContain('data.standing may only be true');
    expect(problems(reply({ standing: true, occurrence: '2027' }), YEARLY)).toContain('either standing or about one occurrence, not both');
    expect(problems(reply({ from: '2027-03' }), YEARLY)).toContain('data.from is only for a standing fact');
    for (const from of ['March', '2027', '2027-02-30', 5]) expect(problems(reply({ standing: true, from }), YEARLY), JSON.stringify(from)).toContain('data.from must be a day');
  });

  it('none of them on a category, and none of them in a brain that does not repeat', () => {
    for (const field of [{ standing: true }, { occurrence: '2027' }, { from: '2027-03' }]) {
      const name = Object.keys(field)[0] as string;
      expect(problems(reply({}, { name: 'Payments', ...field }), YEARLY), name).toContain(`data.${name} is only for facts (items), not categories`);
      expect(problems(reply(field)), name).toContain(`data.${name} is not used in this brain; leave it out`);
    }
  });

  it('the hidden index categories are refused by name in every brain, made or linked (D12, ED-02)', () => {
    for (const edition of [undefined, YEARLY]) {
      expect(problems(reply({}, { name: 'Standing' }, 'edition-standing'), edition)).toContain('category ids starting "edition-" are the system\'s');
      const linkOnly = { ops: [fact({}), { op: 'link', item: 'note-1', category: 'edition-2027' }] };
      expect(problems(linkOnly, edition)).toContain('categories starting "edition-" are linked by the system');
    }
    expect(problems(reply({}, { name: 'Editions' }, 'editions'), YEARLY)).toBe(''); // only the prefix with its hyphen
  });

  it('the stored edition is the system\'s: data.edition is refused in every brain, on a fact or a category (T-434)', () => {
    for (const edition of [undefined, YEARLY]) {
      expect(problems(reply({ edition: '2027' }), edition)).toContain('data.edition is set by the system, not by you');
      expect(problems(reply({}, { name: 'Payments', edition: '2027' }), edition)).toContain('data.edition is set by the system');
    }
  });

  it('the index categories are the months and the editions, and nothing else', () => {
    for (const id of ['when-2027-06', 'edition-standing', 'edition-2027']) expect(isIndexCategoryId(id), id).toBe(true);
    for (const id of ['when-2027-13', 'editions', 'payments', 'edition']) expect(isIndexCategoryId(id), id).toBe(false);
    expect([editionCategoryId({ standing: true }), editionCategoryId({ edition: '2027-01-07' }), editionCategoryId({ edition: '2028' })]).toEqual(['edition-standing', 'edition-2027', 'edition-2028']);
  });

  it('a reply refused for a bad label is repaired once, and the repair is told why', async () => {
    const bad = reply({ occurrence: '2027-06' });
    const good = reply({ occurrence: '2027' });
    const client = createScriptedModelClient([{ reply: JSON.stringify(bad) }, { reply: JSON.stringify(good) }]);
    const r = await createLlm({ controls: SHIPPED_CONTROLS, client }).categorise({ ...INPUT, edition: YEARLY });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.ok && r.value.attempts).toBe(2);
    expect(JSON.stringify(client.requests[1]?.messages)).toContain('data.occurrence must be a year');
  });
});

describe('the demo model', () => {
  const demo = async (text: string, edition: EditionContext, today = '2027-02-08') => {
    const r = await createLlm({ controls: SHIPPED_CONTROLS, client: createDemoModelClient() }).categorise({ ...INPUT, text, edition, today });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.value.mutation.ops.filter((o) => o.op === 'upsertNode' && o.partition === 'item').map((o) => {
      const { standing, from, occurrence } = (o as unknown as { data: Record<string, unknown> }).data;
      return { ...(standing === undefined ? {} : { standing }), ...(from === undefined ? {} : { from }), ...(occurrence === undefined ? {} : { occurrence }) };
    });
  };
  it('marks standing facts by a few words, with from for "from March", and names a year a yearly fact names', async () => {
    expect(await demo('From March, Thursday Yoga moves to 7:30pm every week, for good.', WEEKLY)).toEqual([{ standing: true, from: '2027-03' }]);
    expect(await demo('Thursday Yoga this term: every Thursday at 7pm.', WEEKLY)).toEqual([{ standing: true }]);
    expect(await demo("Tonight's class: Sue paid.", WEEKLY)).toEqual([{}]);
    expect(await demo('Rider1 and Rider6 have entered and paid for 2028.', YEARLY)).toEqual([{ occurrence: '2028' }]);
    expect(await demo('Price goes up to £9 a class from 1 March.', WEEKLY, '2027-12-01')).toEqual([{ standing: true, from: '2028-03' }]);
    expect(await demo('Rider2 has entered.', YEARLY)).toEqual([{}]);
  });
});

describe('the rules in the controls', () => {
  const FILE = 'categorise/settings.json';
  const base = JSON.parse(validFiles()[FILE] as string) as Record<string, unknown>;
  const parse = (extra: object) => parseCategoriseSettings(FILE, JSON.stringify({ ...base, ...extra }));
  it('may be left out of an older folder, which then uses the same words as the shipped one', () => {
    const r = parse({});
    expect(r.ok && r.value.editionRules).toBe(RULES);
    for (const name of ['standing', 'occurrence', 'from'] as const) expect(r.ok && r.value.descriptions[name], name).toBe(SHIPPED_CONTROLS.categorise.settings.descriptions[name]);
  });
  it('are one line of 1 to 2,000 characters', () => {
    expect(parse({ editionRules: 'Say which.' })).toMatchObject({ ok: true, value: { editionRules: 'Say which.' } });
    for (const bad of ['', ' ', 'x'.repeat(2001), 'a\nb', 5, null]) expect(parse({ editionRules: bad }), JSON.stringify(bad)).toMatchObject({ ok: false, problems: [expect.stringContaining('"editionRules"')] });
  });
  it('the shipped rules explain both kinds, from, naming an edition only when the note does, and the system\'s categories', () => {
    for (const words of ['"standing": true', '"from"', '"occurrence" only when the note names the edition', '<edition>', 'leaves the standing fact as it is', '"edition-"']) expect(RULES, words).toContain(words);
  });
});
