import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runBrainArm } from './brain-arm.mjs';
import { controls, demoClient, lib } from './lib.test-util.mjs';
import { fillerCheck } from './pad.mjs';
import { timeOf } from './scenario.mjs';
import { CONFUSABLE_SHARE, MAX_SEED_FACTS, SEED_LEAD_MS, seedFacts, writeSeedFacts } from './seed-facts.mjs';

const library = readdirSync(new URL('./scenarios/', import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(`./scenarios/${f}`, import.meta.url), 'utf8')));
const hydra = library.find((s) => s.id === 'group-event-plans-change');
const small = {
  id: 'meds', title: 't', description: 'd',
  notes: [
    { id: 'n1', at: '2026-01-05', text: 'GP prescribed Mum 2 x Tablet A a day for her blood pressure.' },
    { id: 'n2', at: '2026-02-12T14:30', text: 'Dentist appointment is on Friday at 9.' },
    { id: 'n3', at: '2026-03-02T10:30Z', text: 'After the check-up Mum now takes 1 x Tablet B a day.' },
  ],
  questions: [
    { id: 'q-early', kind: 'recall', after: 'n2', ask: 'What did the GP prescribe?', must: [['Tablet A']] },
    { id: 'q-now', kind: 'override', after: 'n3', ask: 'What tablets does Mum take?', must: [['1 x Tablet B']], stale: ['2 x Tablet A'] },
    { id: 'q-none', kind: 'distractor', after: 'n3', ask: 'When is the optician booked?', expectNothing: true },
  ],
};
const FAST = { label: 'fast', choice: { tier: 'fast' } };
const textOf = (f) => [f.title, f.summary, f.key, ...f.categories.map((c) => c.name)].join(' ');

