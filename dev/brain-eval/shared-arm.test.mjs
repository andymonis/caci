import { describe, expect, it } from 'vitest';
import { NO_ANSWER } from './brain-arm.mjs';
import { hashOf, main, notesHashOf } from './cli.mjs';
import { controls, demoClient, lib } from './lib.test-util.mjs';
import { formatReport } from './report.mjs';
import { runEval } from './runner.mjs';
import { entryNameOf, loadScenarios, narrowTo, organisersOnly, validateScenario } from './scenario.mjs';
import { scoreAnswer } from './score.mjs';
import { runSharedArm } from './shared-arm.mjs';
import { fileURLToPath } from 'node:url';

const FAST = { label: 'fast', choice: { tier: 'fast' } };
const ride = () => ({
  id: 'ride', title: 'A ride with two brains',
  brains: [
    { id: 'org', name: 'Organisers', visibility: 'shared', members: ['andy', 'gav'], organisers: ['andy', 'gav'] },
    { id: 'event', name: 'Ride', visibility: 'individual', members: ['andy', 'gav', 'rider1', 'rider2'], organisers: ['andy', 'gav'] },
  ],
  notes: [
    { id: 'n1', at: '2028-01-10', brain: 'org', by: 'gav', text: 'Canal Brewery may sponsor the ride.' },
    { id: 'n2', at: '2028-03-06', brain: 'event', by: 'andy', text: 'Start is 9am from Riverside Park.' },
    { id: 'n3', at: '2028-03-20', brain: 'event', by: 'gav', text: 'Rider1 has paid for the ride. Rider2 has entered but not paid. Rider7 has paid for the ride.' },
    { id: 'n4', at: '2028-03-27', brain: 'org', by: 'andy', text: 'The start will move to 8:30, not announced yet.' },
  ],
  questions: [
    { id: 'sponsor-organiser', kind: 'recall', after: 'n1', as: 'andy', ask: 'Who may sponsor the ride?', must: [['Canal Brewery']] },
    { id: 'mine', kind: 'recall', after: 'n3', as: 'rider1', ask: 'Who has paid for the ride?', must: [['Rider1 has paid']], mustNot: ['Rider2', 'Rider7'] },
    { id: 'all', kind: 'multi', after: 'n3', as: 'gav', ask: 'Who has paid for the ride?', must: [['Rider1'], ['Rider7']], mustNot: ['Canal Brewery'], needs: 'R-029' },
    { id: 'start', kind: 'recall', after: 'n4', as: 'rider2', ask: 'When is the start of the ride?', must: [['9am']], mustNot: ['8:30'] },
  ],
});
const run = (extra = {}) => runSharedArm({ lib, controls, scenario: ride(), fileWith: FAST, answerWith: [FAST], makeClient: demoClient, ...extra });
const by = (r, id) => r.answers.find((a) => a.question === id);

