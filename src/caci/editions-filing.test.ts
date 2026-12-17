import { describe, expect, it } from 'vitest';
import { createEditionFiling, createMemoryEditionStore, type EditionStore } from '../circles/index.js';
import { query } from '../graph_store/index.js';
import { circleGraphId } from '../scopes/index.js';
import { world, type World } from './controller.test-util.js';

// R-029 D5, D7, D12, ED-AC-09 (T-434) through the CaCi controller and the demo model: each new fact in a circle that repeats is
// marked standing or with its edition, the edition worked out from the note's date marked assumed; it is linked to a hidden index
// category; and a yearly edition the note needs is started only when the note is approved.

const must = <T>(r: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!r.ok) throw new Error(`expected success: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
type Graph = { nodes: Array<{ partition: string; id: string; data?: Record<string, unknown> }>; edges: Array<{ item: string; category: string }> };
async function graph(w: World, graphId: string): Promise<Graph> {
  const r = await query(w.graphs, { version: 1, graphId, from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000 } });
  if (!r.ok) throw new Error(r.error.message);
  return r.value as Graph;
}

interface Setup {
  w: World;
  id: string;
  editions: EditionStore;
  started: string[];
  failStart: { value: boolean };
  failFiling: { value: boolean };
}
async function setup(repeats: 'yearly' | 'weekly' | 'no' = 'yearly'): Promise<Setup> {
  const editions = createMemoryEditionStore();
  const started: string[] = [];
  const failStart = { value: false };
  const failFiling = { value: false };
  const late: { filing?: ReturnType<typeof createEditionFiling> } = {};
  const w = await world({
    people: ['ann', 'bob'],
    editions: {
      filing: async (circleId, at, zone) => {
        if (failFiling.value) throw new Error('down');
        return (late.filing as ReturnType<typeof createEditionFiling>).filing(circleId, at, zone);
      },
      start: async (circleId, label) => {
        if (failStart.value) throw new Error('down');
        started.push(label);
        await (late.filing as ReturnType<typeof createEditionFiling>).start(circleId, label);
      },
    },
  });
  late.filing = createEditionFiling({ circles: w.circleStore, editions, clock: () => w.now.value });
  const id = await w.circle(1, 'ann', [['bob', 'member']], 'shared');
  if (repeats !== 'no') must(await w.circleStore.updateCircle(id, repeats === 'weekly' ? { repeats: 'weekly', weekday: 'thursday', updatedAt: 0 } : { repeats: 'yearly', updatedAt: 0 }));
  if (repeats === 'yearly') must(await editions.create({ circleId: id, label: '2027', date: '2027-06-06', createdAt: 0 }));
  return { w, id, editions, started, failStart, failFiling };
}
/** Moves the clock and signs everyone in again, as sessions do not last for years. */
async function when(s: Setup, iso: string): Promise<void> {
  s.w.now.value = Date.parse(iso);
  for (const name of Object.keys(s.w.tokens)) {
    const again = await s.w.users.login({ username: name, password: 'correct horse 7 staple' }, { clientKey: name });
    if (!again.ok) throw new Error('login failed');
    s.w.tokens[name] = again.value.token;
  }
}
const scope = (id: string) => ({ kind: 'circle', circleId: id });
const labels = async (s: Setup) => (await s.editions.list(s.id)).map((e) => e.label);

describe('each new fact gets its level (D5, D7)', () => {
  it('a note that names no edition gets the current one, assumed; the view shows it and hides the index link; approving writes both', async () => {
    const s = await setup();
    await when(s, '2027-04-12T10:00:00Z');
    const made = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider1 and Rider2 have entered and paid.', scope: scope(s.id), timeZone: 'Europe/London' }));
    expect(made.editions).toEqual([{ fact: 1, title: expect.any(String), summary: 'Rider1 and Rider2 have entered and paid.', edition: '2027', assumed: true }]);
    expect(made).not.toHaveProperty('newEditions');
    expect(made.text).toContain("Editions:\n  - Rider1 and Rider2 have entered and paid.: 2027 (from the note's date)");
    expect(JSON.stringify(made.operations)).not.toContain('edition-');
    expect(JSON.stringify(made.summary)).not.toContain('edition-');
    must(await s.w.caci.approve(s.w.tokens.ann, made.id));
    const g = await graph(s.w, circleGraphId(s.id));
    const fact = g.nodes.find((n) => n.partition === 'item');
    expect(fact?.data).toMatchObject({ edition: '2027' });
    expect(fact?.data).not.toHaveProperty('occurrence');
    expect(fact?.data).not.toHaveProperty('assumed');
    expect(g.edges).toContainEqual(expect.objectContaining({ item: fact?.id, category: 'edition-2027' }));
    expect(g.nodes.find((n) => n.id === 'edition-2027')?.data).toEqual({ name: '2027' });
    expect(s.started).toEqual([]);
  });

  it('a standing fact, with from, is marked standing and linked to the standing index', async () => {
    const s = await setup('weekly');
    await when(s, '2027-02-08T10:00:00Z');
    const made = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'From March, Thursday Yoga moves to 7:30pm every week, for good.', scope: scope(s.id) }));
    expect(made.editions).toEqual([expect.objectContaining({ fact: 1, standing: true, from: '2027-03' })]);
    expect(made.editions?.[0]).not.toHaveProperty('edition');
    must(await s.w.caci.approve(s.w.tokens.ann, made.id));
    const g = await graph(s.w, circleGraphId(s.id));
    const fact = g.nodes.find((n) => n.partition === 'item');
    expect(fact?.data).toMatchObject({ standing: true, from: '2027-03' });
    expect(fact?.data).not.toHaveProperty('edition');
    expect(g.edges).toContainEqual(expect.objectContaining({ item: fact?.id, category: 'edition-standing' }));
  });

  it("weekly: tonight's class is that day's class, and nothing is started", async () => {
    const s = await setup('weekly');
    await when(s, '2027-01-07T21:00:00Z');
    const made = must(await s.w.caci.propose(s.w.tokens.ann, { text: "Tonight's class: Sue paid.", scope: scope(s.id), timeZone: 'Europe/London' }));
    expect(made.editions).toEqual([expect.objectContaining({ edition: '2027-01-07', assumed: true })]);
    expect(made).not.toHaveProperty('newEditions');
    must(await s.w.caci.approve(s.w.tokens.ann, made.id));
    expect((await graph(s.w, circleGraphId(s.id))).edges.map((e) => e.category)).toContain('edition-2027');
  });

  it('a circle that does not repeat, and a personal note, are filed as before', async () => {
    const s = await setup('no');
    const made = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider1 has paid.', scope: scope(s.id) }));
    expect(made).not.toHaveProperty('editions');
    expect(made.text).not.toContain('Editions:');
    const mine = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider1 has paid.' }));
    expect(mine).not.toHaveProperty('editions');
    for (const r of s.w.modelCalls) expect(JSON.stringify(r)).not.toContain('<edition>');
  });
});

describe('a new yearly edition is started only on approval (ED-AC-09)', () => {
  it('more than 14 days after the date, the next edition is proposed; reject starts nothing, approve starts it before the facts', async () => {
    const s = await setup();
    await when(s, '2028-01-13T22:00:00Z');
    const first = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider1 has entered.', scope: scope(s.id) }));
    expect(first.editions).toEqual([expect.objectContaining({ edition: '2028', assumed: true })]);
    expect(first.newEditions).toEqual(['2028']);
    expect(first.text).toContain('Approving starts the 2028 edition.');
    must(await s.w.caci.reject(s.w.tokens.ann, first.id));
    expect(await labels(s)).toEqual(['2027']);
    const second = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider1 has entered.', scope: scope(s.id) }));
    expect(await labels(s)).toEqual(['2027']); // proposing writes nothing
    must(await s.w.caci.approve(s.w.tokens.ann, second.id));
    expect(await labels(s)).toEqual(['2027', '2028']);
    const third = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider2 has entered.', scope: scope(s.id) }));
    expect(third.editions).toEqual([expect.objectContaining({ edition: '2028', assumed: true })]);
    expect(third).not.toHaveProperty('newEditions'); // it is there now
  });

  it('a later edition the note names is started too; an edition only of standing facts starts none', async () => {
    const s = await setup();
    await when(s, '2027-05-03T10:00:00Z');
    const named = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Canal Brewery will be asked again for 2028.', scope: scope(s.id) }));
    expect(named.editions).toEqual([expect.objectContaining({ edition: '2028' })]);
    expect(named.editions?.[0]).not.toHaveProperty('assumed');
    expect(named.newEditions).toEqual(['2028']);
    await when(s, '2028-01-13T22:00:00Z');
    const standing = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'The start is usually at 9am.', scope: scope(s.id) }));
    expect(standing.editions).toEqual([expect.objectContaining({ standing: true })]);
    expect(standing).not.toHaveProperty('newEditions');
  });

  it('when starting fails nothing is written and the proposal waits; a retry starts it once', async () => {
    const s = await setup();
    await when(s, '2028-01-13T22:00:00Z');
    const made = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider1 has entered.', scope: scope(s.id) }));
    s.failStart.value = true;
    const failed = await s.w.caci.approve(s.w.tokens.ann, made.id);
    expect(failed).toMatchObject({ ok: false, error: { error: { code: 'STORAGE_ERROR' } } });
    expect((await graph(s.w, circleGraphId(s.id))).nodes.filter((n) => n.partition === 'item')).toEqual([]);
    expect(await labels(s)).toEqual(['2027']);
    s.failStart.value = false;
    must(await s.w.caci.approve(s.w.tokens.ann, made.id));
    expect(await labels(s)).toEqual(['2027', '2028']);
    expect((await graph(s.w, circleGraphId(s.id))).nodes.filter((n) => n.partition === 'item')).toHaveLength(1);
  });

  it('starting an edition that is there already changes nothing (a second approval of the same edition)', async () => {
    const s = await setup();
    await when(s, '2028-01-13T22:00:00Z');
    const a = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider1 has entered.', scope: scope(s.id) }));
    const b = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider2 has entered.', scope: scope(s.id) }));
    expect([a.newEditions, b.newEditions]).toEqual([['2028'], ['2028']]);
    must(await s.w.caci.approve(s.w.tokens.ann, a.id));
    must(await s.w.caci.approve(s.w.tokens.ann, b.id));
    expect(await labels(s)).toEqual(['2027', '2028']);
  });
});

describe('the index categories stay hidden (D12)', () => {
  it('when the edition cannot be read, nothing is asked of the model', async () => {
    const s = await setup();
    s.failFiling.value = true;
    const calls = s.w.modelCalls.length;
    expect(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider1 has entered.', scope: scope(s.id) })).toMatchObject({ ok: false, error: { error: { code: 'STORAGE_ERROR' } } });
    expect(s.w.modelCalls.length).toBe(calls);
  });

  it('they are never offered to the model, listed in browse, or named in a later preview', async () => {
    const s = await setup();
    await when(s, '2027-04-12T10:00:00Z');
    must(await s.w.caci.approve(s.w.tokens.ann, must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider1 has entered the 2027 edition.', scope: scope(s.id) })).id));
    must(await s.w.caci.approve(s.w.tokens.ann, must(await s.w.caci.propose(s.w.tokens.ann, { text: 'The start is usually at 9am.', scope: scope(s.id) })).id));
    const later = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Edition standing 2027: Rider2 has entered.', scope: scope(s.id) }));
    const asked = s.w.modelCalls.at(-1);
    const categories = /<categories>[^]*<\/categories>/.exec(asked?.messages[0]?.content as string)?.[0] ?? '';
    expect(categories).not.toContain('edition-');
    expect(JSON.stringify(later.summary)).not.toContain('edition-');
    const listed = must(await s.w.caci.categories(s.w.tokens.ann, {}, scope(s.id))) as unknown as { items: Array<{ id: string }> };
    expect(listed.items.length).toBeGreaterThan(0);
    expect(listed.items.map((c) => c.id).filter((c) => c.startsWith('edition-'))).toEqual([]);
    const g = await graph(s.w, circleGraphId(s.id));
    expect(g.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['edition-2027', 'edition-standing'])); // they are there, just hidden
  });
});
