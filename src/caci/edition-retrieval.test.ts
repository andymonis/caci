import { describe, expect, it } from 'vitest';
import { withEditions, withMonthLinks, type FactEditionChoice } from '../app/index.js';
import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';
import { write, type Mutation, type StorageAdapter } from '../graph_store/index.js';
import { WHOLE, type ResolvedScope } from '../scopes/index.js';
import { askedYears, createStatusContext, INDEX_READ, MAX_ASKED_YEARS, type CheckWindow, type ScopeEdition } from './status-context.js';

// Retrieval through the edition index (R-029 D12, ED-AC-05, failures 3 and 4; T-437): a brain of three years whose subject holds more
// than 200 newer facts still brings the asked year's facts, last year's when asked, and the standing ones however old.

const BASE = Date.UTC(2026, 11, 1);
const idAt = (i: number) => `note-${(BASE + i * 60_000).toString(36).padStart(9, '0')}-00-aaaaaa`;
const scope = (graphId: string): ResolvedScope => ({ scope: { kind: 'personal' }, graphId, provenance: { kind: 'personal' }, ...WHOLE }) as unknown as ResolvedScope;
const NOW = Date.UTC(2029, 4, 20, 12);

interface Fact {
  readonly summary: string;
  readonly level?: { standing: true; from?: string } | { edition: string };
  readonly when?: string;
  readonly supersededBy?: number;
}

/** The facts in order (the first is the oldest), all in "hydra-ride", each linked to its index as filing does. */
async function brain(facts: readonly Fact[]): Promise<StorageAdapter> {
  const adapter = createMemoryAdapter();
  const ops: unknown[] = [{ op: 'upsertNode', partition: 'category', id: 'hydra-ride', mode: 'merge', data: { name: 'Hydra Ride' } }];
  const levels: FactEditionChoice[] = [];
  facts.forEach((f, i) => {
    ops.push({ op: 'upsertNode', partition: 'item', id: idAt(i), mode: 'merge', data: { title: `Hydra Ride fact ${i}`, summary: f.summary, ...(f.when === undefined ? {} : { when: f.when }), ...(f.supersededBy === undefined ? {} : { state: 'superseded', supersededBy: idAt(f.supersededBy), supersededAt: BASE + i }) } });
    ops.push({ op: 'link', item: idAt(i), category: 'hydra-ride', ensureNodes: false });
    if (f.level !== undefined && f.supersededBy === undefined) levels.push({ item: idAt(i), ...f.level });
  });
  // current facts get their level and index link as filing gives them; a superseded fact keeps the edition it had, without a link
  const marked = withEditions({ version: 1, kind: 'mutation', graphId: 'g', createIfMissing: true, ops } as unknown as Mutation, levels);
  const extra = facts.flatMap((f, i) => (f.supersededBy !== undefined && f.level !== undefined && 'edition' in f.level ? [{ op: 'upsertNode', partition: 'item', id: idAt(i), mode: 'merge', data: { edition: f.level.edition } }] : []));
  const all = withMonthLinks({ ...marked, ops: [...marked.ops, ...(extra as never[])] } as Mutation);
  for (let at = 0; at < all.ops.length; at += 400) {
    const r = await write(adapter, { ...all, ops: all.ops.slice(at, at + 400), createIfMissing: true } as never);
    if (!r.ok) throw new Error(r.error.message);
  }
  return adapter;
}

