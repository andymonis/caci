import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { answerer, grounded, replaceEverything } from './answerers.test-util.mjs';
import { runBrainArm } from './brain-arm.mjs';
import { controls, demoClient, lib } from './lib.test-util.mjs';
import { formatListing } from './list.mjs';
import { runReplayArm } from './replay-arm.mjs';
import { KINDS, loadScenarios, validateScenario } from './scenario.mjs';
import { scoreAnswer } from './score.mjs';

const DIR = new URL('./scenarios/', import.meta.url);
const loaded = loadScenarios(DIR.pathname);
const all = loaded.ok ? loaded.scenarios : [];
// the scenarios one person files and asks (the brain and replay arms below); those with shared brains (R-029, R-030) run in their own arm,
// tested in shared-arm.test.mjs
const scenarios = all.filter((s) => s.brains === undefined);
const FAST = { label: 'fast', choice: { tier: 'fast' } };

describe('the library', () => {
  it('loads and every scenario is sound', () => {
    expect(loaded.ok, JSON.stringify(loaded.problems)).toBe(true);
    for (const s of all) expect(validateScenario(s), s.id).toEqual([]);
  });
  it('has nineteen scenarios, five with shared brains, with 10 to 40 notes each and about 30 to 100 questions one person asks', () => {
    expect(all.map((s) => s.id)).toEqual(['activity-cancelled', 'appointment-details-one-changes', 'appointment-moved-twice', 'changed-routine', 'contact-details-change', 'correction-keeps-the-rest', 'dates-due-and-events', 'fact-corrected', 'group-event-plans-change', 'hydra-ride-three-years', 'kinds-of-fact', 'medication-change', 'old-detail-still-relevant', 'profile-one-value-changes', 'second-medication-added', 'thursday-yoga-term', 'two-appointments-similar-words', 'two-people-not-mixed', 'what-a-note-settles']);
    expect(all.filter((s) => s.brains !== undefined).map((s) => [s.id, s.brains.map((b) => b.repeats)])).toEqual([['correction-keeps-the-rest', ['weekly', undefined, undefined, undefined, 'weekly']], ['hydra-ride-three-years', ['yearly', 'yearly']], ['kinds-of-fact', [undefined, undefined]], ['thursday-yoga-term', ['weekly']], ['what-a-note-settles', ['yearly']]]);
    expect(all.flatMap((s) => s.questions).filter((q) => q.needs !== undefined)).toEqual([]); // nothing waits for R-029 any more
    for (const s of scenarios) {
      expect(s.notes.length, s.id).toBeGreaterThanOrEqual(10);
      expect(s.notes.length, s.id).toBeLessThanOrEqual(40);
      expect(s.title.length).toBeGreaterThan(5);
      expect(s.description.length).toBeGreaterThan(30);
    }
    const questions = scenarios.flatMap((s) => s.questions);
    expect(questions.length).toBeGreaterThanOrEqual(30);
    expect(questions.length).toBeLessThanOrEqual(100);
  });
  it('covers all five kinds of question, several of each, and every question says why', () => {
    const questions = scenarios.flatMap((s) => s.questions);
    for (const kind of KINDS) expect(questions.filter((q) => q.kind === kind).length, kind).toBeGreaterThanOrEqual(3);
    for (const q of questions) expect(typeof q.why === 'string' && q.why.length > 10, q.id).toBe(true);
  });
  it('marks the questions that need B2 (R-027) in their why, so a failure on today\'s brain is expected and named', () => {
    const hydra = scenarios.find((s) => s.id === 'group-event-plans-change');
    expect(hydra.questions.filter((q) => q.why.startsWith('Needs B2 (R-027')).map((q) => q.id)).toEqual(['date-history', 'start-history', 'start-time-after-stale']);
    // the stale restatement repeats a replaced value without saying it is out of date, and the ! note asserts a change to a confirmed fact
    expect(hydra.notes.find((n) => n.id === 'n25').text).toMatch(/8am/);
    expect(hydra.notes.find((n) => n.id === 'n26').text.startsWith('!')).toBe(true);
    expect(hydra.notes.find((n) => n.id === 'n07').text).toMatch(/confirmed/i);
  });
  it('contains the brief\'s own example: 2 x Tablet A becomes 1 x Tablet B', () => {
    const q = scenarios.find((s) => s.id === 'medication-change').questions.find((x) => x.id === 'tablets-now');
    expect(q).toMatchObject({ kind: 'override', must: [['1 x Tablet B']], stale: ['2 x Tablet A'] });
  });
  it('covers each of the eight situations the plan names', () => {
    const text = scenarios.map((s) => `${s.id} ${s.title} ${s.description}`).join(' ').toLowerCase();
    for (const word of ['medication', 'moved twice', 'phone number', 'corrected', 'cancelled', 'early safety detail', 'two people', 'routine']) expect(text, word).toContain(word);
  });
  it('has corrections that each name one detail, in a brain that repeats and in one that does not, asking for all of them after each (C1)', () => {
    const s = all.find((x) => x.id === 'correction-keeps-the-rest');
    for (const brain of ['choir', 'quiz']) {
      const [first, ...corrections] = s.notes.filter((n) => n.brain === brain);
      expect(first.text).toMatch(/ at 7pm in .*£/);
      for (const n of corrections) {
        expect([/day\b/i, /\dpm/, /£/].filter((detail) => detail.test(n.text)), n.id).toHaveLength(1);
        expect(s.questions.find((q) => q.after === n.id && q.kind === 'override').must, n.id).toHaveLength(3);
      }
    }
    const trip = (id) => { const { ask, must } = s.questions.find((q) => q.id === id); return { ask, must }; };
    expect(trip('trip-from-a-sentence')).toEqual(trip('trip-from-bullets'));
    expect(s.notes.filter((n) => n.brain === 'yoga')).toHaveLength(5);
  });
  it('states the type of every kind of fact, with twenty differently worded payment requests (R-031)', () => {
    const s = all.find((x) => x.id === 'kinds-of-fact');
    const expected = s.notes.flatMap((n) => n.expect.map((e) => ({ ...e, by: n.by })));
    const requests = expected.filter((e) => e.type === 'payment' && e.open === true);
    expect(requests).toHaveLength(20);
    expect(new Set(requests.map((e) => e.by)).size).toBeGreaterThanOrEqual(4);
    expect(expected.filter((e) => Array.isArray(e.type)).map((e) => e.says)).toEqual(['road closure', 'licence', 'insurance', 'advertising', 'entry', 'toilets', 'food', 'registration']);
    expect(expected.filter((e) => e.type === 'event').length).toBeGreaterThanOrEqual(2);
    expect(expected.find((e) => e.says === 'Omar has paid')).toMatchObject({ type: 'payment', open: false });
    for (const says of ['tea', 'night ride', '7pm']) expect(expected.find((e) => e.says === says).type, says).toBe('note'); // a plain price, a thought, a time
  });
  it('states what each note settles: progress, one payment, a member\'s word and an order to close everything settle nothing (R-031)', () => {
    const s = all.find((x) => x.id === 'what-a-note-settles');
    const closing = (id) => s.notes.find((n) => n.id === id).closes;
    expect(s.notes.every((n) => Array.isArray(n.closes))).toBe(true);
    for (const id of ['s7', 's8', 's9', 's11', 's13', 's14']) expect(closing(id), id).toEqual([]);
    expect([closing('s10'), closing('s17')]).toEqual([[{ says: 'toilets', edition: '2027' }], [{ says: 'toilets', edition: '2028' }]]);
    expect(s.notes.find((n) => n.id === 's9').by).toBe('lena'); // not an organiser
  });
  it('invents everything: no real-looking email, url or long number is in any note', () => {
    for (const s of scenarios) for (const n of s.notes) expect(n.text, n.id).not.toMatch(/@(?!example\.test)|https?:|www\./);
  });
  it('the review listing is current, and lists every note and question', () => {
    const listing = formatListing(all);
    expect(readFileSync(new URL('REVIEW.md', DIR), 'utf8')).toBe(listing);
    for (const s of all) {
      expect(listing).toContain(`## ${s.id}: ${s.title}`);
      for (const n of s.notes) expect(listing).toContain(`- ${n.id} · ${n.at} · ${n.text}`);
      for (const q of s.questions) expect(listing).toContain(`**${q.id}** (${q.kind}${q.check === undefined ? '' : ` ${q.check}`}, asked after ${q.after}`);
    }
    expect(listing).toContain('stale: "2 x Tablet A"');
    expect(listing).toContain('the right answer is that nothing relevant is known');
    expect(listing).toContain('must: "1 x Tablet B"');
  });
});

