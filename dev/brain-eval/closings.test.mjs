import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { closesProblems, closingCounts, judgeClosings } from './closings.mjs';
import { notesHashOf } from './cli.mjs';
import { controls, demoClient, lib } from './lib.test-util.mjs';
import { formatReport } from './report.mjs';
import { runSharedArm } from './shared-arm.mjs';

const FAST = { label: 'fast', choice: { tier: 'fast' } };
const scenario = JSON.parse(readFileSync(new URL('scenarios/what-a-note-settles.json', import.meta.url), 'utf8'));
const run = (extra = {}) => runSharedArm({ lib, controls, scenario, fileWith: FAST, answerWith: [FAST], makeClient: demoClient, ...extra });
const item = (summary, data = {}) => ({ partition: 'item', id: summary, data: { summary, ...data } });

describe('judging what a filing closed (R-031 D13)', () => {
  it('finds the fact by its words and its edition; anything else closed has no support; what is still open is missed', () => {
    const delta = { upsert: [item('Toilets need arranging', { state: 'closed', edition: '2027' }), item('Order medals', { state: 'closed' }), item('Bogs-are-us', {}), item('Old', { state: 'superseded' })] };
    expect(judgeClosings([{ says: 'toilets', edition: '2027' }], delta)).toEqual({ closed: ['Toilets need arranging (2027)'], unsupported: ['Order medals'], missed: [] });
    expect(judgeClosings([{ says: 'toilets', edition: '2028' }, { says: 'medals' }], delta)).toEqual({ closed: ['Order medals'], unsupported: ['Toilets need arranging (2027)'], missed: ['toilets (2028)'] });
    expect(judgeClosings(undefined, delta).unsupported).toHaveLength(2);
  });

  it('a closing without support is FAILED in the report, and one left open is a miss', () => {
    const filing = [{ note: 's1', ok: true, closings: { expected: 1, closed: [], unsupported: ['Order medals'], missed: ['toilets'] } }, { note: 's2', ok: true }];
    expect(closingCounts(filing)).toEqual({ expected: 1, closed: 0, unsupported: [{ note: 's1', says: 'Order medals' }], missed: [{ note: 's1', says: 'toilets' }] });
    expect(closingCounts([{ note: 's2', ok: true }])).toBeNull();
    const out = formatReport({ results: [], filing, meta: {} });
    expect(out).toContain('Closings: 0 of 1 that the notes settle were closed. Closed though the note does not settle it: 1, FAILED.');
    expect(out).toContain('  FAILED  s1  closed "Order medals"');
    expect(out).toContain('  missed  s1  left open "toilets"');
  });

  it('each thing wrong with a statement is named', () => {
    for (const [closes, message] of [['x', 'must be a list'], [['x'], 'closes 1 must be an object'], [[{ says: ' ' }], 'says must be'], [[{ says: 'a', id: 1 }], 'unknown field "id"'], [[{ says: 'a', edition: 2027 }], 'edition must be']]) expect(closesProblems({ closes }).join('\n')).toContain(message);
    expect(closesProblems({ closes: [{ says: 'toilets', edition: '2027' }] })).toEqual([]);
  });
});

describe('the scenario with the demo model', () => {
  it('files every note, closes the plainly settled tasks, and nothing the notes do not settle (TY-AC-05, 06, 07, 10)', async () => {
    const { filing } = await run();
    expect(filing.filter((f) => !f.ok)).toEqual([]);
    const c = closingCounts(filing);
    expect(c.unsupported).toEqual([]);
    const of = (id) => filing.find((f) => f.note === id).closings;
    expect(of('s10').closed).toEqual(['Toilets need to be arranged for the 2027 ride. (2027)']);
    expect(of('s17').closed).toEqual(['Toilets need to be arranged for the 2028 ride as well. (2028)']);
    expect(of('s16').closed).toHaveLength(1);
    expect(c.missed).toEqual([]);
  }, 60_000);

  it('is judged again from a saved brain with no model, and what a note settles does not change its hash', async () => {
    const first = await run({ record: true });
    const none = { ...scenario, notes: scenario.notes.map((n) => ({ ...n, closes: [] })) };
    expect(notesHashOf(none)).toBe(notesHashOf(scenario));
    const again = await run({ scenario: none, saved: JSON.parse(JSON.stringify({ filing: first.filing, steps: first.steps })), makeClient: (who) => (who.role === 'file' ? { complete: async () => { throw new Error('filed again'); } } : demoClient(who)) });
    expect(closingCounts(again.filing).unsupported.map((x) => x.note)).toEqual(['s10', 's12', 's15', 's16', 's17']);
  }, 60_000);
});