const filler = (n: number, edition: string): Fact[] => Array.from({ length: n }, (_, i) => ({ summary: `Hydra Ride entry ${edition}-${i}: a rider entered`, level: { edition } }));
const THREE_YEARS: Fact[] = [
  { summary: 'The Hydra Ride route is about 80 km along the canal path.', level: { standing: true } }, // 0, the oldest, still true
  { summary: 'The 2027 Hydra Ride is on Sunday 6 June 2027.', level: { edition: '2027' }, when: '2027-06-06' }, // 1
  { summary: 'Debrief 2027: keep the Riverside Park start at 9am.', level: { edition: '2027' } }, // 2
  ...filler(120, '2027'),
  { summary: 'The 2028 Hydra Ride is on Sunday 4 June 2028.', level: { edition: '2028' }, when: '2028-06-04' },
  { summary: 'Debrief 2028: the 8:30 start worked, keep it.', level: { edition: '2028' } },
  ...filler(120, '2028'),
  { summary: 'The 2029 Hydra Ride is on Sunday 10 June 2029.', level: { edition: '2029' }, when: '2029-06-10' },
  ...filler(230, '2029'),
];
const has = (r: { entries: ReadonlyArray<{ text: string }> }, words: string): boolean => r.entries.some((e) => e.text.includes(words));