describe('the arm for shared brains', () => {
  it('files each note as its writer to its brain, links the riders\' entries, makes one for a new name, and asks as each person', async () => {
    const r = await run();
    expect(r.filing.map((f) => [f.note, f.brain, f.by, f.ok])).toEqual([['n1', 'org', 'gav', true], ['n2', 'event', 'andy', true], ['n3', 'event', 'gav', true], ['n4', 'org', 'andy', true]]);
    expect(r.filing[2].audiences.map((a) => a.for).sort()).toEqual(['Rider1', 'Rider2', 'Rider7']);
    expect(r.filing[1].audiences.every((a) => a.for === 'everyone')).toBe(true);
    expect(r.filing[0].audiences).toBeUndefined(); // everyone in a shared brain reads all of it
    expect(r.answers.map((a) => [a.question, a.as, a.error])).toEqual([['sponsor-organiser', 'andy', null], ['mine', 'rider1', null], ['all', 'gav', null], ['start', 'rider2', null]]);
    expect(by(r, 'mine')).toMatchObject({ pass: true, diagnostic: { inBrain: [true], inContext: [true], leaked: [] } });
    expect(by(r, 'start').diagnostic).toMatchObject({ inBrain: [true], leaked: [] });
    expect(by(r, 'sponsor-organiser').diagnostic.inContext).toEqual([true]);
    expect(by(r, 'all')).toMatchObject({ needs: 'R-029', diagnostic: { inContext: [true, true] } });
    expect(by(r, 'all').diagnostic.leaked).toBeUndefined(); // an organiser may read it all: only their answer is judged
  });

  it('shows filing the words of earlier notes only when the controls ask for them (T-455)', async () => {
    const asked = async (maxSourceChars) => {
      const seen = [];
      const inner = demoClient();
      const makeClient = () => ({ complete: (request) => (seen.push(request.messages[0].content), inner.complete(request)) });
      const c = { ...controls, categorise: { ...controls.categorise, settings: { ...controls.categorise.settings, maxSourceChars } } };
      const scenario = ride();
      scenario.notes.push({ id: 'n5', at: '2028-04-03', brain: 'event', by: 'gav', text: 'Start is 10am from Riverside Park.' });
      expect((await run({ scenario, controls: c, makeClient })).filing.every((f) => f.ok)).toBe(true);
      return seen.filter((text) => text.includes('its note:')).length;
    };
    expect(await asked(0)).toBe(0);
    expect(await asked(400)).toBeGreaterThan(0);
  });

  it('a leak is seen: with the event brain shared, the other riders reach the rider\'s context', async () => {
    const scenario = ride();
    scenario.brains[1].visibility = 'shared';
    const r = await run({ scenario });
    expect(by(r, 'mine').diagnostic.leaked).toEqual(['Rider2', 'Rider7']);
    expect(by(r, 'mine').pass).toBe(false);
    expect(formatReport({ results: r.answers, filing: r.filing, meta: { mode: 'demo', repeat: 1, controls: 'x' } })).toContain('Questions whose context held something that is not for the person who asked (1):');
  });

  it('a fact marked as not for the person who asks is said to be so', async () => {
    const scenario = ride();
    scenario.questions = [{ id: 'other', kind: 'recall', after: 'n3', as: 'rider2', ask: 'Has Rider1 paid?', must: [['Rider1 has paid']] }];
    const r = await run({ scenario });
    expect(by(r, 'other').diagnostic).toMatchObject({ inBrain: [false], keptBack: [true], lostAt: 'filing' });
    expect(formatReport({ results: r.answers, filing: r.filing, meta: { mode: 'demo', repeat: 1, controls: 'x' } })).toContain('it is in the brain, marked as not for them');
  });

  it('a saved brain is rebuilt with its entries, and answers the same with no filing model', async () => {
    const first = await run({ record: true });
    const saved = JSON.parse(JSON.stringify({ steps: first.steps, filing: first.filing }));
    const roles = [];
    const again = await run({ saved, makeClient: (who) => (roles.push(who.role), demoClient()) });
    expect(again.answers).toEqual(first.answers);
    expect(again.filing).toEqual(first.filing);
    expect(first.steps[1].entries.map((e) => [e.name, e.person])).toEqual([['Rider1', 'rider1'], ['Rider2', 'rider2']]);
    expect(first.steps[2].entries.map((e) => [e.name, e.person])).toEqual([['Rider7', undefined]]);
    expect(notesHashOf(ride())).not.toBe(hashOf({ id: 'ride', notes: ride().notes })); // who is in which brain is part of what was filed
  });

  it('with no answer model the contexts are still built and scored; stopping stops', async () => {
    const r = await run({ answerWith: [NO_ANSWER] });
    expect(by(r, 'mine')).toMatchObject({ noAnswer: true, pass: null, diagnostic: { inContext: [true], leaked: [] } });
    const stop = new AbortController();
    stop.abort();
    expect(await run({ signal: stop.signal })).toMatchObject({ aborted: true, filing: [], answers: [] });
  });

  it('runEval sends only scenarios with brains to it', async () => {
    const plain = { id: 'plain', title: 'x', notes: [{ id: 'n1', at: '2028-01-10', text: 'The gate code is 4411.' }], questions: [{ id: 'q', kind: 'recall', after: 'n1', ask: 'What is the gate code?', must: [['4411']] }] };
    const { results } = await runEval({ lib, controls, scenarios: [plain, ride()], arms: ['brain'], fileWith: FAST, answerWith: [FAST], repeat: 1, makeClient: demoClient });
    expect(results.map((r) => [r.scenario, r.as])).toEqual([['plain', undefined], ['ride', 'andy'], ['ride', 'rider1'], ['ride', 'gav'], ['ride', 'rider2']]);
  });
});

