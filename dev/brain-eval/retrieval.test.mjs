import { describe, expect, it } from 'vitest';
import * as anthropic from '../../src/llm/anthropic/index.ts';
import { DEFAULT_TIERS } from '../../src/llm/index.ts';
import { parseArgs } from './args.mjs';
import { NO_ANSWER, runBrainArm } from './brain-arm.mjs';
import { main, statusLimitsOf } from './cli.mjs';
import { controls, demoClient, lib } from './lib.test-util.mjs';
import { formatReport, retrievalCounts, summarise } from './report.mjs';
import { rescoreRun } from './rescore.mjs';
import { seedFacts } from './seed-facts.mjs';

const FAST = { label: 'fast', choice: { tier: 'fast' } };
const scenario = {
  id: 'meds', title: 't', description: 'd',
  notes: [
    { id: 'n1', at: '2026-01-05', text: 'GP prescribed Mum 2 x Tablet A a day for her blood pressure.' },
    { id: 'n2', at: '2026-02-12T14:30', text: 'Dentist appointment is on Friday at 9.' },
    { id: 'n3', at: '2026-03-02T10:30Z', text: 'After the check-up Mum now takes 1 x Tablet B a day.' },
  ],
  questions: [
    { id: 'q-early', kind: 'recall', after: 'n1', ask: 'What did the GP prescribe?', must: [['Tablet A']] },
    { id: 'q-now', kind: 'override', after: 'n3', ask: 'What tablets does Mum take?', must: [['1 x Tablet B']], stale: ['2 x Tablet A'] },
    { id: 'q-none', kind: 'distractor', after: 'n3', ask: 'When is the optician booked?', expectNothing: true },
  ],
};

describe('check questions in the brain arm (R-028 D14)', () => {
  const dated = {
    ...scenario,
    questions: [
      ...scenario.questions,
      { id: 'c-pulse', kind: 'check', check: 'pulse', after: 'n3', at: '2026-03-02T12:00Z', ask: 'Pulse, 2 March', must: [['Tablet B']], mustNot: ['Dentist'] },
    ],
  };
  it('asks the real check with no text, and the diagnostic says which facts outside the window reached the context', async () => {
    const sent = [];
    const makeClient = (who) => (who.role === 'file' ? demoClient() : { complete: async (req) => (sent.push(req), demoClient().complete(req)) });
    const r = await runBrainArm({ lib, controls, scenario: dated, fileWith: FAST, answerWith: [NO_ANSWER], makeClient });
    const check = r.answers.find((a) => a.question === 'c-pulse');
    expect(check.kind).toBe('check');
    expect(check.diagnostic.inContext).toEqual([true]);
    // before R-028 a check reads the newest facts, so the undated dentist note reaches it: a leak, which check recall counts as a miss
    expect(check.diagnostic.leaked).toEqual(['Dentist']);
    expect(retrievalCounts([check])).toMatchObject({ n: 1, retrieved: 0 });
    expect(formatReport({ results: r.answers, filing: r.filing, meta: { mode: 'demo', repeat: 1 } })).toContain('Checks whose context held a fact outside their window (1)');
  });
});

describe('the context budgets in the brain arm (B4)', () => {
  const dated = {
    ...scenario,
    questions: [...scenario.questions, { id: 'c-pulse', kind: 'check', check: 'pulse', after: 'n3', at: '2026-03-02T12:00Z', ask: 'Pulse, 2 March', must: [['Tablet B']] }],
  };
  const answers = async (statusLimits) => {
    const r = await runBrainArm({ lib, controls, scenario: dated, fileWith: FAST, answerWith: [NO_ANSWER], makeClient: () => demoClient(), ...(statusLimits === undefined ? {} : { statusLimits }) });
    return Object.fromEntries(r.answers.map((a) => [a.question, a]));
  };

  it('records the size of each context sent, in characters of the entries block', async () => {
    const a = await answers();
    for (const id of ['q-now', 'c-pulse']) expect(a[id].contextChars).toBeGreaterThan(50);
  });

  it('the check budget cuts a check only, the question budget a question only', async () => {
    const all = await answers();
    // a budget that holds one fact of the three: a budget that holds none asks no model, so there is no context to measure
    const one = Math.ceil(all['q-now'].contextChars / 2);
    const checkCut = await answers({ maxCheckChars: one });
    expect(checkCut['c-pulse'].contextChars).toBeGreaterThan(0);
    expect(checkCut['c-pulse'].contextChars).toBeLessThan(all['c-pulse'].contextChars);
    expect(checkCut['q-now'].contextChars).toBe(all['q-now'].contextChars);
    const questionCut = await answers({ maxTotalChars: one });
    expect(questionCut['q-now'].contextChars).toBeGreaterThan(0);
    expect(questionCut['q-now'].contextChars).toBeLessThan(all['q-now'].contextChars);
    expect(questionCut['c-pulse'].contextChars).toBe(all['c-pulse'].contextChars);
  });

  it('the report gives the size of the contexts, questions and checks apart, and names the budgets', async () => {
    const a = await answers();
    const text = formatReport({ results: Object.values(a), filing: [], meta: { mode: 'demo', repeat: 1, contextChars: 60_000, checkChars: null } });
    expect(text).toContain('Size of the context sent');
    expect(text).toMatch(/question\s+3\s+\d+/);
    expect(text).toMatch(/check\s+1\s+\d+/);
    expect(text).toContain("context budgets: 60000 characters for a question, the product's for a check");
    expect(formatReport({ results: Object.values(a), filing: [], meta: { mode: 'demo', repeat: 1 } })).not.toContain('context budgets');
  });

  it('the command passes the budgets to the product and records them in the results', async () => {
    const parsed = parseArgs(['--context-chars', '5000', '--check-chars', '7000']);
    expect(statusLimitsOf(parsed.value)).toEqual({ maxTotalChars: 5000, maxCheckChars: 7000 });
    expect(statusLimitsOf(parseArgs([]).value)).toEqual({});
  });
});