describe('seedFacts', () => {
  it('is deterministic for the same scenario, count and seed, and differs with the seed', () => {
    expect(seedFacts(hydra, 300, 4)).toEqual(seedFacts(hydra, 300, 4));
    expect(seedFacts(hydra, 300, 4)).not.toEqual(seedFacts(hydra, 300, 5));
    expect(seedFacts(hydra, 0, 4)).toEqual([]);
  });

  it('makes distinct facts, oldest first, between the lead time before the first note and the last note', () => {
    const facts = seedFacts(small, 500, 1);
    expect(facts).toHaveLength(500);
    expect(new Set(facts.map((f) => f.summary)).size).toBe(500);
    expect(facts.map((f) => f.at)).toEqual([...facts.map((f) => f.at)].sort((a, b) => a - b));
    const first = timeOf(small.notes[0].at);
    const last = timeOf(small.notes.at(-1).at);
    expect(facts.every((f) => f.at >= first - SEED_LEAD_MS && f.at < last)).toBe(true);
    // some before the first note, some between the notes
    expect(facts.some((f) => f.at < first)).toBe(true);
    expect(facts.some((f) => f.at > first)).toBe(true);
  });

  it('gives every fact a title, a summary, a key and one to three distinct categories', () => {
    for (const f of seedFacts(hydra, 400, 2)) {
      expect(f.title).toMatch(/\S+: \S+/);
      expect(f.summary.length).toBeGreaterThan(5);
      expect(f.key).toMatch(/^[^A-Z]+ \/ [^A-Z]+$/);
      expect(f.categories.length).toBeGreaterThanOrEqual(1);
      expect(f.categories.length).toBeLessThanOrEqual(3);
      expect(new Set(f.categories.map((c) => c.id)).size).toBe(f.categories.length);
      for (const c of f.categories) expect(c.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it('makes at least a quarter confusable (D21)', () => {
    const facts = seedFacts(hydra, 1000, 1);
    const share = facts.filter((f) => f.kind === 'confusable').length / facts.length;
    expect(CONFUSABLE_SHARE).toBeGreaterThanOrEqual(0.25);
    expect(share).toBeGreaterThanOrEqual(0.25);
  });

  it('never holds a must or stale phrase or a distractor word of the scenario, for every scenario in the library', () => {
    for (const scenario of library) {
      const safe = fillerCheck(scenario);
      const unsafe = seedFacts(scenario, 2000, 1).filter((f) => !safe(textOf(f)));
      expect(unsafe.map((f) => f.summary), scenario.id).toEqual([]);
    }
  }, 60_000);

  it('dates the event, appointment and bill facts (R-028 D14): a real day, a bill due, a day with no year on or after the fact\'s time', () => {
    const facts = seedFacts(small, 2000, 1);
    const dated = facts.filter((f) => f.when !== undefined);
    expect(dated.length).toBeGreaterThan(100);
    for (const f of dated) {
      expect(f.when).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const [y, m, d] = f.when.split('-').map(Number);
      expect(new Date(Date.UTC(y, m - 1, d)).getUTCDate()).toBe(d);
      if (f.key.endsWith(' bill')) expect(f.due).toBe(true);
      else expect(f.due).toBeUndefined();
      if (f.key.endsWith(' / appointment') || f.key.endsWith(' bill')) expect(Date.UTC(y, m - 1, d)).toBeGreaterThanOrEqual(Date.UTC(new Date(f.at).getUTCFullYear(), new Date(f.at).getUTCMonth(), new Date(f.at).getUTCDate()));
    }
    expect(dated.some((f) => f.due === true)).toBe(true);
    expect(facts.filter((f) => f.kind === 'everyday').every((f) => f.when === undefined)).toBe(true);
  });

  it('reaches 10,000 for the Hydra scenario', () => {
    const facts = seedFacts(hydra, 10_000, 1);
    expect(facts).toHaveLength(10_000);
    const safe = fillerCheck(hydra);
    expect(facts.every((f) => safe(textOf(f)))).toBe(true);
  }, 60_000);

  it('refuses a bad count or seed', () => {
    expect(() => seedFacts(small, -1)).toThrow(RangeError);
    expect(() => seedFacts(small, 1.5)).toThrow(RangeError);
    expect(() => seedFacts(small, MAX_SEED_FACTS + 1)).toThrow(RangeError);
    expect(() => seedFacts(small, 10, 1.5)).toThrow(RangeError);
  });
});

describe('writeSeedFacts', () => {
  const read = async (adapter, graphId) => {
    const r = await lib.query(adapter, { version: 1, graphId, from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000 } });
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  };

  it('writes each fact as a current item with its data and links, ids in time order, and makes missing categories with their names', async () => {
    const adapter = lib.createMemoryAdapter();
    await lib.write(adapter, { version: 1, kind: 'mutation', graphId: 'g', createIfMissing: true, ops: [{ op: 'upsertNode', partition: 'category', id: 'events', data: { name: 'Our events', note: 'kept' } }] });
    const facts = seedFacts(small, 250, 3);
    await writeSeedFacts(lib, adapter, 'g', facts);
    const out = await read(adapter, 'g');
    const items = out.nodes.filter((n) => n.partition === 'item');
    expect(items).toHaveLength(250);
    // ids sort in creation order, as the product's do, so the item order is the facts' time order
    expect(items.map((n) => n.data.summary)).toEqual(facts.map((f) => f.summary));
    // a dated fact also carries its date (R-028 D14), and a bill is due
    expect(items.every((n, k) => Object.keys(n.data).sort().join() === ['key', 'summary', 'title', ...(facts[k].when === undefined ? [] : ['when']), ...(facts[k].due === true ? ['due'] : [])].sort().join() && n.id.startsWith('note-'))).toBe(true);
    expect(items.every((n, k) => n.data.when === facts[k].when)).toBe(true);
    // each fact's own categories, and a dated fact's month (R-028 D7, through the product's withMonthLinks)
    expect(out.edges).toHaveLength(facts.reduce((n, f) => n + f.categories.length + (f.when === undefined ? 0 : 1), 0));
    for (const [k, f] of facts.entries()) if (f.when !== undefined) expect(out.edges).toContainEqual(expect.objectContaining({ item: items[k].id, category: `when-${f.when.slice(0, 7)}` }));
    const categories = new Map(out.nodes.filter((n) => n.partition === 'category').map((n) => [n.id, n.data]));
    // a category the graph already held keeps its data; a new one gets its name
    expect(categories.get('events')).toEqual({ name: 'Our events', note: 'kept' });
    expect(categories.get('shopping')).toEqual({ name: 'Shopping' });
    expect([...categories.keys()].filter((id) => id.startsWith('when-')).every((id) => /^when-\d{4}-\d{2}$/.test(id))).toBe(true);
  });
});

describe('the brain arm with seeded facts (demo model)', () => {
  it('writes every seeded fact, each before the first note dated after it, and still files and asks the scenario', async () => {
    const facts = seedFacts(small, 500, 1);
    const seen = [];
    const r = await runBrainArm({
      lib, controls, scenario: small, fileWith: FAST, answerWith: [FAST], makeClient: () => demoClient(), seedFacts: facts,
      onEvent: (e) => {
        if (e.type === 'note') seen.push({ note: e.note.id, items: e.graph.info.itemCount });
      },
    });
    expect(r.seeded).toBe(500);
    expect(r.aborted).toBe(false);
    expect(r.filing.every((f) => f.ok)).toBe(true);
    // before each note, exactly the seeded facts dated before it are in the brain (plus the facts the earlier notes made)
    let filed = 0;
    for (const [k, step] of seen.entries()) {
      // a note's new facts are added; the facts it replaced stay in the graph as earlier versions (R-027 D9)
      filed += r.filing[k].facts;
      const due = facts.filter((f) => f.at < timeOf(small.notes[k].at)).length;
      expect(step.items, step.note).toBe(due + filed);
    }
    expect(r.answers).toHaveLength(3);
    // the brain is far bigger than the context now, so some entries were left out
    expect(r.answers.some((a) => a.entriesLeftOut > 0)).toBe(true);
  });

  it('with no seeded facts it behaves as before', async () => {
    const r = await runBrainArm({ lib, controls, scenario: small, fileWith: FAST, answerWith: [FAST], makeClient: () => demoClient() });
    expect(r.seeded).toBe(0);
    expect(r.answers.every((a) => a.entriesLeftOut === 0)).toBe(true);
  });
});
