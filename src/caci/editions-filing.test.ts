import { describe, expect, it } from 'vitest';
import { createEditionFiling, createMemoryEditionStore, type EditionStore } from '../circles/index.js';
import { query, write } from '../graph_store/index.js';
import { withEditions, type FactEditionChoice } from '../app/index.js';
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
  asked: Array<{ circleId: string; at: number; zone: string }>;
}
async function setup(repeats: 'yearly' | 'weekly' | 'no' = 'yearly'): Promise<Setup> {
  const editions = createMemoryEditionStore();
  const started: string[] = [];
  const failStart = { value: false };
  const failFiling = { value: false };
  const asked: Array<{ circleId: string; at: number; zone: string }> = [];
  const late: { filing?: ReturnType<typeof createEditionFiling> } = {};
  const w = await world({
    people: ['ann', 'bob'],
    editions: {
      filing: async (circleId, at, zone) => {
        asked.push({ circleId, at, zone });
        if (failFiling.value) throw new Error('down');
        return (late.filing as ReturnType<typeof createEditionFiling>).filing(circleId, at, zone);
      },
      start: async (circleId, label, date) => {
        if (failStart.value) throw new Error('down');
        started.push(label);
        await (late.filing as ReturnType<typeof createEditionFiling>).start(circleId, label, date);
      },
    },
  });
  late.filing = createEditionFiling({ circles: w.circleStore, editions, clock: () => w.now.value });
  const id = await w.circle(1, 'ann', [['bob', 'member']], 'shared');
  if (repeats !== 'no') must(await w.circleStore.updateCircle(id, repeats === 'weekly' ? { repeats: 'weekly', weekday: 'thursday', updatedAt: 0 } : { repeats: 'yearly', updatedAt: 0 }));
  if (repeats === 'yearly') must(await editions.create({ circleId: id, label: '2027', date: '2027-06-06', createdAt: 0 }));
  return { w, id, editions, started, failStart, failFiling, asked };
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
    expect(first.editionOptions).toEqual(['2027', '2028']); // what the organiser may move a fact to (T-440)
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

describe('the organiser corrects levels and dates before approving (T-436)', () => {
  const items = async (s: Setup) => (await graph(s.w, circleGraphId(s.id))).nodes.filter((n) => n.partition === 'item');
  const late = async (s: Setup, text = 'Rider1 has entered.') => {
    await when(s, '2028-01-13T22:00:00Z');
    return must(await s.w.caci.propose(s.w.tokens.ann, { text, scope: scope(s.id) }));
  };

  it('moving a fact to an edition the circle has starts nothing, and writes it there', async () => {
    const s = await setup();
    const made = await late(s);
    expect(made.newEditions).toEqual(['2028']);
    must(await s.w.caci.approve(s.w.tokens.ann, made.id, { editions: [{ fact: 1, edition: '2027' }] }));
    expect(await labels(s)).toEqual(['2027']);
    expect(s.started).toEqual([]);
    expect((await items(s))[0]?.data).toMatchObject({ edition: '2027' });
  });

  it('making a fact standing, from a month, is written so', async () => {
    const s = await setup();
    const made = await late(s);
    must(await s.w.caci.approve(s.w.tokens.ann, made.id, { editions: [{ fact: 1, standing: true, from: '2028-03' }] }));
    expect((await items(s))[0]?.data).toMatchObject({ standing: true, from: '2028-03' });
    expect((await items(s))[0]?.data).not.toHaveProperty('edition');
    expect(await labels(s)).toEqual(['2027']);
  });

  it('a new edition is started with the date given, before the facts', async () => {
    const s = await setup();
    const made = await late(s);
    must(await s.w.caci.approve(s.w.tokens.ann, made.id, { newEditions: [{ edition: '2028', date: '2028-06-04' }] }));
    expect(await s.editions.list(s.id)).toEqual([expect.objectContaining({ label: '2027' }), expect.objectContaining({ label: '2028', date: '2028-06-04' })]);
  });

  it('a bad label, a made-up year, a bad from, a bad date or an edition not started is refused by name, and nothing is written', async () => {
    const s = await setup();
    const made = await late(s);
    const cases: Array<[object, string, string]> = [
      [{ editions: [{ fact: 1, edition: '2028-06' }] }, 'editions', 'must be a year'],
      [{ editions: [{ fact: 1, edition: '2031' }] }, 'editions', 'this circle has no 2031 edition'],
      [{ editions: [{ fact: 1, standing: true, from: 'March' }] }, 'editions', 'from must be a day'],
      [{ editions: [{ fact: 2, edition: '2027' }] }, 'editions', 'fact must be a number from 1 to 1'],
      [{ editions: [{ fact: 1, edition: '2027', standing: true }] }, 'editions', 'not both'],
      [{ editions: [{ fact: 1, edition: '2027' }], more: 1 }, 'more', 'unknown field'],
      [{ newEditions: [{ edition: '2028', date: '2029-06-04' }] }, 'newEditions', 'must be a day in 2028'],
      [{ newEditions: [{ edition: '2028', date: '2028-02-30' }] }, 'newEditions', 'must be a day in 2028'],
      [{ newEditions: [{ edition: '2029' }] }, 'newEditions', 'starts only the 2028 edition'],
      [{ newEditions: [{ edition: '2028', place: 'x' }] }, 'newEditions', 'unknown field'],
    ];
    for (const [input, field, words] of cases) {
      const r = await s.w.caci.approve(s.w.tokens.ann, made.id, input);
      expect(r, JSON.stringify(input)).toMatchObject({ ok: false, error: { error: { code: 'INVALID_INPUT', field, message: expect.stringContaining(words) } } });
    }
    expect(await items(s)).toEqual([]);
    expect(await labels(s)).toEqual(['2027']);
    expect(s.started).toEqual([]);
    must(await s.w.caci.approve(s.w.tokens.ann, made.id)); // still pending, and still as the note made it
    expect(await labels(s)).toEqual(['2027', '2028']);
  });

  it('moving a fact off the new edition and back again is allowed; moving it off means newEditions for it is refused', async () => {
    const s = await setup();
    const made = await late(s);
    expect(await s.w.caci.approve(s.w.tokens.ann, made.id, { editions: [{ fact: 1, edition: '2027' }], newEditions: [{ edition: '2028', date: '2028-06-04' }] })).toMatchObject({ ok: false, error: { error: { field: 'newEditions', message: 'approving this note starts no edition' } } });
    must(await s.w.caci.approve(s.w.tokens.ann, made.id, { editions: [{ fact: 1, edition: '2028' }], newEditions: [{ edition: '2028', date: '2028-06-04' }] }));
    expect(await s.editions.list(s.id)).toEqual([expect.objectContaining({ label: '2027' }), expect.objectContaining({ label: '2028', date: '2028-06-04' })]);
  });

  it('a retry after a failed write makes no second edition and keeps its date', async () => {
    const s = await setup();
    const made = await late(s);
    s.failStart.value = false;
    const orig = s.w.graphs.transaction.bind(s.w.graphs);
    let fail = true;
    (s.w.graphs as { transaction: typeof orig }).transaction = (async (...a: Parameters<typeof orig>) => {
      if (fail) {
        fail = false;
        throw new Error('disk full');
      }
      return orig(...a);
    }) as typeof orig;
    const first = await s.w.caci.approve(s.w.tokens.ann, made.id, { newEditions: [{ edition: '2028', date: '2028-06-04' }] });
    expect(first.ok).toBe(false);
    expect(await labels(s)).toEqual(['2027', '2028']); // made before the facts
    must(await s.w.caci.approve(s.w.tokens.ann, made.id, { newEditions: [{ edition: '2028', date: '2028-06-11' }] }));
    expect(await s.editions.list(s.id)).toEqual([expect.objectContaining({ label: '2027' }), expect.objectContaining({ label: '2028', date: '2028-06-04' })]);
    expect(await items(s)).toHaveLength(1);
  });

  it('a level change that changes what the note replaces is PREVIEW_CHANGED, writes nothing, and the new preview can then be approved', async () => {
    const s = await setup();
    must(await s.editions.create({ circleId: s.id, label: '2028', date: '2028-06-04', createdAt: 0 }));
    await when(s, '2028-03-01T10:00:00Z');
    const old = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Mum takes 2 x Tablet A a day for her blood pressure.', scope: scope(s.id) }));
    must(await s.w.caci.approve(s.w.tokens.ann, old.id));
    const change = must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Mum now takes 1 x Tablet B a day for her blood pressure.', scope: scope(s.id) }));
    expect(change.summary.removed).toHaveLength(1); // same edition, 2028: replaced
    const r = await s.w.caci.approve(s.w.tokens.ann, change.id, { editions: [{ fact: 1, edition: '2027' }] });
    expect(r).toMatchObject({ ok: false, error: { error: { code: 'PREVIEW_CHANGED' } } });
    expect(await items(s)).toHaveLength(1);
    must(await s.w.caci.approve(s.w.tokens.ann, change.id));
    const all = await items(s);
    expect(all).toHaveLength(2);
    expect(all.filter((n) => n.data?.['state'] === 'superseded')).toEqual([]); // the 2027 fact replaced nothing
  });

  it('weekly: a class on another day is refused; in a circle that does not repeat, levels are refused', async () => {
    const s = await setup('weekly');
    await when(s, '2027-01-07T21:00:00Z');
    const made = must(await s.w.caci.propose(s.w.tokens.ann, { text: "Tonight's class: Sue paid.", scope: scope(s.id) }));
    expect(await s.w.caci.approve(s.w.tokens.ann, made.id, { editions: [{ fact: 1, edition: '2027-01-08' }] })).toMatchObject({ ok: false, error: { error: { field: 'editions', message: expect.stringContaining('must be a Thursday') } } });
    must(await s.w.caci.approve(s.w.tokens.ann, made.id, { editions: [{ fact: 1, edition: '2027-01-14' }] }));
    const plain = await setup('no');
    const other = must(await plain.w.caci.propose(plain.w.tokens.ann, { text: 'Rider1 has paid.', scope: scope(plain.id) }));
    expect(await plain.w.caci.approve(plain.w.tokens.ann, other.id, { editions: [{ fact: 1, edition: '2027' }] })).toMatchObject({ ok: false, error: { error: { field: 'editions' } } });
  });
});

describe('answers read through the edition index (T-437)', () => {
  it('a status over a circle that repeats asks for its edition, with the person\'s zone, and reads its standing facts; a failure answers as before', async () => {
    const s = await setup();
    await when(s, '2027-04-12T10:00:00Z');
    must(await s.w.caci.approve(s.w.tokens.ann, must(await s.w.caci.propose(s.w.tokens.ann, { text: 'The start is usually at 9am.', scope: scope(s.id) })).id));
    s.asked.length = 0;
    const answered = must(await s.w.caci.status(s.w.tokens.ann, { text: 'When does it start?', scope: scope(s.id), timeZone: 'Europe/London' }));
    expect(s.asked).toEqual([{ circleId: s.id, at: s.w.now.value, zone: 'Europe/London' }]);
    expect(JSON.stringify(s.w.modelCalls.at(-1))).toContain('usually at 9am');
    expect(answered).toBeDefined();
    s.failFiling.value = true;
    expect((await s.w.caci.status(s.w.tokens.ann, { text: 'When does it start?', scope: scope(s.id) })).ok).toBe(true);
  });

  it('behind 250 newer facts, the standing fact still reaches the model; without the edition it would not', async () => {
    const s = await setup();
    await when(s, '2027-04-12T10:00:00Z');
    const at = (i: number) => `note-${(Date.parse('2027-01-01') + i * 60_000).toString(36).padStart(9, '0')}-00-aaaaaa`;
    const ops: unknown[] = [{ op: 'upsertNode', partition: 'category', id: 'entries', mode: 'merge', data: { name: 'Entries' } }];
    const levels: FactEditionChoice[] = [];
    for (let i = 0; i <= 250; i++) {
      ops.push({ op: 'upsertNode', partition: 'item', id: at(i), mode: 'merge', data: i === 0 ? { title: 'Usual start', summary: 'The ride usually starts at 9am.' } : { title: `Entry ${i}`, summary: `Rider${i} has entered.` } });
      ops.push({ op: 'link', item: at(i), category: 'entries', ensureNodes: false });
      levels.push(i === 0 ? { item: at(i), standing: true } : { item: at(i), edition: '2027' });
    }
    const done = await write(s.w.graphs, withEditions({ version: 1, kind: 'mutation', graphId: circleGraphId(s.id), createIfMissing: false, ops } as never, levels));
    if (!done.ok) throw new Error(done.error.message);
    must(await s.w.caci.status(s.w.tokens.ann, { text: 'Anything I should know?', scope: scope(s.id) }));
    expect(JSON.stringify(s.w.modelCalls.at(-1))).toContain('usually starts at 9am');
    s.failFiling.value = true;
    must(await s.w.caci.status(s.w.tokens.ann, { text: 'Anything I should know?', scope: scope(s.id) }));
    expect(JSON.stringify(s.w.modelCalls.at(-1))).not.toContain('usually starts at 9am');
  });
});

describe('the status request names the edition (T-438)', () => {
  it('the current edition, or the one the question names; each entry its level; a circle that does not repeat has none', async () => {
    const s = await setup();
    await when(s, '2028-03-20T10:00:00Z');
    must(await s.editions.create({ circleId: s.id, label: '2028', date: '2028-06-04', createdAt: 0 }));
    must(await s.w.caci.approve(s.w.tokens.ann, must(await s.w.caci.propose(s.w.tokens.ann, { text: 'Rider1 has paid.', scope: scope(s.id) })).id));
    must(await s.w.caci.status(s.w.tokens.ann, { text: 'Who has paid?', scope: scope(s.id), timeZone: 'Europe/London' }));
    const now = s.w.modelCalls.at(-1);
    expect(now?.messages[0]?.content).toContain('repeats every year; this request is about the 2028 edition.\n</editions>');
    expect(now?.messages[0]?.content).toContain('level: edition 2028');
    expect(now?.system).toContain('\n\nEditions\n');
    must(await s.w.caci.status(s.w.tokens.ann, { text: 'Who paid for the 2027 ride?', scope: scope(s.id) }));
    expect(s.w.modelCalls.at(-1)?.messages[0]?.content).toContain('this request is about the 2027 edition.');
    const plain = await setup('no');
    must(await plain.w.caci.status(plain.w.tokens.ann, { text: 'Who has paid?', scope: scope(plain.id) }));
    expect(JSON.stringify(plain.w.modelCalls.at(-1))).not.toContain('<editions>');
  });
});

describe('which payments may be marked as paid with a button (R-031 D17, D32)', () => {
  const pay = async (s: Setup, text: string, standing = false) => {
    const made = must(await s.w.caci.propose(s.w.tokens.ann, { text, scope: { kind: 'circle', circleId: s.id } }));
    must(await s.w.caci.approve(s.w.tokens.ann, made.id, { types: [{ fact: 1, type: 'payment', open: true }], ...(standing ? { editions: [{ fact: 1, standing: true }] } : {}) }));
  };
  const listed = async (s: Setup) => {
    const r = must(await s.w.caci.factsByType(s.w.tokens.bob, { type: 'payment', scope: { kind: 'circle', circleId: s.id } }));
    return Object.fromEntries(r.items.map((f) => [/mats/i.test(f.summary) ? 'mats' : 'hall', f.standing ?? false]));
  };
  const cited = async (s: Setup) => {
    const r = must(await s.w.caci.status(s.w.tokens.bob, { text: 'Which mats and hall money is to be paid?' }));
    const facts = r.points.flatMap((p) => p.facts);
    expect(facts.every((f) => f.type === 'payment' && f.open === true)).toBe(true);
    return Object.fromEntries(facts.map((f) => [/mats/i.test(f.summary) ? 'mats' : 'hall', f.standing ?? false]));
  };

  it('in a circle that repeats, a payment for every edition is said to be standing, in a list and in an answer; one of an edition is not', async () => {
    const s = await setup();
    await pay(s, 'Please pay £12 for the mats.');
    await pay(s, 'Please pay £40 for the hall.', true);
    expect(await listed(s)).toEqual({ mats: false, hall: true });
    expect(await cited(s)).toEqual({ mats: false, hall: true });
  });

  it('in a circle that does not repeat none is standing', async () => {
    const s = await setup('no');
    await pay(s, 'Please pay £12 for the mats.');
    expect([await listed(s), await cited(s)]).toEqual([{ mats: false }, { mats: false }]);
  });

  it('when it cannot be read whether the circle repeats, a payment with no edition counts as standing', async () => {
    const s = await setup('no');
    await pay(s, 'Please pay £12 for the mats.');
    s.failFiling.value = true;
    expect([await listed(s), await cited(s)]).toEqual([{ mats: true }, { mats: true }]);
  });
});