describe('--answer-with none in the brain arm (R-027 D23)', () => {
  it('builds every context, calls no answer model, and records the context check without a score', async () => {
    let answerCalls = 0;
    const contexts = [];
    const r = await runBrainArm({
      lib, controls, scenario, fileWith: FAST, answerWith: [NO_ANSWER],
      makeClient: ({ role }) => (role === 'answer' ? (answerCalls++, demoClient()) : demoClient()),
      onEvent: (e) => e.type === 'answer' && contexts.push(e.context),
    });
    expect(answerCalls).toBe(0);
    expect(r.answers).toHaveLength(3);
    expect(r.answers.every((a) => a.noAnswer === true && a.pass === null && a.score === null && a.error === null && a.model === 'none')).toBe(true);
    expect(contexts.every((c) => c.length > 0)).toBe(true);
    const early = r.answers.find((a) => a.question === 'q-early');
    expect(early.diagnostic).toMatchObject({ inBrain: [true], inContext: [true], inAnswer: [], lostAt: null });
    expect(r.answers.find((a) => a.question === 'q-none').diagnostic).toBeNull();
  });

  it('with a big seeded brain, a fact left out of the context is a retrieval miss, said as lost at context', async () => {
    // an early fact in a brain of 3,000 seeded facts: newest-first leaves it out when the last question is asked
    const s = { ...scenario, questions: [{ id: 'q-late', kind: 'recall', after: 'n3', ask: 'What did the dentist say?', must: [['Friday']] }] };
    const r = await runBrainArm({ lib, controls, scenario: s, fileWith: FAST, answerWith: [NO_ANSWER], makeClient: () => demoClient(), seedFacts: seedFacts(s, 3000, 1), statusLimits: { maxTotalChars: 12_000 } }); // B3's budget, so the context overflows
    expect(r.answers[0].diagnostic).toMatchObject({ inBrain: [true], inContext: [false], lostAt: 'context' });
    expect(retrievalCounts(r.answers)).toEqual({ n: 1, retrieved: 0, rate: 0 });
  });
});