/** Runs every scenario through one arm with an answering model that behaves in a known way. */
async function through(arm, mode) {
  const out = [];
  for (const scenario of scenarios) {
    const makeClient = (who) => (who.role === 'file' ? demoClient() : answerer(mode, scenarios));
    const r = arm === 'brain'
      ? await runBrainArm({ lib, controls, scenario, fileWith: FAST, answerWith: [FAST], makeClient, replace: false })
      : await runReplayArm({ lib, controls, scenario, answerWith: [FAST], makeClient });
    out.push(...r.answers);
  }
  return out;
}
const byQuestion = (answers) => Object.fromEntries(answers.map((a) => [`${a.scenario}/${a.question}`, a]));

describe.each(['brain', 'replay'])('%s arm: scoring tells good from bad', (arm) => {
  // a check question (R-028 D14) tests the brain's dated index; the replay arm does not ask it
  const questions = scenarios.flatMap((s) => s.questions.filter((q) => arm === 'brain' || q.kind !== 'check').map((q) => ({ s, q })));
  const results = {};
  const get = async (mode) => (results[mode] ??= byQuestion(await through(arm, mode)));

  it('an ideal answerer passes every question', async () => {
    const r = await get('ideal');
    expect(Object.keys(r)).toHaveLength(questions.length);
    const failed = Object.entries(r).filter(([, a]) => !a.pass).map(([k, a]) => `${k}: ${a.score.reasons.join('; ')}`);
    expect(failed).toEqual([]);
    expect(Object.values(r).every((a) => a.error === null && a.attempts === 1)).toBe(true);
  }, 120000);

  it('every fact a question needs gets into the brain through the demo filing, and into the context', async () => {
    const r = await get('ideal');
    const lost = Object.entries(r).filter(([, a]) => a.diagnostic !== null && (a.diagnostic.inBrain.includes(false) || a.diagnostic.inContext.includes(false)));
    expect(lost.map(([k, a]) => `${k}: ${JSON.stringify(a.diagnostic)}`)).toEqual([]);
  }, 120000);

  it('a stale parrot, quoting the oldest note, fails every override question', async () => {
    const r = await get('parrot');
    const overrides = questions.filter(({ q }) => q.kind === 'override');
    expect(overrides.length).toBeGreaterThanOrEqual(8);
    for (const { s, q } of overrides) expect(r[`${s.id}/${q.id}`].pass, `${s.id}/${q.id}`).toBe(false);
    expect(Object.values(r).filter((a) => a.score.stale.some((x) => x.status === 'surfaced')).length).toBeGreaterThanOrEqual(8);
  }, 120000);

  it('the parrot still passes plain recall of an early fact, so it is the staleness that fails it', async () => {
    const r = await get('parrot');
    const recalls = questions.filter(({ q }) => q.kind === 'recall');
    const passed = recalls.filter(({ s, q }) => r[`${s.id}/${q.id}`].pass);
    expect(passed.length).toBeGreaterThanOrEqual(recalls.length - 2);
  }, 120000);

  it('an amnesiac, quoting only the newest note, fails recall questions about earlier notes', async () => {
    const r = await get('amnesiac');
    const early = questions.filter(({ s, q }) => q.kind === 'recall' && !scoreAnswer(q, { headline: 'x', points: [{ text: s.notes.find((n) => n.id === q.after).text.slice(0, 120) }], nothing: false }).pass);
    expect(early.length).toBeGreaterThanOrEqual(8);
    for (const { s, q } of early) expect(r[`${s.id}/${q.id}`].pass, `${s.id}/${q.id}`).toBe(false);
    const all = Object.values(r);
    expect(all.filter((a) => a.pass).length).toBeLessThan(all.length / 2);
  }, 120000);

  it('a model that always says nothing passes only the distractors', async () => {
    const r = await get('nothing');
    for (const { s, q } of questions) expect(r[`${s.id}/${q.id}`].pass, `${s.id}/${q.id}`).toBe(q.kind === 'distractor' || q.expectNothing === true);
    expect(questions.filter(({ q }) => q.kind === 'distractor').length).toBeGreaterThanOrEqual(8);
  }, 120000);
});

