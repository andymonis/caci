import { describe, expect, it } from 'vitest';
import * as anthropic from '../../src/llm/anthropic/index.ts';
import { DEFAULT_TIERS } from '../../src/llm/index.ts';
import { runBrainArm } from './brain-arm.mjs';
import { main, notesHashOf as hashOf } from './cli.mjs';
import { controls, demoClient, lib } from './lib.test-util.mjs';
import { runEval } from './runner.mjs';
import { applyDelta, checkSaved, emptyDelta, graphDelta, SAVED_KIND, SAVED_VERSION } from './saved-brain.mjs';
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
    { id: 'q-dentist', kind: 'recall', after: 'n2', ask: 'When is the dentist?', must: [['Friday']] },
    { id: 'q-now', kind: 'override', after: 'n3', ask: 'What tablets does Mum take?', must: [['1 x Tablet B']], stale: ['2 x Tablet A'] },
  ],
};

const item = (id, data) => ({ partition: 'item', id, data });
const category = (id, data) => ({ partition: 'category', id, data });
const shot = (nodes, edges) => ({ items: nodes.filter((n) => n.partition === 'item'), categories: nodes.filter((n) => n.partition === 'category'), edges });

async function graphOf(adapter, graphId) {
  const r = await lib.query(adapter, { version: 1, graphId, from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000 } });
  if (!r.ok) throw new Error(r.error.message);
  return { nodes: r.value.nodes, edges: r.value.edges };
}

describe('graphDelta and applyDelta', () => {
  it('finds nodes made, changed and removed, and edges made, changed and removed, in a fixed order', () => {
    const before = shot([item('a', { t: 1 }), item('b', { t: 1 }), category('c', { name: 'C' }), category('d')], [{ item: 'a', category: 'c', weight: 1 }, { item: 'b', category: 'c', weight: 1 }, { item: 'a', category: 'd', weight: 1 }]);
    const after = shot([item('a', { t: 2 }), item('e', { t: 1 }), category('c', { name: 'C' }), category('d')], [{ item: 'a', category: 'c', weight: 0.5 }, { item: 'e', category: 'd', weight: 1 }]);
    expect(graphDelta(before, after)).toEqual({
      upsert: [{ partition: 'item', id: 'a', data: { t: 2 } }, { partition: 'item', id: 'e', data: { t: 1 } }],
      remove: [{ partition: 'item', id: 'b' }],
      link: [{ item: 'a', category: 'c', weight: 0.5 }, { item: 'e', category: 'd', weight: 1 }],
      // b's edge goes with b; only a's edge to d is unlinked
      unlink: [{ item: 'a', category: 'd' }],
    });
    expect(emptyDelta(graphDelta(after, after))).toBe(true);
  });

  it('applying the deltas of a sequence of snapshots rebuilds the last one exactly', async () => {
    const source = lib.createMemoryAdapter();
    await lib.write(source, { version: 1, kind: 'mutation', graphId: 'g', createIfMissing: true, ops: [{ op: 'upsertNode', partition: 'category', id: 'x', data: { name: 'X' } }] });
    const take = async () => {
      const g = await graphOf(source, 'g');
      return shot(g.nodes, g.edges);
    };
    const steps = [];
    let previous = shot([], []);
    const mutations = [
      [{ op: 'upsertNode', partition: 'item', id: 'n1', data: { title: 'one' } }, { op: 'link', item: 'n1', category: 'x' }],
      [{ op: 'upsertNode', partition: 'item', id: 'n2', data: { title: 'two' } }, { op: 'link', item: 'n2', category: 'y', ensureNodes: true }, { op: 'upsertNode', partition: 'item', id: 'n1', data: { title: 'one, changed' } }],
      [{ op: 'deleteNode', partition: 'item', id: 'n1' }, { op: 'unlink', item: 'n2', category: 'y' }, { op: 'link', item: 'n2', category: 'x', weight: 0.25 }],
    ];
    for (const ops of mutations) {
      await lib.write(source, { version: 1, kind: 'mutation', graphId: 'g', ops });
      const now = await take();
      steps.push(graphDelta(previous, now));
      previous = now;
    }
    const target = lib.createMemoryAdapter();
    await lib.write(target, { version: 1, kind: 'mutation', graphId: 'h', createIfMissing: true, ops: [] });
    for (const d of steps) await applyDelta(lib, target, 'h', d);
    expect(await graphOf(target, 'h')).toEqual(await graphOf(source, 'g'));
  });
});