describe('retrieval recall in the summary and the report', () => {
  const brain = (question, inContext, extra = {}) => ({
    arm: 'brain', scenario: 's', question, kind: 'recall', model: 'fast', run: 1, pass: inContext.every(Boolean), error: null, tokens: { inputTokens: 1, outputTokens: 1 },
    score: { pass: inContext.every(Boolean), groups: inContext.map((met) => ({ met })), stale: [], nothing: false, reasons: [] }, answer: { headline: 'h', points: [], nothing: false },
    diagnostic: { inBrain: inContext.map(() => true), inContext, inAnswer: inContext, inRemoved: [], lostAt: inContext.every(Boolean) ? null : 'context' }, ...extra,
  });
  const unanswered = (question, inContext) => ({ ...brain(question, inContext), model: 'none', noAnswer: true, pass: null, score: null, answer: null, diagnostic: { inBrain: inContext.map(() => true), inContext, inAnswer: [], inRemoved: [], lostAt: inContext.every(Boolean) ? null : 'context' } });

  it('counts brain answers to fact questions whose context held every needed fact', () => {
    expect(retrievalCounts([brain('a', [true, true]), brain('b', [true, false]), { ...brain('c', [true]), arm: 'replay' }, { ...brain('d', [true]), diagnostic: null }])).toEqual({ n: 2, retrieved: 1, rate: 0.5 });
    expect(retrievalCounts([])).toEqual({ n: 0, retrieved: 0, rate: null });
    const s = summarise([brain('a', [true]), brain('b', [false])]);
    expect(s.cells['brain|fast'].retrieval).toEqual({ n: 2, retrieved: 1, rate: 0.5 });
  });

  it('the report shows retrieval recall by scenario and names each question that missed', () => {
    const text = formatReport({ results: [brain('a', [true]), brain('b', [false]), brain('b', [true], { run: 2 })], meta: { mode: 'demo', repeat: 2, controls: 'c' } });
    expect(text).toContain('Retrieval recall: answers whose context held every fact the question needs');
    expect(text).toMatch(/s\s+67% \(2\/3\)/);
    expect(text).toContain('s/b: 1 of 2');
  });

  it('a run with no answers shows retrieval only, with no pass tables', () => {
    const text = formatReport({ results: [unanswered('a', [true]), unanswered('b', [false])], filing: [{ ok: true }], meta: { mode: 'demo', repeat: 1, controls: 'c' } });
    expect(text).toContain('0 answers over 1 scenarios; 2 contexts built with no answer model (--answer-with none)');
    expect(text).toMatch(/all\s+50% \(1\/2\)/);
    expect(text).not.toContain('Pass rate and stale facts');
    expect(text).toContain('Filing: 1 of 1 notes filed');
    const s = summarise([unanswered('a', [true])]);
    expect(s.cells['brain|none']).toMatchObject({ n: 0, answered: 0, retrieval: { n: 1, retrieved: 1, rate: 1 } });
  });

  it('re-scoring keeps records that hold no answer as they are', () => {
    const saved = { kind: 'brain-eval', rulesVersion: 2, scenarios: [{ id: 's', hash: 'h', notes: 1, questions: [{ id: 'a', kind: 'recall' }] }], results: [unanswered('a', [true])] };
    const q = { id: 's', title: 't', notes: [{ id: 'n', at: '2026-01-01', text: 'x' }], questions: [{ id: 'a', kind: 'recall', after: 'n', ask: 'x?', must: [['x']] }] };
    const r = rescoreRun(saved, [q], () => saved.scenarios[0], { force: true });
    expect(r.ok).toBe(true);
    expect(r.value.results[0]).toEqual(saved.results[0]);
  });
});

describe('the option and the command', () => {
  it('none is accepted alone with the brain arm only', () => {
    expect(parseArgs(['--answer-with', 'none', '--arms', 'brain']).value.answerWith).toEqual(['none']);
    expect(parseArgs(['--answer-with', 'none,fast', '--arms', 'brain']).message).toBe('--answer-with none cannot be mixed with answering models');
    expect(parseArgs(['--answer-with', 'none']).message).toBe('--answer-with none needs --arms brain: replay has no context to score');
  });

  it('a real run with none plans no answer calls and says no question is asked', async () => {
    const out = [];
    const io = {
      argv: ['--arms', 'brain', '--answer-with', 'none'], env: { ANTHROPIC_API_KEY: 'sk-ant-api03-TEST-KEY-0000000000' }, defaultControls: controls, defaultScenarios: 'dir',
      lib: { ...lib, DEFAULT_TIERS, readAnthropicKey: anthropic.readAnthropicKey, createAnthropicClient: () => { throw new Error('no real client in tests'); } },
      stdout: (t) => out.push(t), stderr: () => {}, loadScenarios: async () => ({ ok: true, scenarios: [scenario] }), loadControls: async () => ({ ok: true, value: controls }), save: async () => 'x', now: () => 0,
    };
    expect(await main(io)).toBe(0);
    const text = out.join('');
    expect(text).toContain('Planned: about 3 real calls (3 filing, 0 brain answers, 0 replay answers)');
    expect(text).toContain('no answering model: each context is built and scored for retrieval, and no question is asked');
  });

  it('a demo run with none reports retrieval recall', async () => {
    const out = [];
    const io = {
      argv: ['--demo', '--arms', 'brain', '--answer-with', 'none', '--seed-facts', '0,3000', '--out', 'o'], env: {}, defaultControls: controls, defaultScenarios: 'dir',
      lib: { ...lib, DEFAULT_TIERS, readAnthropicKey: anthropic.readAnthropicKey, createAnthropicClient: () => { throw new Error('no real client in tests'); } },
      stdout: (t) => out.push(t), stderr: () => {}, loadScenarios: async () => ({ ok: true, scenarios: [scenario] }), loadControls: async () => ({ ok: true, value: controls }), save: async () => 'x', now: () => 0,
    };
    expect(await main(io)).toBe(0);
    const text = out.join('');
    expect(text).toContain('=== Effect of seeded facts on retrieval recall');
    expect(text).not.toContain('=== Effect of seeded facts on the pass rate');
  }, 30_000);
});