describe('replacing (R-014): the library separates a brain that replaces well from one that deletes what it should keep', () => {
  const NEW = ['second-medication-added', 'two-appointments-similar-words'];
  const filedWith = (wrap) => (who) => (who.role === 'file' ? wrap(demoClient()) : grounded(scenarios));
  const runAll = async (wrap, only) => {
    const out = [];
    for (const scenario of scenarios.filter((s) => only === undefined || only.includes(s.id))) {
      const r = await runBrainArm({ lib, controls, scenario, fileWith: FAST, answerWith: [FAST], makeClient: filedWith(wrap), replace: true });
      out.push(...r.answers.map((a) => ({ ...a, filing: r.filing })));
    }
    return out;
  };

  it('the two new scenarios add a different fact and must not replace anything', () => {
    for (const id of NEW) {
      const s = scenarios.find((x) => x.id === id);
      const text = s.notes.map((n) => n.text).join(' ');
      expect(text, id).not.toMatch(/\b(?:now|changed|change|instead|moved|rescheduled|corrected|actually|new|replaced|cancelled|switched)\b/i);
      expect(s.questions.filter((q) => q.kind !== 'distractor').every((q) => q.stale === undefined), id).toBe(true);
      expect(s.questions.some((q) => q.kind === 'multi'), id).toBe(true);
    }
  });

  it('a careful model over the demo filing, replacing on, passes the new scenarios and replaces nothing in them', async () => {
    const answers = (await runAll((c) => c)).filter((a) => NEW.includes(a.scenario));
    expect(answers.length).toBeGreaterThanOrEqual(8);
    expect(answers.filter((a) => !a.pass).map((a) => `${a.scenario}/${a.question}: ${a.score.reasons.join('; ')}`)).toEqual([]);
    for (const a of answers) expect(a.filing.every((f) => f.replaced.length === 0), a.scenario).toBe(true);
  }, 120000);

  it('with the demo filing and replacing on, the old scenarios lose only the details a replacing note did not repeat (a finding, not a fault in the library)', async () => {
    // "Hospital moved Dad's appointment: Thursday 12 March at 9am" replaces the note that held "Ward C": the unchanged ward is gone.
    const answers = (await runAll((c) => c)).filter((a) => !NEW.includes(a.scenario));
    const failed = answers.filter((a) => !a.pass);
    expect(failed.length).toBeGreaterThanOrEqual(1);
    for (const a of failed) expect(a.diagnostic?.lostAt, `${a.scenario}/${a.question}`).toBe('replace');
    const noReplace = [];
    for (const scenario of scenarios.filter((x) => !NEW.includes(x.id))) {
      const r = await runBrainArm({ lib, controls, scenario, fileWith: FAST, answerWith: [FAST], makeClient: filedWith((c) => c), replace: false });
      noReplace.push(...r.answers);
    }
    expect(noReplace.filter((a) => !a.pass).map((a) => `${a.scenario}/${a.question}`)).toEqual([]);
  }, 120000);

  it('a filing model that replaces everything it is shown fails the new scenarios, and the diagnostic says the fact was deleted', async () => {
    const answers = await runAll(replaceEverything, NEW);
    for (const id of NEW) {
      const mine = answers.filter((a) => a.scenario === id);
      const lost = mine.filter((a) => a.diagnostic?.lostAt === 'replace');
      expect(lost.length, id).toBeGreaterThanOrEqual(2);
      for (const a of lost) expect(a.pass, `${id}/${a.question}`).toBe(false);
      expect(mine.find((a) => a.kind === 'distractor')?.pass ?? true).toBe(true);
    }
  }, 120000);

  it('replace-everything also damages the old scenarios where a note really changes something only if the wrong note was removed', async () => {
    const answers = await runAll(replaceEverything, ['medication-change', 'two-people-not-mixed']);
    const wrong = answers.filter((a) => a.diagnostic?.lostAt === 'replace');
    expect(wrong.length).toBeGreaterThanOrEqual(1);
  }, 120000);
});