describe('the brain arm saves and rebuilds a filed brain', () => {
  it('a rebuilt brain gives the same contexts and answers, and calls no filing model', async () => {
    const facts = seedFacts(scenario, 120, 2);
    const contexts = [];
    const first = await runBrainArm({ lib, controls, scenario, fileWith: FAST, answerWith: [FAST], makeClient: () => demoClient(), seedFacts: facts, record: true, onEvent: (e) => e.type === 'answer' && contexts.push(e.context) });
    expect(first.steps.map((s) => s.note)).toEqual(['n1', 'n2', 'n3']);
    let filingCalls = 0;
    const again = [];
    const second = await runBrainArm({
      lib, controls, scenario, fileWith: FAST, answerWith: [FAST], saved: { steps: first.steps, filing: first.filing },
      makeClient: ({ role }) => (role === 'file' ? { complete: async () => { filingCalls++; throw new Error('the filing model must not be called'); } } : demoClient()),
      onEvent: (e) => e.type === 'answer' && again.push(e.context),
    });
    expect(filingCalls).toBe(0);
    expect(again).toEqual(contexts);
    expect(second.answers.map((a) => [a.question, a.pass, a.answer])).toEqual(first.answers.map((a) => [a.question, a.pass, a.answer]));
    expect(second.answers.map((a) => a.diagnostic)).toEqual(first.answers.map((a) => a.diagnostic));
    expect(second.filing).toEqual(first.filing);
  });

  it('refuses a saved brain that does not follow the notes', async () => {
    const first = await runBrainArm({ lib, controls, scenario, fileWith: FAST, answerWith: [FAST], makeClient: () => demoClient(), record: true });
    const steps = first.steps.map((s, i) => (i === 1 ? { ...s, note: 'other' } : s));
    await expect(runBrainArm({ lib, controls, scenario, fileWith: FAST, answerWith: [FAST], makeClient: () => demoClient(), saved: { steps, filing: first.filing } })).rejects.toThrow('does not follow');
  });

  it('runEval returns the brains when recording and uses them when given', async () => {
    const recorded = await runEval({ lib, controls, scenarios: [scenario], arms: ['brain'], fileWith: FAST, answerWith: [FAST], repeat: 1, order: 'oldest-first', windowTokens: 150000, makeClient: () => demoClient(), seedSizes: [0, 50], record: true });
    expect(recorded.brains.map((b) => [b.scenario, b.pad, b.seedFacts, b.steps.length])).toEqual([['meds', 0, 0, 3], ['meds', 0, 50, 3]]);
    const saved = { kind: SAVED_KIND, version: SAVED_VERSION, seed: 1, entries: recorded.brains };
    const reused = await runEval({ lib, controls, scenarios: [scenario], arms: ['brain'], fileWith: FAST, answerWith: [FAST], repeat: 1, order: 'oldest-first', windowTokens: 150000, makeClient: () => demoClient(), seedSizes: [0, 50], saved });
    expect(reused.results.map((r) => [r.seedFacts, r.question, r.pass, r.entriesUsed])).toEqual(recorded.results.map((r) => [r.seedFacts, r.question, r.pass, r.entriesUsed]));
    expect(reused.brains).toBeUndefined();
  });
});

describe('checkSaved', () => {
  const describeIt = (s) => ({ id: s.id, hash: hashOf(s) });
  const entry = (over = {}) => ({ scenario: 'meds', pad: 0, seedFacts: 0, hash: hashOf(scenario), filing: [{}, {}, {}], steps: [{}, {}, {}], ...over });
  const file = (entries, over = {}) => ({ kind: SAVED_KIND, version: SAVED_VERSION, seed: 1, entries, ...over });
  const check = (saved, over = {}) => checkSaved(saved, { scenarios: [scenario], pads: [0], seedSizes: [0], seed: 1, describe: describeIt, ...over });

  it('accepts a file that fits the run', () => {
    expect(check(file([entry()]))).toEqual({ ok: true });
  });
  it('refuses another kind of file, another version or no entries', () => {
    expect(check({ kind: 'brain-eval' }).message).toContain('not a file of saved brains');
    expect(check(file([], { version: 9 })).message).toContain('version 9');
    expect(check(file(undefined)).message).toContain('no entries');
  });
  it('names every scenario and size that is missing, changed or incomplete, and a different seed', () => {
    const r = check(file([entry({ hash: 'old' }), entry({ seedFacts: 500, steps: [{}] })], { seed: 3 }), { seedSizes: [0, 500, 2000] });
    expect(r.ok).toBe(false);
    expect(r.message).toContain('filed with seed 3, this run uses seed 1');
    expect(r.message).toContain('meds (filler 0, seeded 0) has changed since its brain was saved');
    expect(r.message).toContain('meds (filler 0, seeded 500) is incomplete in the file');
    expect(r.message).toContain('meds (filler 0, seeded 2000) is not in the file');
  });
  it('a changed question keeps the saved brain usable; a changed note does not (R-028 D14)', () => {
    const asked = { ...scenario, questions: [...scenario.questions, { id: 'extra', kind: 'recall', after: scenario.notes[0].id, ask: 'x', must: [['y']] }] };
    expect(hashOf(asked)).toBe(hashOf(scenario));
    expect(hashOf({ ...scenario, notes: [{ ...scenario.notes[0], text: 'changed' }, ...scenario.notes.slice(1)] })).not.toBe(hashOf(scenario));
  });
  it('a different seed does not matter with no filler and no seeded facts', () => {
    expect(check(file([entry()], { seed: 3 }))).toEqual({ ok: true });
  });
});

