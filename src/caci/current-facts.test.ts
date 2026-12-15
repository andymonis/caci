import { describe, expect, it } from 'vitest';
import { isCurrentFact, readCandidates } from '../app/index.js';
import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';
import { write } from '../graph_store/index.js';
import { WHOLE } from '../scopes/index.js';
import type { ResolvedScope } from '../scopes/index.js';
import { createBrowser } from './browse.js';
import { searchFacts } from './search.js';
import { createStatusContext } from './status-context.js';

// Readers show current facts (R-027 D10, RB-05, RB-AC-05): a fact a later fact replaced is kept, marked superseded, and left out
// of answers, filing candidates, search, browse and counts; its own item view still shows it, with what replaced it.

const BASE = Date.UTC(2027, 1, 1);
const idAt = (minutes: number) => `note-${(BASE + minutes * 60_000).toString(36).padStart(9, '0')}-00-aaaaaa`;
const OLD = idAt(1);
const NEW = idAt(2);

async function ride() {
  const adapter = createMemoryAdapter();
  const r = await write(adapter, {
    version: 1, kind: 'mutation', graphId: 'g', createIfMissing: true,
    ops: [
      { op: 'upsertNode', partition: 'category', id: 'hydra-ride', data: { name: 'Hydra Ride' } },
      { op: 'upsertNode', partition: 'item', id: OLD, data: { title: 'Hydra Ride: start time', summary: 'The Hydra Ride starts about 8am.', key: 'hydra ride / start time', state: 'superseded', supersededBy: NEW, supersededAt: BASE + 120_000 } },
      { op: 'upsertNode', partition: 'item', id: NEW, data: { title: 'Hydra Ride: start time', summary: 'The Hydra Ride starts at 9am.', key: 'hydra ride / start time' } },
      { op: 'link', item: OLD, category: 'hydra-ride' },
      { op: 'link', item: NEW, category: 'hydra-ride' },
    ],
  });
  if (!r.ok) throw new Error(r.error.message);
  return adapter;
}
const scope = { scope: { kind: 'personal' }, graphId: 'g', provenance: { kind: 'personal' }, ...WHOLE } as unknown as ResolvedScope;

describe('isCurrentFact', () => {
  it('is false only for state superseded; a fact with no state is current', () => {
    expect(isCurrentFact(undefined)).toBe(true);
    expect(isCurrentFact({ title: 't' })).toBe(true);
    expect(isCurrentFact({ state: 'superseded' })).toBe(false);
    expect(isCurrentFact({ state: 'something else' })).toBe(true);
  });
});

describe('every reader leaves a superseded fact out', () => {
  it('the answer context sends only the current fact and does not count the old one as left out', async () => {
    const r = await createStatusContext(await ride()).read([scope], BASE + 3_600_000);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.ids).toEqual([NEW]);
    expect(r.value.entriesLeftOut).toBe(0);
  });

  it('a filing never offers it for replacement, and an agent\'s search never finds it', async () => {
    const adapter = await ride();
    const candidates = await readCandidates(adapter, 'g', 'Hydra Ride start time is now 9:30am');
    expect(candidates.ok && candidates.value.map((c) => c.id)).toEqual([NEW]);
    const found = await searchFacts(adapter, 'g', 'Hydra Ride start', 20, undefined);
    expect(found.ok && found.value.map((h) => h.id)).toEqual([NEW]);
  });

  it('browse counts and lists only the current fact; the item view of the old fact still shows it, marked', async () => {
    const browser = createBrowser(await ride());
    const categories = await browser.categories(scope, undefined);
    expect(categories.ok && categories.value.items).toEqual([{ id: 'hydra-ride', name: 'Hydra Ride', itemCount: 1 }]);
    const items = await browser.categoryItems(scope, 'hydra-ride', undefined);
    expect(items.ok && items.value.items.map((i) => i.id)).toEqual([NEW]);
    const old = await browser.item(scope, OLD);
    expect(old.ok && old.value.item.data).toMatchObject({ state: 'superseded', supersededBy: NEW, supersededAt: BASE + 120_000 });
  });
});

