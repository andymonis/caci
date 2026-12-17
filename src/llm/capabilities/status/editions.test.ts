import { describe, expect, it } from 'vitest';
import { createLlm } from '../../create-llm.js';
import { parseStatusSettings } from '../../controls/settings.js';
import { validFiles } from '../../controls/fixtures.test-util.js';
import { createDemoModelClient } from '../../demo-client.js';
import { statusEditionLine, statusEditionProblem, type StatusEdition } from '../../fact-editions.js';
import type { ModelClient, ModelRequest } from '../../model-client.js';
import { createScriptedModelClient } from '../../testing/index.js';
import { SHIPPED_CONTROLS } from '../../testing/shipped-controls.test-util.js';
import type { StatusInput } from './status.js';

// The status request names the edition (R-029 D11, ED-AC-06; T-438): an <editions> block before the entries and the edition rules after
// the instructions, only when a readable brain repeats. Without one the request is exactly as before.

const INPUT: StatusInput = { text: 'Who has paid?', entries: [{ where: 'circle "Hydra Ride"', text: 'Rider1 has paid; level: edition 2028' }], timeZone: 'Europe/London' };
const HYDRA: StatusEdition = { where: 'circle "Hydra Ride"', repeats: 'yearly', asked: ['2028'] };

async function asked(input: StatusInput): Promise<ModelRequest> {
  const requests: ModelRequest[] = [];
  const demo = createDemoModelClient();
  const client: ModelClient = { complete: (r) => (requests.push(r), demo.complete(r)) };
  const r = await createLlm({ controls: SHIPPED_CONTROLS, client, now: () => Date.UTC(2028, 2, 20, 12) }).status(input);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return requests[0] as ModelRequest;
}
const content = (r: ModelRequest) => r.messages[0]?.content as string;

describe('the request', () => {
  it('with a brain that repeats: the editions block before the entries, and the rules after the instructions', async () => {
    const plain = await asked(INPUT);
    const with_ = await asked({ ...INPUT, editions: [HYDRA] });
    expect(with_.system).toBe(`${(plain.system as string).trimEnd()}\n\nEditions\n${SHIPPED_CONTROLS.status.settings.editionRules}`);
    expect(content(with_)).toBe(content(plain).replace('<entries>', '<editions>\ncircle "Hydra Ride" repeats every year; this request is about the 2028 edition.\n</editions>\n<entries>'));
  });

  it('without one, or with none, it is exactly as before (ED-AC-06)', async () => {
    const plain = await asked(INPUT);
    expect(await asked({ ...INPUT, editions: [] })).toEqual(plain);
    for (const word of ['<editions>', 'Editions', 'level: standing']) expect(JSON.stringify(plain), word).not.toContain(word);
  });

  it('each kind in words, with several editions named', () => {
    expect(statusEditionLine({ where: 'circle "Yoga"', repeats: 'weekly', asked: ['2027-01-28'] })).toBe('circle "Yoga" repeats every week; this request is about the class on 2027-01-28.');
    expect(statusEditionLine({ where: 'circle "Club"', repeats: 'monthly', asked: ['2027-03'] })).toBe('circle "Club" repeats every month; this request is about the 2027-03 edition.');
    expect(statusEditionLine({ ...HYDRA, asked: ['2027', '2028', '2029'] })).toBe('circle "Hydra Ride" repeats every year; this request is about the 2027 edition, the 2028 edition and the 2029 edition.');
    expect(statusEditionLine({ ...HYDRA, where: 'circle "a\nb"' })).toBe('circle "a b" repeats every year; this request is about the 2028 edition.');
  });

  it('an edition that is not one is refused before the model is asked', async () => {
    const bad: unknown[] = [{ ...HYDRA, asked: [] }, { ...HYDRA, asked: ['2028-06'] }, { ...HYDRA, asked: ['1', '2', '3', '4'] }, { ...HYDRA, where: '' }, { ...HYDRA, repeats: 'daily' }, { ...HYDRA, more: 1 }, 'x'];
    for (const e of bad) {
      expect(statusEditionProblem(e), JSON.stringify(e)).toBeDefined();
      const client = createScriptedModelClient([]);
      const r = await createLlm({ controls: SHIPPED_CONTROLS, client }).status({ ...INPUT, editions: [e as StatusEdition] });
      expect(r, JSON.stringify(e)).toMatchObject({ ok: false, error: { code: 'CONFIG' } });
    }
    expect(statusEditionProblem(HYDRA)).toBeUndefined();
  });
});

describe('the rules in the controls', () => {
  const FILE = 'status/settings.json';
  const base = JSON.parse(validFiles()[FILE] as string) as Record<string, unknown>;
  const parse = (extra: object) => parseStatusSettings(FILE, JSON.stringify({ ...base, ...extra }));
  it('may be left out, and then are the shipped words; one line of 1 to 2,000 characters', () => {
    const r = parse({});
    expect(r.ok && r.value.editionRules).toBe(SHIPPED_CONTROLS.status.settings.editionRules);
    for (const bad of ['', 'x'.repeat(2001), 'a\nb', 5]) expect(parse({ editionRules: bad }), JSON.stringify(bad)).toMatchObject({ ok: false, problems: [expect.stringContaining('"editionRules"')] });
  });
  it('say what each level means, that another edition is not this one, overriding, and from', () => {
    const rules = SHIPPED_CONTROLS.status.settings.editionRules;
    for (const words of ['<editions>', '"level: standing"', '"level: edition"', "last year's payments or entries are not this year's", 'for that edition only', '"from"']) expect(rules, words).toContain(words);
  });
});