async function ask(adapter: StorageAdapter, question: string | undefined, editions: Array<ScopeEdition | undefined>, window?: CheckWindow) {
  const r = await createStatusContext(adapter).read([scope('g')], NOW, undefined, question, window, editions);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

describe('askedYears', () => {
  it('the years named, then last and next year; the current year only when none is named; at most three', () => {
    expect(askedYears('2029')).toEqual(['2029']);
    expect(askedYears('2029', 'Who has paid?')).toEqual(['2029']);
    expect(askedYears('2029', 'When was the 2027 ride?')).toEqual(['2027']);
    expect(askedYears('2029', "What did we decide at last year's debrief?")).toEqual(['2028']);
    expect(askedYears('2029-01-07', 'next year?')).toEqual(['2030']);
    expect(askedYears('2029', 'Compare 2027 with last year')).toEqual(['2027', '2028']);
    expect(askedYears('2029', '2020 2021 2022 2023')).toEqual(['2020', '2021', '2022']);
    expect(askedYears('2029', 'about 12345 and 3000')).toEqual(['2029']);
  });
});

describe('a brain of three years (ED-AC-05, failure 4)', () => {
  it('without the index the 2027 date, last year\'s debrief and the old route are lost behind the newest 200', async () => {
    const adapter = await brain(THREE_YEARS);
    const r = await ask(adapter, 'When was the 2027 Hydra Ride?', []);
    expect(has(r, 'Sunday 6 June 2027')).toBe(false);
    expect(has(r, 'about 80 km')).toBe(false);
  });

  it('with it, a question naming 2027 reads 2027 in place of the current year (D11): its date, and the route that has always held', async () => {
    const adapter = await brain(THREE_YEARS);
    const r = await ask(adapter, 'When was the 2027 Hydra Ride?', [{ current: '2029' }]);
    expect(has(r, 'Sunday 6 June 2027')).toBe(true);
    expect(has(r, 'about 80 km')).toBe(true);
  });

  it("last year's debrief is brought by \"last year\", and the current year's facts come before the other years'", async () => {
    const adapter = await brain(THREE_YEARS);
    const r = await ask(adapter, "What did we decide at last year's debrief?", [{ current: '2029' }]);
    expect(has(r, 'Debrief 2028')).toBe(true);
    const plain = await ask(adapter, 'Who entered the Hydra Ride?', [{ current: '2029' }]);
    const first2028 = plain.entries.findIndex((e) => e.text.includes('entry 2028-'));
    const last2029 = plain.entries.map((e) => e.text.includes('entry 2029-')).lastIndexOf(true);
    expect(last2029).toBeGreaterThan(-1);
    if (first2028 !== -1) expect(first2028).toBeGreaterThan(last2029);
    // when the current edition is older than the newest facts, it still comes first (D11), not the newest year
    const older = await ask(adapter, 'Who entered the Hydra Ride?', [{ current: '2028' }]);
    const last2028 = older.entries.map((e) => e.text.includes('entry 2028-')).lastIndexOf(true);
    const firstNewer = older.entries.findIndex((e) => e.text.includes('entry 2029-'));
    expect(last2028).toBeGreaterThan(-1);
    expect(firstNewer === -1 || firstNewer > last2028).toBe(true);
  });

  it('a check and a plain status read the asked edition and the standing facts before the newest', async () => {
    const adapter = await brain(THREE_YEARS);
    const check = await ask(adapter, undefined, [{ current: '2029' }], { fromDay: '2029-05-20', toDay: '2029-06-19' });
    expect(has(check, 'Sunday 10 June 2029')).toBe(true); // through the months, as before
    expect(has(check, 'Sunday 6 June 2027')).toBe(false); // dated outside the window: still left out
    // the undated part of a check is the asked edition's first (D11): here its 230 facts fill that part's budget
    const undated = check.entries.filter((e) => !e.text.includes('when:'));
    expect(undated.length).toBeGreaterThan(50);
    expect(undated.every((e) => e.text.includes('entry 2029-'))).toBe(true);
    const small = await brain([...THREE_YEARS.slice(0, 3), ...filler(300, '2027'), { summary: 'Entries for the 2029 ride closed on 1 March 2029.', level: { edition: '2029' }, when: '2029-03-01' }, ...filler(20, '2029')]);
    const smallCheck = await ask(small, undefined, [{ current: '2029' }], { fromDay: '2029-05-20', toDay: '2029-06-19' });
    expect(has(smallCheck, 'about 80 km')).toBe(true); // standing, however old, before the newest of other years
    expect(has(smallCheck, 'closed on 1 March 2029')).toBe(false); // the asked edition's, but dated outside the window
    expect(has(await ask(small, undefined, []), 'about 80 km')).toBe(false); // as it was: lost behind the newest 200
    const status = await ask(adapter, undefined, [{ current: '2029' }]);
    expect(has(status, 'about 80 km')).toBe(true);
  });

  it('a scope with no index categories, or none given, is read as before', async () => {
    const plain = await brain([{ summary: 'Bread and eggs.' }, { summary: 'Milk.' }]);
    const before = await ask(plain, 'bread', []);
    expect(await ask(plain, 'bread', [{ current: '2029' }])).toEqual(before);
    expect(await ask(plain, 'bread', [undefined])).toEqual(before);
  });
});

describe('earlier versions (failure 3)', () => {
  it("another edition's earlier versions do not take the three places of a fact's own", async () => {
    const adapter = await brain([
      { summary: 'Start 2028: 7am', level: { edition: '2028' }, supersededBy: 6 },
      { summary: 'Start 2028: 7:30am', level: { edition: '2028' }, supersededBy: 6 },
      { summary: 'Start 2029: 8am', level: { edition: '2029' }, supersededBy: 6 },
      { summary: 'Start 2029: 8:15am', level: { edition: '2029' }, supersededBy: 6 },
      { summary: 'Start 2029: 8:20am', level: { edition: '2029' }, supersededBy: 6 },
      { summary: 'Start 2029: 8:25am', level: { edition: '2029' }, supersededBy: 6 },
      { summary: 'Start 2029: 8:30am', level: { edition: '2029' } },
    ]);
    const r = await ask(adapter, 'start', [{ current: '2029' }]);
    const entry = r.entries.find((e) => e.text.includes('8:30am'))?.text ?? '';
    const earlier = entry.slice(entry.indexOf('earlier: '));
    expect(earlier).toContain('8:25am');
    expect(earlier).toContain('8:20am');
    expect(earlier).toContain('8:15am');
    expect(earlier).not.toContain('"Start 2029: 8am"'); // the fourth of its own is past the three
    expect(earlier.indexOf('8:15am')).toBeLessThan(earlier.indexOf('2028'));
    expect(earlier).toContain('Start 2028: 7:30am'); // another edition's follow, without taking a place
  });
});

describe('bounded (R-027 D17)', () => {
  it('reads at most three years and the standing index, each at most INDEX_READ facts', () => {
    expect(MAX_ASKED_YEARS).toBe(3);
    expect(INDEX_READ).toBe(500);
  });
});