describe('the command', () => {
  function harness(argv, files = {}) {
    const out = [];
    const err = [];
    const saved = [];
    const io = {
      argv, env: {}, defaultControls: controls, defaultScenarios: 'dir',
      lib: { ...lib, DEFAULT_TIERS, readAnthropicKey: anthropic.readAnthropicKey, createAnthropicClient: () => { throw new Error('no real client in tests'); } },
      stdout: (t) => out.push(t), stderr: (t) => err.push(t),
      loadScenarios: async () => ({ ok: true, scenarios: [scenario] }),
      loadControls: async () => ({ ok: true, value: controls }),
      readJson: async (path) => {
        if (!(path in files)) throw new Error('no such file');
        return files[path];
      },
      save: async (dir, name, json) => (saved.push({ dir, name, json }), `${dir}/${name}`),
      now: () => Date.UTC(2026, 11, 10, 12),
    };
    return { io, saved, text: () => out.join(''), errText: () => err.join('') };
  }

  it('--save-brain writes the brains to the named file, and --from-brain reuses them for the same answers', async () => {
    const first = harness(['--demo', '--arms', 'brain', '--repeat', '1', '--seed-facts', '0,40', '--save-brain', 'tmp/brains.json', '--out', 'o']);
    expect(await main(first.io)).toBe(0);
    const brains = first.saved.find((s) => s.name === 'brains.json');
    expect(brains.dir).toBe('tmp');
    expect(brains.json).toMatchObject({ kind: SAVED_KIND, version: SAVED_VERSION, seed: 1, fileWith: 'fast', mode: 'demo' });
    expect(brains.json.entries.map((e) => [e.scenario, e.seedFacts, e.hash])).toEqual([['meds', 0, hashOf(scenario)], ['meds', 40, hashOf(scenario)]]);
    expect(first.text()).toContain('Saved the filed brains: tmp/brains.json');
    const result = (h) => h.saved.find((s) => s.dir === 'o').json.results.map((r) => [r.seedFacts, r.question, r.pass, r.entriesUsed]);

    const second = harness(['--demo', '--arms', 'brain', '--repeat', '1', '--seed-facts', '0,40', '--from-brain', 'tmp/brains.json', '--out', 'o'], { 'tmp/brains.json': brains.json });
    expect(await main(second.io)).toBe(0);
    expect(result(second)).toEqual(result(first));
    expect(second.saved.some((s) => s.name === 'brains.json')).toBe(false);
  });

  it('a file that does not fit the run stops it before anything is sent', async () => {
    const h = harness(['--demo', '--arms', 'brain', '--seed-facts', '500', '--from-brain', 'b.json'], { 'b.json': { kind: SAVED_KIND, version: SAVED_VERSION, seed: 1, entries: [] } });
    expect(await main(h.io)).toBe(2);
    expect(h.errText()).toContain('meds (filler 0, seeded 500) is not in the file');
    expect(h.saved).toEqual([]);
  });

  it('an unreadable file stops it', async () => {
    const h = harness(['--demo', '--arms', 'brain', '--from-brain', 'missing.json']);
    expect(await main(h.io)).toBe(2);
    expect(h.errText()).toContain('Could not read missing.json');
  });

  it('a real run from saved brains plans no filing calls and says where the brains come from', async () => {
    const h = harness(['--arms', 'brain', '--repeat', '1', '--from-brain', 'b.json'], { 'b.json': { kind: SAVED_KIND, version: SAVED_VERSION, seed: 1, savedAt: '2026-12-10T12:00:00.000Z', fileWith: 'fast', entries: [{ scenario: 'meds', pad: 0, seedFacts: 0, hash: hashOf(scenario), filing: [{}, {}, {}], steps: [{}, {}, {}] }] } });
    h.io.env = { ANTHROPIC_API_KEY: 'sk-ant-api03-TEST-KEY-0000000000' };
    expect(await main(h.io)).toBe(0);
    expect(h.text()).toContain('Planned: about 3 real calls (0 filing, 3 brain answers, 0 replay answers)');
    expect(h.text()).toContain('Brains: rebuilt from b.json (filed 2026-12-10T12:00:00.000Z with fast); nothing is filed.');
  });
});