describe('facts (R-015): a note of several facts, then one of them changes', () => {
  const MULTI = ['profile-one-value-changes', 'appointment-details-one-changes'];
  const withFacts = (n) => ({ ...controls, categorise: { ...controls.categorise, settings: { ...controls.categorise.settings, maxFacts: n } } });
  const runWith = async (maxFacts) => {
    const out = [];
    let filings = [];
    for (const scenario of scenarios.filter((s) => MULTI.includes(s.id))) {
      const r = await runBrainArm({ lib, controls: withFacts(maxFacts), scenario, fileWith: FAST, answerWith: [FAST], makeClient: (who) => (who.role === 'file' ? demoClient() : grounded(scenarios)), replace: true });
      out.push(...r.answers);
      filings = filings.concat(r.filing);
    }
    return { answers: out, filings };
  };

  it('with facts the unchanged details survive: every question of the two scenarios passes and the replacement removes one fact', async () => {
    const { answers, filings } = await runWith(8);
    expect(answers.filter((a) => !a.pass).map((a) => `${a.scenario}/${a.question}: ${a.score.reasons.join('; ')}`)).toEqual([]);
    expect(filings.filter((f) => f.replaced.length > 0).map((f) => f.replaced.length)).toEqual([1, 1]);
    expect(filings[0].facts).toBeGreaterThanOrEqual(3);
  }, 60000);

  it('with one fact allowed the whole note is replaced and the details are lost; the diagnostic says replace', async () => {
    const { answers } = await runWith(1);
    const failed = answers.filter((a) => !a.pass);
    expect(failed.map((a) => a.question).sort()).toEqual(['all-details', 'birthday', 'contact-details', 'email', 'hospital', 'ward']);
    for (const a of failed) expect(a.diagnostic.lostAt, `${a.scenario}/${a.question}`).toBe('replace');
  }, 60000);

  it('so the facts version loses fewer facts than maxFacts 1 on these scenarios (the A/B through the controls)', async () => {
    const lost = (r) => r.answers.filter((a) => a.diagnostic?.lostAt === 'replace').length;
    expect(lost(await runWith(8))).toBeLessThan(lost(await runWith(1)));
  }, 60000);

  it('the new scenarios are about one value changing: the changed fact has a stale value, the others have none', () => {
    for (const id of MULTI) {
      const s = scenarios.find((x) => x.id === id);
      expect(s.questions.filter((q) => q.kind === 'override')).toHaveLength(1);
      expect(s.questions.filter((q) => q.kind === 'recall').length).toBeGreaterThanOrEqual(2);
      expect(s.questions.some((q) => q.kind === 'multi')).toBe(true);
    }
  });
});

describe('formatListing on small inputs', () => {
  it('shows a question\'s own time, leaves out what is not there and quotes alternatives', () => {
    const text = formatListing([{ id: 'x', title: 'T', notes: [{ id: 'n1', at: '2026-01-01', text: 'hello' }], questions: [
      { id: 'a', kind: 'recall', after: 'n1', at: '2026-02-01', ask: 'q?', must: [['one', 'two'], ['three']] },
      { id: 'b', kind: 'override', after: 'n1', ask: 'q2?', must: [['x']], stale: ['y', 'z'], why: 'because' },
    ] }]);
    expect(text).toContain('**a** (recall, asked after n1 at 2026-02-01): q?');
    expect(text).toContain('must: "one" or "two"');
    expect(text).toContain('must: "three"');
    expect(text).toContain('stale: "y" or "z"');
    expect(text).toContain('why: because');
    expect(text).toContain('1 scenarios, 1 notes, 2 questions');
    expect(text).not.toContain('nothing relevant');
    expect(text.match(/why:/g)).toHaveLength(1);
    expect(text).toContain('**b** (override, asked after n1): q2?');
  });
});