describe('earlier versions in the answer context (R-027 D11, RB-06)', () => {
  it('a current fact carries the facts it replaced, and theirs, newest first, at most 3, with the date each was replaced', async () => {
    const adapter = await ride();
    // a third version: 8am was superseded by 9am (NEW); add one older still, superseded by OLD, and a fourth and fifth to test the cap
    const extra = [idAt(0), idAt(-1), idAt(-2)];
    const r = await write(adapter, {
      version: 1, kind: 'mutation', graphId: 'g',
      ops: [
        { op: 'upsertNode', partition: 'item', id: extra[0], data: { title: 'Hydra Ride: start time', summary: 'Start time not decided.', state: 'superseded', supersededBy: OLD, supersededAt: BASE + 60_000 } },
        { op: 'upsertNode', partition: 'item', id: extra[1], data: { title: 't', summary: 'Older still.', state: 'superseded', supersededBy: extra[0], supersededAt: BASE + 30_000 } },
        { op: 'upsertNode', partition: 'item', id: extra[2], data: { title: 't', summary: 'Oldest.', state: 'superseded', supersededBy: extra[1], supersededAt: BASE + 10_000 } },
      ],
    });
    if (!r.ok) throw new Error(r.error.message);
    const got = await createStatusContext(adapter).read([scope], BASE + 3_600_000);
    if (!got.ok) throw new Error(JSON.stringify(got.error));
    expect(got.value.ids).toEqual([NEW]);
    const text = got.value.entries[0]?.text ?? '';
    expect(text).toContain('The Hydra Ride starts at 9am.');
    expect(text).toContain('earlier: "The Hydra Ride starts about 8am." until 2027-02-01; "Start time not decided." until 2027-02-01; "Older still." until 2027-02-01');
    expect(text).not.toContain('Oldest.');
    expect(text.indexOf('earlier:')).toBeLessThan(text.indexOf('filed under'));
  });

  it('a fact that replaced nothing has no earlier line', async () => {
    const adapter = createMemoryAdapter();
    await write(adapter, { version: 1, kind: 'mutation', graphId: 'g', createIfMissing: true, ops: [{ op: 'upsertNode', partition: 'item', id: NEW, data: { title: 't', summary: 'Only one.' } }] });
    const got = await createStatusContext(adapter).read([scope], BASE + 3_600_000);
    expect(got.ok && got.value.entries[0]?.text).not.toContain('earlier:');
  });
});

describe('retrieval through the graph for a question (R-027 D18, RB-11)', () => {
  async function buried() {
    const adapter = createMemoryAdapter();
    const ops: unknown[] = [
      { op: 'upsertNode', partition: 'category', id: 'hydra-ride', data: { name: 'Hydra Ride' } },
      { op: 'upsertNode', partition: 'category', id: 'chores', data: { name: 'Chores' } },
      { op: 'upsertNode', partition: 'item', id: idAt(-1000), data: { title: 'Hydra Ride: date', summary: 'The Hydra Ride is on Sunday 6 June 2027.', key: 'hydra ride / date' } },
      { op: 'link', item: idAt(-1000), category: 'hydra-ride' },
    ];
    // 600 newer facts about something else, so the date is far outside the newest-first budget
    for (let i = 0; i < 600; i++) ops.push({ op: 'upsertNode', partition: 'item', id: idAt(i), data: { title: `Bins ${i}`, summary: `Put out the bins, week ${i}, and swept the yard.` } }, { op: 'link', item: idAt(i), category: 'chores' });
    for (let at = 0; at < ops.length; at += 1000) {
      const r = await write(adapter, { version: 1, kind: 'mutation', graphId: 'g', createIfMissing: true, ops: ops.slice(at, at + 1000) as never });
      if (!r.ok) throw new Error(r.error.message);
    }
    return adapter;
  }

  it('a question finds an old fact through the category its words name, and it comes first', async () => {
    const got = await createStatusContext(await buried()).read([scope], BASE + 3_600_000, undefined, 'When is the Hydra Ride?');
    if (!got.ok) throw new Error(JSON.stringify(got.error));
    expect(got.value.ids[0]).toBe(idAt(-1000));
    expect(got.value.entries[0]?.text).toContain('Sunday 6 June 2027');
  });

  it('a check (no question) keeps the newest facts, so the old date is left out (D20)', async () => {
    const got = await createStatusContext(await buried()).read([scope], BASE + 3_600_000);
    expect(got.ok && got.value.ids).not.toContain(idAt(-1000));
  });

  it('a question whose words name no category falls back to the newest facts', async () => {
    const got = await createStatusContext(await buried()).read([scope], BASE + 3_600_000, undefined, 'Anything new?');
    expect(got.ok && got.value.ids[0]).toBe(idAt(599));
  });
});
