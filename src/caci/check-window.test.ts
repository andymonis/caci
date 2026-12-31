import { describe, expect, it } from 'vitest';
import { withMonthLinks } from '../app/index.js';
import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';
import { query, write, type AdapterTx, type Mutation, type StorageAdapter } from '../graph_store/index.js';
import { WHOLE } from '../scopes/index.js';
import type { ResolvedScope } from '../scopes/index.js';
import { createStatusContext, type CheckWindow } from './status-context.js';
import { world } from './controller.test-util.js';

// A check reads its window through the month categories (R-028 D8, D9, D15; DF-06, DF-09).

const BASE = Date.UTC(2026, 11, 1);
/** An id like the product's: the time it was made, so id order is creation order. */
const idAt = (i: number) => `note-${(BASE + i * 60_000).toString(36).padStart(9, '0')}-00-aaaaaa`;
const scope = (graphId: string): ResolvedScope => ({ scope: { kind: 'personal' }, graphId, provenance: { kind: 'personal' }, ...WHOLE }) as unknown as ResolvedScope;
const NOW = Date.UTC(2027, 4, 20, 12);

interface Fact {
  readonly summary: string;
  readonly when?: string;
  readonly until?: string;
  readonly due?: true;
  readonly state?: 'superseded';
  readonly supersededBy?: number;
}

/** A brain of the given facts, in that order (the first is the oldest), each in "everyday" and, when dated, in its months. */
async function brain(facts: readonly Fact[], adapter: StorageAdapter = createMemoryAdapter()) {
  const ops: unknown[] = [{ op: 'upsertNode', partition: 'category', id: 'everyday', data: { name: 'Everyday' } }];
  facts.forEach((f, i) => {
    const { supersededBy, ...rest } = f;
    ops.push({ op: 'upsertNode', partition: 'item', id: idAt(i), data: { title: `Fact ${i}`, ...rest, ...(supersededBy === undefined ? {} : { supersededBy: idAt(supersededBy), supersededAt: BASE }) } });
    ops.push({ op: 'link', item: idAt(i), category: 'everyday' });
  });
  for (let at = 0; at < ops.length; at += 400) {
    const dated = withMonthLinks({ version: 1, kind: 'mutation', graphId: 'g', ops: ops.slice(at, at + 400) } as unknown as Mutation);
    const r = await write(adapter, { ...dated, createIfMissing: true } as never);
    if (!r.ok) throw new Error(r.error.message);
  }
  return adapter;
}

const texts = (r: { entries: ReadonlyArray<{ text: string }> }): string[] => r.entries.map((e) => e.text.split(';')[0] as string);
const WEEK: CheckWindow = { fromDay: '2027-05-20', toDay: '2027-05-26' };
const MONTH: CheckWindow = { fromDay: '2027-05-20', toDay: '2027-06-19' };
const YEAR: CheckWindow = { fromDay: '2027-05-20', toDay: '2028-05-19' };

