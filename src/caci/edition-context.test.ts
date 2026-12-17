import { describe, expect, it } from 'vitest';
import { withEditions, type FactEditionChoice } from '../app/index.js';
import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';
import { write, type Mutation, type StorageAdapter } from '../graph_store/index.js';
import { WHOLE, type ResolvedScope } from '../scopes/index.js';
import { askedEditions, createStatusContext, type ScopeEdition } from './status-context.js';

// What each entry says of its edition (R-029 D9 to D11, ED-AC-02 to ED-AC-04, ED-AC-06; T-438): its level; a standing fact "from" a
// later day is not yet in force on the day asked about; a standing fact is not the asked edition's when that edition has its own.

const BASE = Date.UTC(2027, 0, 1);
const idAt = (i: number) => `note-${(BASE + i * 60_000).toString(36).padStart(9, '0')}-00-aaaaaa`;
const scope = (graphId: string): ResolvedScope => ({ scope: { kind: 'personal' }, graphId, provenance: { kind: 'personal' }, ...WHOLE }) as unknown as ResolvedScope;

interface Fact {
  readonly summary: string;
  readonly key?: string;
  readonly level?: { standing: true; from?: string } | { edition: string };
  readonly supersededBy?: number;
  readonly from?: string;
}

async function brain(facts: readonly Fact[]): Promise<StorageAdapter> {
  const adapter = createMemoryAdapter();
  const ops: unknown[] = [{ op: 'upsertNode', partition: 'category', id: 'yoga', mode: 'merge', data: { name: 'Yoga' } }];
  const levels: FactEditionChoice[] = [];
  facts.forEach((f, i) => {
    ops.push({ op: 'upsertNode', partition: 'item', id: idAt(i), mode: 'merge', data: { title: `Fact ${i}`, summary: f.summary, ...(f.key === undefined ? {} : { key: f.key }), ...(f.from === undefined ? {} : { from: f.from }), ...(f.supersededBy === undefined ? {} : { state: 'superseded', supersededBy: idAt(f.supersededBy), supersededAt: BASE + 3_000_000_000 }) } });
    ops.push({ op: 'link', item: idAt(i), category: 'yoga', ensureNodes: false });
    if (f.level !== undefined && f.supersededBy === undefined) levels.push({ item: idAt(i), ...f.level });
  });
  const m = withEditions({ version: 1, kind: 'mutation', graphId: 'g', createIfMissing: true, ops } as unknown as Mutation, levels);
  const r = await write(adapter, m as never);
  if (!r.ok) throw new Error(r.error.message);
  return adapter;
}

async function texts(adapter: StorageAdapter, question: string | undefined, edition: ScopeEdition | undefined): Promise<string[]> {
  const r = await createStatusContext(adapter).read([scope('g')], BASE + 100 * 86_400_000, undefined, question, undefined, [edition]);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value.entries.map((e) => e.text);
}
const find = (all: string[], words: string): string => all.find((t) => t.includes(words)) ?? '';

const YOGA: Fact[] = [
  { summary: 'Thursday Yoga is at 7pm.', key: 'yoga / time', supersededBy: 2 }, // 0: the old standing time, replaced from March
  { summary: 'The class on 28 January is at 6pm.', key: 'yoga / time', level: { edition: '2027-01-28' } }, // 1: a one-off
  { summary: 'From March, Thursday Yoga is at 7:30pm.', key: 'yoga / time', level: { standing: true, from: '2027-03' } }, // 2
  { summary: 'Sue paid for the class.', key: 'yoga / sue paid', level: { edition: '2027-01-21' } }, // 3
];
const weekly = (current: string): ScopeEdition => ({ current, repeats: 'weekly' });

describe('levels on entries', () => {
  it('an edition says its label; a standing fact says standing and from', async () => {
    const all = await texts(await brain(YOGA), 'yoga time', weekly('2027-03-04'));
    expect(find(all, '6pm')).toContain('level: edition 2027-01-28');
    expect(find(all, '7:30pm')).toContain('level: standing from 2027-03');
    expect(find(all, 'Sue paid')).toContain('level: edition 2027-01-21');
    for (const t of all) for (const raw of ['standing: true', 'edition: 2027', 'from: 2027']) expect(t, raw).not.toContain(raw); // said once, as the level
  });

  it('ED-AC-04: "from March" is not yet in force on a February class, and the earlier 7pm holds; in March it is', async () => {
    const feb = find(await texts(await brain(YOGA), 'yoga time', weekly('2027-02-04')), '7:30pm');
    expect(feb).toContain('level: standing from 2027-03 (not yet on 2027-02-04: until then the earlier value holds)');
    expect(feb).toContain('earlier: "Thursday Yoga is at 7pm."');
    const march = find(await texts(await brain(YOGA), 'yoga time', weekly('2027-03-04')), '7:30pm');
    expect(march).toContain('level: standing from 2027-03');
    expect(march).not.toContain('not yet');
  });

  it("ED-AC-03: the one-off 6pm is the 28 January class's own; the standing time says so for that class only", async () => {
    const that = await texts(await brain(YOGA), 'yoga time', weekly('2027-01-28'));
    expect(find(that, '7:30pm')).toContain('(for 2027-01-28 its own entry holds instead)');
    const next = await texts(await brain(YOGA), 'yoga time', weekly('2027-02-04'));
    expect(find(next, '7:30pm')).not.toContain('its own entry holds');
    expect(find(next, '6pm')).toContain('level: edition 2027-01-28');
  });

  it('ED-AC-02: payments are labelled with their year', async () => {
    const adapter = await brain([
      { summary: 'Rider1 has paid.', key: 'rider1 / paid', level: { edition: '2027' } },
      { summary: 'Rider2 has paid.', key: 'rider2 / paid', level: { edition: '2028' } },
    ]);
    const all = await texts(adapter, 'Who has paid?', { current: '2028', repeats: 'yearly', today: '2028-03-20' });
    expect(find(all, 'Rider1')).toContain('level: edition 2027');
    expect(find(all, 'Rider2')).toContain('level: edition 2028');
  });

  it('a yearly brain judges from by today', async () => {
    const adapter = await brain([{ summary: 'From June the price is £40.', level: { standing: true, from: '2028-06-01' } }]);
    expect(find(await texts(adapter, 'price', { current: '2028', repeats: 'yearly', today: '2028-03-20' }), '£40')).toContain('not yet on 2028-03-20');
    expect(find(await texts(adapter, 'price', { current: '2028', repeats: 'yearly', today: '2028-06-01' }), '£40')).not.toContain('not yet');
  });
});

describe('a brain that does not repeat (ED-AC-06)', () => {
  it('reads exactly as before, a stray "from" in its data shown as before', async () => {
    const adapter = await brain([{ summary: 'Bread from the market.', from: 'Saturday' }]);
    const r = await texts(adapter, 'bread', undefined);
    expect(r[0]).toContain('from: Saturday');
    expect(r[0]).not.toContain('level:');
  });
});

describe('askedEditions', () => {
  it('yearly: the years named, else the current; weekly and monthly: the current edition', () => {
    expect(askedEditions({ current: '2028' }, 'the 2027 ride')).toEqual(['2027']);
    expect(askedEditions({ current: '2028', repeats: 'yearly' })).toEqual(['2028']);
    expect(askedEditions({ current: '2027-01-28', repeats: 'weekly' }, 'in 2026?')).toEqual(['2027-01-28']);
    expect(askedEditions({ current: '2027-01', repeats: 'monthly' }, 'last year')).toEqual(['2027-01']);
  });
});