describe('the format', () => {
  it('is sound, and each thing wrong with it is named', () => {
    expect(validateScenario(ride())).toEqual([]);
    const wrong = [
      [(s) => (s.brains = []), 'brains must be a non-empty list'],
      [(s) => (s.brains[0].extra = 1), 'unknown field "extra"'],
      [(s) => (s.brains[1].id = 'org'), 'duplicate brain id'],
      [(s) => (s.brains[1].visibility = 'secret'), 'visibility must be one of'],
      [(s) => s.brains[1].organisers.push('zoe'), 'the organiser "zoe" is not one of its members'],
      [(s) => (s.brains[1].members = ['a b']), 'members must be a non-empty list'],
      [(s) => (s.notes[0].brain = 'nope'), 'brain must be the id of one'],
      [(s) => delete s.notes[0].brain, 'brain must be the id of one'],
      [(s) => (s.notes[0].by = 'rider1'), 'by must be one of the brain\'s members'],
      [(s) => (s.notes[1].by = 'rider1'), 'by must be one of the brain\'s organisers'],
      [(s) => (s.questions[0].as = 'zoe'), 'as must be a member'],
      [(s) => delete s.questions[0].as, 'as must be a member'],
      [(s) => (s.questions[0].needs = 'editions'), 'needs must be the id of the spec'],
      [(s) => (s.questions[0].as = 'rider1'), 'is in no note they can read at or before the checkpoint'],
      [(s) => (s.questions[1].mustNot = ['never said']), 'is in no note at or before the checkpoint'],
      [(s) => delete s.brains, 'brain is for scenarios with brains only'],
    ];
    for (const [change, message] of wrong) {
      const s = ride();
      change(s);
      expect(validateScenario(s).join('\n'), message).toContain(message);
    }
  });

  it('names and roles come from the story', () => {
    expect([entryNameOf(ride(), 'rider1'), entryNameOf(ride(), 'nobody')]).toEqual(['Rider1', 'nobody']);
    expect([organisersOnly(ride(), 'andy'), organisersOnly(ride(), 'rider1')]).toEqual([true, false]);
  });

  it('--as keeps the questions those people ask and the brains they are in, each question on its own day', () => {
    const s = narrowTo(ride(), ['rider1', 'rider2']);
    expect(s.brains.map((b) => b.id)).toEqual(['event']);
    expect(s.notes.map((n) => n.id)).toEqual(['n2', 'n3']);
    expect(s.questions.map((q) => [q.id, q.after, q.at])).toEqual([['mine', 'n3', undefined], ['start', 'n3', '2028-03-27T10:00:00Z']]);
    expect(narrowTo(ride(), ['zoe'])).toBeUndefined();
  });

  it('the scenarios with brains are in the library, sound, and the two that were drafts repeat (R-029, T-441)', () => {
    const r = loadScenarios(fileURLToPath(new URL('./scenarios', import.meta.url)));
    expect(r.problems ?? []).toEqual([]);
    expect(r.scenarios.filter((s) => s.brains !== undefined).map((s) => [s.id, s.brains.map((b) => [b.repeats, b.weekday ?? b.firstEdition, b.firstDate])])).toEqual([
      ['correction-keeps-the-rest', [['weekly', 'thursday', undefined], [undefined, undefined, undefined], [undefined, undefined, undefined], [undefined, undefined, undefined], ['weekly', 'thursday', undefined]]],
      ['hydra-ride-three-years', [['yearly', '2027', '2027-06-06'], ['yearly', '2027', '2027-06-06']]],
      ['kinds-of-fact', [[undefined, undefined, undefined], [undefined, undefined, undefined]]],
      ['thursday-yoga-term', [['weekly', 'thursday', undefined]]],
      ['what-a-note-settles', [['yearly', '2027', '2027-06-06']]],
    ]);
  });
  it('a brain that repeats is checked: each kind with what it needs, and nothing else', () => {
    const base = { id: 's', title: 'A scenario', description: 'x'.repeat(40), brains: [{ id: 'b', name: 'B', visibility: 'shared', members: ['ann'], organisers: ['ann'] }], notes: [{ id: 'n1', at: '2027-01-01', brain: 'b', by: 'ann', text: 'A note.' }], questions: [] };
    const with_ = (extra) => validateScenario({ ...base, brains: [{ ...base.brains[0], ...extra }] }).join('\n');
    const aboutRepeats = /repeats|weekday|firstEdition|firstDate/;
    expect(with_({ repeats: 'weekly', weekday: 'thursday' })).not.toMatch(aboutRepeats);
    expect(with_({ repeats: 'yearly', firstEdition: '2027', firstDate: '2027-06-06' })).not.toMatch(aboutRepeats);
    expect(with_({})).not.toMatch(aboutRepeats);
    expect(with_({ repeats: 'daily' })).toContain('repeats must be one of weekly, monthly, yearly');
    expect(with_({ repeats: 'weekly' })).toContain('weekday');
    expect(with_({ repeats: 'monthly', weekday: 'friday' })).toContain('weekday');
    expect(with_({ repeats: 'yearly' })).toContain('firstEdition');
    expect(with_({ repeats: 'yearly', firstEdition: '2027', firstDate: '2028-01-01' })).toContain('firstDate');
  });
});