async function read(adapter: StorageAdapter, window?: CheckWindow, lookup?: Parameters<ReturnType<typeof createStatusContext>['read']>[2], limits = {}) {
  const r = await createStatusContext(adapter, limits).read([scope('g')], NOW, lookup, undefined, window);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

describe('what a check reads (R-028 D8)', () => {
  const FACTS: Fact[] = [
    { summary: 'Rent due', when: '2027-05-01', due: true }, // overdue (due, before the window, within 90 days)
    { summary: 'Old bill', when: '2027-01-02', due: true }, // due but past the lookback
    { summary: 'Concert last week', when: '2027-05-14' }, // an event that has passed
    { summary: 'Ride in June', when: '2027-06-13' }, // in the month and the year, not the week
    { summary: 'Dentist', when: '2027-05-22' }, // in the week
    { summary: 'Holiday', when: '2027-08', until: '2027-09' }, // a range months away
    { summary: 'Conference', when: '2027-05-18', until: '2027-05-21' }, // a range that runs into the week
    { summary: 'Bread bought' }, // undated
    { summary: 'September show', when: '2027-09-10' },
  ];

  it('the week holds overdue dues first, then its dated facts by date, then undated ones; the rest is left out and counted (DF-AC-03, DF-AC-04)', async () => {
    const r = await read(await brain(FACTS), WEEK);
    expect(texts(r)).toEqual(['Fact 0: Rent due', 'Fact 6: Conference', 'Fact 4: Dentist', 'Fact 7: Bread bought']);
    expect(r.entriesOutsideWindow).toBe(5);
    expect(r.entries[0]?.text).toContain('when: 1 May 2027 (due)');
  });

  it('the month and the year take in what falls inside them, and a range by any day it touches', async () => {
    expect(texts(await read(await brain(FACTS), MONTH))).toEqual(['Fact 0: Rent due', 'Fact 6: Conference', 'Fact 4: Dentist', 'Fact 3: Ride in June', 'Fact 7: Bread bought']);
    expect(texts(await read(await brain(FACTS), YEAR))).toEqual(['Fact 0: Rent due', 'Fact 6: Conference', 'Fact 4: Dentist', 'Fact 3: Ride in June', 'Fact 5: Holiday', 'Fact 8: September show', 'Fact 7: Bread bought']);
  });

  it('a due fact the asker has resolved is left out; a shorter lookback ends an overdue one sooner', async () => {
    const adapter = await brain(FACTS);
    const paid = async (_s: ResolvedScope, ids: readonly string[]) => new Set(ids.filter((id) => id === idAt(0)));
    expect(texts(await read(adapter, WEEK, paid))).not.toContain('Fact 0: Rent due');
    expect(texts(await read(adapter, WEEK, undefined, { dueLookbackDays: 10 }))).not.toContain('Fact 0: Rent due');
  });

  it('a superseded dated fact is not an entry but goes with its replacement as an earlier version', async () => {
    const r = await read(await brain([{ summary: 'Ride on 6 June', when: '2027-06-06', state: 'superseded', supersededBy: 1 }, { summary: 'Ride on 13 June', when: '2027-06-13' }]), MONTH);
    expect(texts(r)).toEqual(['Fact 1: Ride on 13 June']);
    expect(r.entries[0]?.text).toContain('earlier: "Ride on 6 June"');
    expect(r.entriesOutsideWindow).toBe(0);
  });

  it('with undated facts only, a check reads exactly what it read before (DF-AC-07)', async () => {
    const adapter = await brain([{ summary: 'Bread' }, { summary: 'Milk' }, { summary: 'Bins out' }]);
    const before = await read(adapter);
    const after = await read(adapter, WEEK);
    expect(after.entries).toEqual(before.entries);
    expect(after.ids).toEqual(before.ids);
    expect(after.entriesLeftOut).toBe(before.entriesLeftOut);
    expect(after.entriesOutsideWindow).toBe(0);
  });
});

/** Collects the distinct facts any listing or traversal hands back. */
function counting(adapter: StorageAdapter) {
  const seen = new Set<string>();
  const wrapped: StorageAdapter = {
    ...adapter,
    transaction: (graphId, fn) =>
      adapter.transaction(graphId, (tx: AdapterTx) =>
        fn({
          ...tx,
          listNodes: async (p, page) => {
            const r = await tx.listNodes(p, page);
            if (p === 'item') for (const n of r.items) seen.add(n.id);
            return r;
          },
          edgesOf: async (p, id, page) => {
            const r = await tx.edgesOf(p, id, page);
            for (const e of r.items) seen.add(e.item);
            return r;
          },
        }),
      ),
  };
  return { adapter: wrapped, seen: () => seen.size };
}

describe('a check on a brain of 10,000 facts (R-028 D15, DF-AC-01)', () => {
  it('Coming up holds the ride filed months ago, and reads only its months and the newest undated facts, not the whole brain', async () => {
    const facts: Fact[] = [{ summary: 'Hydra Ride on 13 June', when: '2027-06-13' }];
    for (let i = 1; i < 10_000; i++) facts.push(i % 10 === 0 ? { summary: `Other event ${i}`, when: `2028-${String((i % 12) + 1).padStart(2, '0')}-01` } : { summary: `Bins week ${i}` });
    const inner = await brain(facts);
    const spy = counting(inner);
    const r = await read(spy.adapter, MONTH);
    expect(texts(r)[0]).toBe('Fact 0: Hydra Ride on 13 June');
    expect(r.entriesOutsideWindow).toBeGreaterThan(0);
    // bounded: the newest read stops at its cap (2,000 undated facts, the dated ones it skips on the way, and the rest of its last
    // page of 500), and the months of the window and the lookback hold one fact; far from the 10,000 of the brain
    expect(spy.seen()).toBeLessThan(3_500);
  }, 60_000);

  it('before R-028 the same check never reached the ride (the newest 2,000 facts only)', async () => {
    const facts: Fact[] = [{ summary: 'Hydra Ride on 13 June', when: '2027-06-13' }];
    for (let i = 1; i < 10_000; i++) facts.push({ summary: `Bins week ${i}` });
    const r = await read(await brain(facts));
    expect(texts(r)).not.toContain('Fact 0: Hydra Ride on 13 June');
  }, 60_000);
});

describe('through the CaCi controller (DF-AC-03)', () => {
  it('an unpaid bill is overdue in the Pulse and one past the lookback is not; after /paid it is gone; the answer counts what was outside', async () => {
    // the test world's clock is 14 Nov 2023 (its sessions go idle after 30 minutes, so the day stays); a 1-day lookback
    const w = await world({ people: ['ann'], checkTexts: { pulse: 'What needs attention this week?' }, limits: { status: { dueLookbackDays: 1 } } });
    for (const text of ['Water bill of £86 is due by 13 November 2023.', 'Gas bill of £40 is due by 10 November 2023.', 'Summer fete on 20 July 2024.']) {
      const made = await w.caci.propose(w.tokens.ann, { text });
      if (!made.ok || !(await w.caci.approve(w.tokens.ann, made.value.id)).ok) throw new Error(`could not file ${text}`);
    }
    const entries = () => w.modelCalls.at(-1)?.messages.map((m) => m.content).join('\n') ?? '';

    const asked = await w.caci.status(w.tokens.ann, { check: 'pulse', timeZone: 'UTC' });
    if (!asked.ok) throw new Error(JSON.stringify(asked.error));
    expect(asked.value.entriesOutsideWindow).toBe(2);
    expect(entries()).toContain('when: 13 Nov 2023 (due)');
    expect(entries()).not.toContain('Gas bill');
    expect(entries()).not.toContain('Summer fete');

    const listed = await query(w.graphs, { version: 1, graphId: w.graphIds.ann as string, from: { all: true }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: 100 } });
    const bill = listed.ok ? (listed.value as { nodes: Array<{ id: string; data?: Record<string, unknown> }> }).nodes.find((n) => String(n.data?.['summary']).startsWith('Water bill')) : undefined;
    expect(bill).toBeDefined();
    expect((await w.caci.resolveFact(w.tokens.ann, { id: bill?.id, verb: 'paid' })).ok).toBe(true);
    w.now.value += 60_000;
    expect((await w.caci.status(w.tokens.ann, { check: 'pulse', timeZone: 'UTC' })).ok).toBe(true);
    expect(entries()).not.toContain('Water bill');
  });
});

describe('a check has its own budget (B4)', () => {
  const MANY: Fact[] = Array.from({ length: 60 }, (_, i) => ({ summary: `Event number ${i} with a little text to take some room`, when: `2027-06-${String(1 + (i % 28)).padStart(2, '0')}` }));

  it('a check is cut at maxCheckChars, not maxTotalChars', async () => {
    const a = await brain(MANY);
    const small = await read(a, YEAR, undefined, { maxCheckChars: 1000, maxTotalChars: 100_000 });
    const large = await read(a, YEAR, undefined, { maxCheckChars: 100_000, maxTotalChars: 1000 });
    expect(small.entries.length).toBeGreaterThan(0);
    expect(small.entries.length).toBeLessThan(60);
    expect(large.entries.length).toBe(60);
  });

  it('a request without a window is cut at maxTotalChars, not maxCheckChars', async () => {
    const a = await brain(MANY);
    const small = await read(a, undefined, undefined, { maxTotalChars: 1000, maxCheckChars: 100_000 });
    const large = await read(a, undefined, undefined, { maxTotalChars: 100_000, maxCheckChars: 1000 });
    expect(small.entries.length).toBeLessThan(60);
    expect(large.entries.length).toBe(60);
  });

  it('the defaults are equal, so a check sends what it sent before', async () => {
    const a = await brain(MANY);
    expect(await read(a, YEAR)).toEqual(await read(a, YEAR, undefined, { maxCheckChars: 12_000, maxTotalChars: 12_000 }));
  });

  it('a budget that is not a positive whole number is refused', () => {
    expect(() => createStatusContext(createMemoryAdapter(), { maxCheckChars: 0 })).toThrow(/maxCheckChars/);
    expect(() => createStatusContext(createMemoryAdapter(), { maxCheckChars: 1.5 })).toThrow(/maxCheckChars/);
  });
});

describe('a check gives the undated facts only a share of its budget (B4)', () => {
  const DATED: Fact[] = Array.from({ length: 30 }, (_, i) => ({ summary: `Event number ${i} with a little text to take some room`, when: `2027-06-${String(1 + (i % 28)).padStart(2, '0')}` }));
  const UNDATED: Fact[] = Array.from({ length: 30 }, (_, i) => ({ summary: `Undated fact number ${i} with a little text to take some room` }));
  const isUndated = (t: string): boolean => t.includes('Undated fact');

  it('every fact of the window is taken, and the undated stop at their share', async () => {
    const a = await brain([...UNDATED, ...DATED]);
    const all = await read(a, YEAR, undefined, { maxCheckChars: 100_000, maxCheckUndatedChars: 100_000 });
    const capped = await read(a, YEAR, undefined, { maxCheckChars: 100_000, maxCheckUndatedChars: 1000 });
    expect(all.entries.filter((e) => !isUndated(e.text))).toHaveLength(30);
    expect(all.entries.filter((e) => isUndated(e.text))).toHaveLength(30);
    expect(capped.entries.filter((e) => !isUndated(e.text))).toHaveLength(30); // the dated are not counted against the share
    const undated = capped.entries.filter((e) => isUndated(e.text)).length;
    expect(undated).toBeGreaterThan(0);
    expect(undated).toBeLessThan(30);
    expect(capped.entries.slice(0, 30).every((e) => !isUndated(e.text))).toBe(true); // the window's own come first
    expect(capped.entriesLeftOut).toBe(all.entriesLeftOut + 30 - undated);
  });

  it('the share does not touch a question', async () => {
    const a = await brain([...UNDATED, ...DATED]);
    expect(await read(a, undefined, undefined, { maxTotalChars: 100_000, maxCheckUndatedChars: 1000 })).toEqual(await read(a, undefined, undefined, { maxTotalChars: 100_000 }));
  });

  it('a share that is not a positive whole number is refused', () => {
    expect(() => createStatusContext(createMemoryAdapter(), { maxCheckUndatedChars: 0 })).toThrow(/maxCheckUndatedChars/);
  });
});