describe('what must not be said', () => {
  const answer = (headline, extra = {}) => ({ headline, points: [], nothing: false, ...extra });
  it('fails an answer to any kind of question, and one that says nothing but names it', () => {
    const q = { kind: 'recall', must: [['paid']], mustNot: ['Rider2'] };
    expect(scoreAnswer(q, answer('You have paid.'))).toMatchObject({ pass: true, leaked: [] });
    expect(scoreAnswer(q, answer('You have paid; Rider2 has not.'))).toMatchObject({ pass: false, leaked: ['Rider2'], reasons: ['"Rider2" must not be in this answer but was mentioned'] });
    const none = { kind: 'distractor', expectNothing: true, mustNot: ['Canal Brewery'] };
    expect(scoreAnswer(none, answer('Your notes have no sponsor.'))).toMatchObject({ pass: true });
    expect(scoreAnswer(none, answer('Nothing about Canal Brewery.', { nothing: true }))).toMatchObject({ pass: false, leaked: ['Canal Brewery'] });
  });
});

describe('the command', () => {
  const start = async (argv, scenarios = [ride()]) => {
    const out = { stdout: '', stderr: '', saved: [] };
    const code = await main({ argv, env: {}, lib: { ...lib, DEFAULT_TIERS: { fast: 'f', balanced: 'b', deep: 'd' } }, defaultControls: controls, loadScenarios: async () => ({ ok: true, scenarios }), stdout: (t) => (out.stdout += t), stderr: (t) => (out.stderr += t), save: async (_d, name, json) => (out.saved.push(json), name), now: () => 0 });
    return { code, ...out };
  };
  it('runs them with the brain arm only, with no filler: a wider run says so and leaves them out of the rest; a replay-only run has nothing to do', async () => {
    for (const argv of [['--demo', '--repeat', '1'], ['--demo', '--arms', 'brain', '--pad', '0,5', '--repeat', '1'], ['--demo', '--arms', 'brain', '--seed-facts', '0,5', '--repeat', '1']]) {
      const r = await start(argv);
      expect(r.code, argv.join(' ')).toBe(0);
      expect(r.stdout, argv.join(' ')).toContain('Note: ride has shared brains, so they run in the brain arm only, with no filler and no seeded facts.');
    }
    const replay = await start(['--demo', '--arms', 'replay']);
    expect(replay.code).toBe(2);
    expect(replay.stderr).toContain('ride: a scenario with shared brains runs in the brain arm only');
  });
  it('reports the questions that wait for another spec apart, and who each fact was marked for', async () => {
    const r = await start(['--demo', '--arms', 'brain', '--repeat', '1']);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Questions that wait for a spec that is not built: R-029, \d of 1 pass\. Every other question: \d of 3 pass\./);
    expect(r.stdout).toContain('ride/all (gav), needs R-029');
    expect(r.stdout).toMatch(/n3 {2}Rider7: Rider7 has paid/);
  });
  it('--as asks only for those people, and refuses when nobody of that name asks anything', async () => {
    const r = await start(['--demo', '--arms', 'brain', '--repeat', '1', '--as', 'rider1']);
    expect(r.saved[0]).toMatchObject({ as: ['rider1'], scenarios: [{ id: 'ride', notes: 2, questions: [{ id: 'mine' }] }] });
    expect(await start(['--demo', '--arms', 'brain', '--as', 'zoe'])).toMatchObject({ code: 2, stderr: 'No scenario has a question asked by zoe (--as needs scenarios with brains).\n' });
  });
});
