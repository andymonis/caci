import { describe, expect, it } from 'vitest';
import { withMonthLinks } from '../app/index.js';
import { createEntryController, createMemoryEntryNoteStore } from '../circles/index.js';
import { query, write } from '../graph_store/index.js';
import { circleGraphId } from '../scopes/index.js';
import { world, type World } from './controller.test-util.js';

// What a member of an individual circle can reach through the CaCi controller (R-030 D12 to D16). The same questions are asked in two
// worlds: one whose brain holds facts the member may not see, and one that never held them. Every answer and every request to the model
// must be the same in both, so nothing hidden is there, and nothing says that something was left out. Each hidden fact holds the marker.

const MARKER = 'zzhidden';
const NOW = Date.UTC(2028, 4, 29, 12);

interface Fact {
  readonly id: string;
  readonly text: string;
  readonly under: readonly string[];
  readonly data?: Record<string, unknown>;
}
const at = (n: number): string => `note-0n${String(n).padStart(7, '0')}-00-aaaaaa`;
const everyone = { audience: 'everyone' };
const SHOWN: readonly Fact[] = [
  { id: at(1), text: 'The Hydra Ride starts at 9am', under: ['hydra-ride', 'start-times'], data: everyone },
  { id: at(3), text: 'The Hydra Ride is on Sunday 4 June 2028', under: ['hydra-ride'], data: { ...everyone, when: '2028-06-04' } },
  { id: at(5), text: 'The Hydra Ride started at 8am last year', under: ['hydra-ride'], data: { ...everyone, state: 'superseded', supersededBy: at(1), supersededAt: 1 } },
  { id: at(7), text: 'Bring two water bottles', under: ['kit'], data: everyone },
  // closed by a fact that is not for them (R-031 D23): that it is closed shows, what settled it does not, nor that anything did
  { id: at(11), text: 'The Hydra Ride needs toilets', under: ['hydra-ride'], data: { ...everyone, type: 'task', state: 'closed', closedAt: 3, settledBy: at(12) } },
];
const HIDDEN: readonly Fact[] = [
  { id: at(2), text: `Rider2 has paid for the Hydra Ride ${MARKER}`, under: ['hydra-ride', 'start-times', `payments-${MARKER}`], data: { audience: 'entry', entry: `entry_${MARKER}` } },
  { id: at(4), text: `The Hydra Ride sponsor ${MARKER}`, under: ['hydra-ride'], data: { audience: 'organisers' } },
  { id: at(6), text: `Hydra Ride fact with no audience ${MARKER}`, under: ['hydra-ride', 'kit'] },
  { id: at(8), text: `Hydra Ride rider dinner ${MARKER}`, under: ['hydra-ride'], data: { audience: 'entry', entry: `entry_${MARKER}`, when: '2028-06-01' } },
  { id: at(9), text: `Pay the Hydra Ride marshal ${MARKER}`, under: ['hydra-ride'], data: { audience: 'organisers', when: '2028-05-20', due: true } },
  { id: at(10), text: `The Hydra Ride start was once secret ${MARKER}`, under: ['hydra-ride'], data: { audience: 'organisers', state: 'superseded', supersededBy: at(1), supersededAt: 2 } },
  { id: at(12), text: `Bogs-are-us provide the Hydra Ride toilets ${MARKER}`, under: ['hydra-ride'], data: { audience: 'organisers' } },
];

async function ride(facts: readonly Fact[], visibility: 'individual' | 'shared' = 'individual', status = {}): Promise<{ w: World; id: string }> {
  const w = await world({ people: ['ann', 'bob', 'cat', 'dan'], directory: true, checkTexts: { pulse: 'What needs my attention?', 'coming-up': 'What is coming up?', 'long-range': 'What is ahead?' }, limits: { status } });
  w.now.value = NOW;
  for (const name of Object.keys(w.tokens)) {
    const again = await w.users.login({ username: name, password: 'correct horse 7 staple' }, { clientKey: name });
    if (!again.ok) throw new Error('login failed');
    w.tokens[name] = again.value.token;
  }
  const id = await w.circle(1, 'ann', [['bob', 'manager'], ['cat', 'member'], ['dan', 'observer']], visibility);
  const categories = [...new Set(facts.flatMap((f) => f.under))];
  const ops = [
    ...categories.map((c) => ({ op: 'upsertNode', partition: 'category', id: c, data: { name: c.replace(/-/g, ' ') } })),
    ...facts.map((f) => ({ op: 'upsertNode', partition: 'item', id: f.id, data: { title: f.text, summary: `${f.text}.`, ...f.data } })),
    ...facts.flatMap((f) => f.under.map((category) => ({ op: 'link', item: f.id, category }))),
  ];
  const done = await write(w.graphs, withMonthLinks({ version: 1, kind: 'mutation', graphId: circleGraphId(id), ops } as never));
  if (!done.ok) throw new Error(JSON.stringify(done.error));
  return { w, id };
}
const scopeOf = (id: string) => ({ kind: 'circle' as const, circleId: id });
/** Both worlds: with the hidden facts, and without them. Ids sort in time order, as minted ones do. */
const both = async (status = {}) => {
  const order = (facts: readonly Fact[]): Fact[] => [...facts].sort((a, b) => (a.id < b.id ? -1 : 1));
  return { held: await ride(order([...SHOWN, ...HIDDEN]), 'individual', status), never: await ride(order(SHOWN), 'individual', status) };
};

const ASKS = [
  ['a question about the ride', { text: 'What time does the Hydra Ride start?' }],
  ['a question about the others', { text: `Which riders have paid? ${MARKER}`.replace(` ${MARKER}`, '') }],
  ['a question naming a hidden category', { text: 'payments' }],
  ['the week\'s check', { check: 'pulse' }],
  ['the month\'s check', { check: 'coming-up' }],
  ['the year\'s check', { check: 'long-range' }],
] as const;

describe('a member\'s status, checks and search in an individual circle', () => {
  for (const who of ['cat', 'dan']) {
    for (const [name, ask] of ASKS) {
      it(`${name}, asked by ${who === 'cat' ? 'a member' : 'an observer'}, is as if the hidden facts had never been written, alone and over every brain`, async () => {
        const { held, never } = await both();
        for (const scoped of [true, false]) {
          const answers = [];
          for (const { w, id } of [held, never]) {
            const before = w.modelCalls.length;
            const r = await w.caci.status(w.tokens[who], { ...ask, ...(scoped ? { scope: scopeOf(id) } : {}) });
            const requests = w.modelCalls.slice(before);
            expect(r.ok, JSON.stringify(r)).toBe(true);
            expect(requests.length).toBeGreaterThan(0);
            expect(JSON.stringify(requests)).toContain('Hydra Ride');
            answers.push({ r, requests });
          }
          expect(JSON.stringify(answers)).not.toContain(MARKER);
          expect(answers[0]).toEqual(answers[1]);
        }
      });
    }
  }

  it('what did not fit is counted over the facts they may see', async () => {
    const { held, never } = await both({ maxTotalChars: 150 });
    const left = [];
    for (const { w, id } of [held, never]) {
      const r = await w.caci.status(w.tokens.cat, { text: 'Hydra Ride', scope: scopeOf(id) });
      if (!r.ok) throw new Error('no answer');
      left.push([r.value.entriesUsed, r.value.entriesLeftOut]);
    }
    expect(left[0]).toEqual(left[1]);
    expect(left[0]?.[1]).toBeGreaterThan(0);
  });

  it('search finds what they may see and nothing of the rest, whatever the words', async () => {
    const { held, never } = await both();
    for (const text of ['Hydra Ride', 'rider paid', MARKER, 'sponsor', 'secret start', 'water']) {
      const found = [];
      for (const { w, id } of [held, never]) found.push(await w.caci.searchFacts(w.tokens.cat, { text, scope: scopeOf(id) }));
      expect(found[0], text).toEqual(found[1]);
      expect(JSON.stringify(found)).not.toContain(MARKER);
    }
    expect((await held.w.caci.searchFacts(held.w.tokens.cat, { text: 'Hydra Ride', scope: scopeOf(held.id) }))).toMatchObject({ ok: true, value: { items: [{}, {}, {}] } });
  });

  it('the owner and a manager are sent all of it', async () => {
    const { held } = await both();
    const { w, id } = held;
    for (const who of ['ann', 'bob']) {
      const before = w.modelCalls.length;
      expect((await w.caci.status(w.tokens[who], { text: 'Tell me about the Hydra Ride', scope: scopeOf(id) })).ok).toBe(true);
      const asked = JSON.stringify(w.modelCalls.slice(before));
      for (const f of HIDDEN.filter((h) => h.data?.state === undefined)) expect(asked, f.text).toContain(f.text);
      expect(await w.caci.searchFacts(w.tokens[who], { text: 'sponsor', scope: scopeOf(id) })).toMatchObject({ ok: true, value: { items: [{ id: at(4) }] } });
    }
  });

  it('in a shared circle a member is sent exactly what the owner is, audiences or not', async () => {
    const { w, id } = await ride([...SHOWN, ...HIDDEN], 'shared');
    const sent = [];
    for (const who of ['ann', 'cat', 'dan']) {
      const before = w.modelCalls.length;
      expect((await w.caci.status(w.tokens[who], { text: 'Tell me about the Hydra Ride', scope: scopeOf(id) })).ok).toBe(true);
      sent.push(w.modelCalls.slice(before));
    }
    expect(JSON.stringify(sent[0])).toContain(MARKER);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]).toEqual(sent[0]);
  });
});

/** A cursor as whoever holds it can read it, without the fingerprint of the person (their id is drawn at random in each world). */
function opened(cursor: string | null): unknown {
  if (cursor === null) return null;
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!text.startsWith('{')) return cursor.split('.').map((part) => Buffer.from(part, 'base64url').toString('utf8'));
  const held = JSON.parse(text) as { w: string; i: number; c: string | null };
  return { view: held.w, scope: held.i, inner: opened(held.c) };
}

describe('a member\'s browsing and verbs in an individual circle', () => {
  /** Every id there is in the world with the hidden facts, and ones that are in neither. */
  const ITEMS = [...SHOWN, ...HIDDEN].map((f) => f.id);
  const CATEGORIES = [...new Set([...SHOWN, ...HIDDEN].flatMap((f) => f.under))];

  for (const who of ['cat', 'dan']) {
    it(`every browse call by ${who === 'cat' ? 'a member' : 'an observer'} answers as if the hidden facts had never been written`, async () => {
      const { held, never } = await both();
      const seen: unknown[][] = [[], []];
      for (const [n, { w, id }] of [held, never].entries()) {
        const t = w.tokens[who];
        const scope = scopeOf(id);
        const out = seen[n] as unknown[];
        out.push(await w.caci.summary(t, scope), await w.caci.mineSummary(t), await w.caci.brainScopes(t));
        for (const limit of [1, 2, 50]) {
          for (const list of [(page: object) => w.caci.categories(t, page, scope), (page: object) => w.caci.mineCategories(t, page), (page: object) => w.caci.categoryItems(t, 'hydra-ride', page, scope), (page: object) => w.caci.mineCategoryItems(t, { scope, id: 'hydra-ride' }, page)]) {
            let cursor: string | null = null;
            do {
              const r: Awaited<ReturnType<typeof list>> = await list({ limit, ...(cursor === null ? {} : { cursor }) });
              out.push(r.ok ? { ...r, value: { ...r.value, nextCursor: opened(r.value.nextCursor) } } : r);
              cursor = r.ok ? r.value.nextCursor : null;
            } while (cursor !== null);
          }
        }
        for (const c of CATEGORIES) out.push(await w.caci.categoryItems(t, c, undefined, scope), await w.caci.mineCategoryItems(t, { scope, id: c }));
        for (const i of ITEMS) out.push(await w.caci.item(t, i, scope), await w.caci.mineItem(t, { scope, id: i }));
      }
      expect(seen[0]).toEqual(seen[1]);
      expect(JSON.stringify(seen)).not.toContain(MARKER);
      expect(JSON.stringify(seen)).toContain('The Hydra Ride starts at 9am');
      expect(seen[0]?.[0]).toMatchObject({ ok: true, value: { itemCount: 4, categoryCount: 3 } });
    });
  }

  it('a closed fact says what settled it only to someone who may read that too (R-031 D23)', async () => {
    const { held } = await both();
    const { w, id } = held;
    const said = async (who: string) => (await w.caci.item(w.tokens[who], at(11), scopeOf(id)) as { value: { item: { data: Record<string, unknown> } } }).value.item.data;
    expect(await said('ann')).toMatchObject({ state: 'closed', settledBy: at(12) });
    expect(await said('cat')).toMatchObject({ state: 'closed', closedAt: 3 });
    expect(await said('cat')).not.toHaveProperty('settledBy');
    expect(JSON.stringify(await w.caci.categoryItems(w.tokens.cat, 'hydra-ride', undefined, scopeOf(id)))).not.toContain('settledBy');
  });

  it('a hidden fact, a hidden category and a made-up one get the very same answer', async () => {
    const { held } = await both();
    const { w, id } = held;
    const scope = scopeOf(id);
    const t = w.tokens.cat;
    for (const f of HIDDEN) {
      expect(await w.caci.item(t, f.id, scope), f.text).toEqual(await w.caci.item(t, 'made-up', scope));
      expect(await w.caci.resolveFact(t, { scope, id: f.id, verb: 'clear' }), f.text).toEqual(await w.caci.resolveFact(t, { scope, id: 'made-up', verb: 'clear' }));
    }
    expect(await w.caci.categoryItems(t, `payments-${MARKER}`, undefined, scope)).toEqual(await w.caci.categoryItems(t, 'made-up', undefined, scope));
    expect((await w.resolutions.list(w.graphIds.cat?.slice('user-'.length) as string, { limit: 10 })).items).toEqual([]);
  });

  it('a member can mark a fact they see as dealt with, and may not remove it or file into the brain', async () => {
    const { held } = await both();
    const { w, id } = held;
    const scope = scopeOf(id);
    expect(await w.caci.resolveFact(w.tokens.cat, { scope, id: at(7), verb: 'clear' })).toMatchObject({ ok: true, value: { result: 'hidden' } });
    expect(await w.caci.unresolveFact(w.tokens.cat, { scope, id: at(7) })).toMatchObject({ ok: true });
    expect(await w.caci.resolveFact(w.tokens.cat, { scope, id: at(7), verb: 'remove' })).toMatchObject({ ok: false, error: { error: { code: 'FORBIDDEN' } } });
    expect(await w.caci.brainScopes(w.tokens.cat)).toMatchObject({ ok: true, value: { items: [{ canCapture: true }, { canCapture: false, role: 'member' }] } });
    expect((await w.caci.propose(w.tokens.cat, { text: 'The ride starts at 5am', scope })).ok).toBe(false);
  });

  it('the owner and a manager browse all of it', async () => {
    const { held } = await both();
    const { w, id } = held;
    for (const who of ['ann', 'bob']) {
      expect(await w.caci.summary(w.tokens[who], scopeOf(id))).toMatchObject({ ok: true, value: { itemCount: 10, categoryCount: 4 } });
      for (const f of HIDDEN) expect(await w.caci.item(w.tokens[who], f.id, scopeOf(id)), f.text).toMatchObject({ ok: true, value: { item: { id: f.id } } });
    }
  });
});

describe('an entry decides what its person is shown (R-030 D9, D14, IV-04)', () => {
  const HANDLE = `entry_${MARKER.slice(0, 6)}`;
  const PAID = { id: at(20), text: 'Rider1 has paid for the Hydra Ride', under: ['payments'], data: { audience: 'entry', entry: HANDLE } };
  const THEIRS = { id: at(21), text: 'Rider2 has not paid for the Hydra Ride', under: ['payments'], data: { audience: 'entry', entry: 'entry_other1' } };
  const sees = async (w: World, who: string, id: string): Promise<string[]> => {
    const found = await w.caci.searchFacts(w.tokens[who], { text: 'Hydra Ride paid', scope: scopeOf(id) });
    if (!found.ok) throw new Error('search failed');
    const before = w.modelCalls.length;
    const answered = await w.caci.status(w.tokens[who], { text: 'Who has paid for the Hydra Ride?', scope: scopeOf(id) });
    expect(answered.ok).toBe(true);
    const asked = JSON.stringify(w.modelCalls.slice(before));
    const facts = [PAID, THEIRS].filter((f) => found.value.items.some((i) => i.id === f.id)).map((f) => f.text);
    for (const f of [PAID, THEIRS]) expect(asked.includes(f.text), `${who} ${f.text}`).toBe(facts.includes(f.text)); // the model is sent the same facts
    return facts;
  };

  it('linking shows it to them at their next request, and unlinking or a new link takes it away', async () => {
    const { w, id } = await ride([...SHOWN, PAID, THEIRS]);
    const uid = (name: string) => (w.graphIds[name] as string).slice('user-'.length);
    await w.entries.create({ circleId: id, handle: HANDLE, name: 'Rider1', createdAt: 1 });
    expect(await sees(w, 'cat', id)).toEqual([]);
    await w.entries.link(id, HANDLE, uid('cat'));
    expect(await sees(w, 'cat', id)).toEqual([PAID.text]);
    expect(await sees(w, 'ann', id)).toEqual([PAID.text, THEIRS.text]);
    await w.entries.link(id, HANDLE, uid('dan')); // an observer has no entry, even when one is linked to them
    expect(await sees(w, 'cat', id)).toEqual([]);
    expect(await sees(w, 'dan', id)).toEqual([]);
  });

  it('a new account named like an entry sees nothing of it until an organiser links it (IV-AC-05)', async () => {
    const { w, id } = await ride([...SHOWN, PAID]);
    await w.entries.create({ circleId: id, handle: HANDLE, name: 'cat', createdAt: 1 });
    expect(await sees(w, 'cat', id)).toEqual([]);
  });

  it('an entry in one circle gives nothing in another', async () => {
    const { w, id } = await ride([...SHOWN, PAID]);
    await w.entries.create({ circleId: 'c0000000000000002', handle: HANDLE, name: 'Rider1', userId: (w.graphIds.cat as string).slice('user-'.length), createdAt: 1 });
    expect(await sees(w, 'cat', id)).toEqual([]);
  });
});

describe('only organisers file into an individual brain (R-030 D10)', () => {
  const REFUSED = { ok: false, error: { source: 'caci', error: { code: 'FORBIDDEN', message: 'only an owner or a manager can file notes in this circle' } } };
  const NOTE = { text: 'The Hydra Ride starts at 5am' };
  const count = async (w: World, id: string): Promise<number> => {
    const r = await w.caci.summary(w.tokens.ann, scopeOf(id));
    return r.ok ? r.value.itemCount : -1;
  };

  it('a member and an observer are told so in plain words, and the model is not asked', async () => {
    const { w, id } = await ride(SHOWN);
    const before = w.modelCalls.length;
    for (const who of ['cat', 'dan']) expect(await w.caci.propose(w.tokens[who], { ...NOTE, scope: scopeOf(id) })).toEqual(REFUSED);
    expect(await w.caci.propose(w.tokens.cat, { ...NOTE, scope: scopeOf('c0000000000000099') })).toMatchObject({ ok: false, error: { error: { code: 'NOT_FOUND', message: 'no such circle' } } });
    expect(w.modelCalls.length).toBe(before);
    for (const who of ['ann', 'bob']) expect((await w.caci.propose(w.tokens[who], { ...NOTE, scope: scopeOf(id) })).ok).toBe(true);
  });

  it('someone demoted, or whose circle is closed, between the preview and the approval is refused, and nothing is written', async () => {
    for (const [who, change] of [
      ['bob', async (w: World, id: string) => w.circleStore.changeRole(id, (w.graphIds.bob as string).slice(5), 'member')],
      ['cat', async (w: World, id: string) => w.circleStore.updateCircle(id, { visibility: 'individual', updatedAt: 1 })],
    ] as const) {
      const { w, id } = await ride(SHOWN, who === 'bob' ? 'individual' : 'shared');
      const made = await w.caci.propose(w.tokens[who], { ...NOTE, scope: scopeOf(id) });
      if (!made.ok) throw new Error('no proposal');
      const before = await count(w, id);
      await change(w, id);
      expect(await w.caci.approve(w.tokens[who], made.value.id), who).toEqual(REFUSED);
      expect(await w.caci.approve(w.tokens[who], made.value.id), who).toMatchObject({ ok: false, error: { error: { code: 'NOT_FOUND' } } }); // it was discarded
      expect(await count(w, id)).toBe(before);
    }
  });

  it('in a shared circle nothing is different: a member files, an observer gets the one not-found', async () => {
    const { w, id } = await ride(SHOWN, 'shared');
    expect((await w.caci.propose(w.tokens.cat, { ...NOTE, scope: scopeOf(id) })).ok).toBe(true);
    expect(await w.caci.propose(w.tokens.dan, { ...NOTE, scope: scopeOf(id) })).toMatchObject({ ok: false, error: { error: { code: 'NOT_FOUND', message: 'no such circle' } } });
  });
});

describe('a note filed by an organiser reaches the people it is for (R-030 D8, D11, D13)', () => {
  const setUp = async () => {
    const { w, id } = await ride(SHOWN);
    const uid = (name: string) => (w.graphIds[name] as string).slice('user-'.length);
    await w.entries.create({ circleId: id, handle: 'entry_rider1', name: 'Rider1', userId: uid('cat'), createdAt: 1 });
    await w.entries.create({ circleId: id, handle: 'entry_rider2', name: 'Rider2', createdAt: 1 });
    const file = async (text: string) => {
      const made = await w.caci.propose(w.tokens.ann, { text, scope: scopeOf(id) });
      if (!made.ok) throw new Error(JSON.stringify(made.error));
      return made.value;
    };
    const texts = async (who: string) => {
      const r = await w.caci.searchFacts(w.tokens[who], { text: 'Rider1 Rider2 Rider9 paid taken ride bring', scope: scopeOf(id), limit: 50 });
      return r.ok ? r.value.items.map((i) => i.summary) : [];
    };
    return { w, id, file, texts };
  };

  it('each person sees their own payment, everyone the details, and only the organisers the money', async () => {
    const { w, file, texts } = await setUp();
    const made = await file('Rider1 and Rider2 have entered and paid. Please bring a spare tube. 70 pounds taken.');
    expect(made.audiences).toEqual([
      { fact: 1, title: expect.any(String), summary: 'Rider1 has entered and paid.', audience: 'entry', entry: { handle: 'entry_rider1', name: 'Rider1' } },
      { fact: 2, title: expect.any(String), summary: 'Rider2 has entered and paid.', audience: 'entry', entry: { handle: 'entry_rider2', name: 'Rider2' } },
      { fact: 3, title: expect.any(String), summary: 'Please bring a spare tube.', audience: 'everyone' },
      { fact: 4, title: expect.any(String), summary: '70 pounds taken.', audience: 'organisers' },
    ]);
    expect(made.text).toContain('Rider1 has entered and paid.: Rider1 and the organisers');
    expect((await w.caci.approve(w.tokens.ann, made.id)).ok).toBe(true);
    const cat = await texts('cat');
    expect(cat).toContain('Rider1 has entered and paid.');
    expect(cat).toContain('Please bring a spare tube.');
    expect(JSON.stringify(cat)).not.toMatch(/Rider2|taken/);
    expect(JSON.stringify(await texts('dan'))).not.toMatch(/Rider1|Rider2|taken/);
    expect(JSON.stringify(await texts('bob'))).toMatch(/Rider2.*/);
    expect(await texts('bob')).toContain('70 pounds taken.');
  });

  it('a name with no entry, and a detail that names a member, stay with the organisers (IV-AC-04)', async () => {
    const { w, file, texts } = await setUp();
    const unknown = await file('Rider9 has paid.');
    expect(unknown.audiences?.[0]).toMatchObject({ audience: 'organisers', unknownName: 'Rider9' });
    const naming = await file('Please bring cakes with cat to the ride.');
    expect(naming.audiences?.[0]).toMatchObject({ audience: 'organisers', names: ['cat'] });
    for (const p of [unknown, naming]) expect((await w.caci.approve(w.tokens.ann, p.id)).ok).toBe(true);
    for (const who of ['cat', 'dan']) expect(JSON.stringify(await texts(who))).not.toMatch(/Rider9|cakes/);
    expect(JSON.stringify(await texts('ann'))).toMatch(/Rider9/);
  });

  it('the model is sent the note and what the brain holds, and neither the handles nor the people', async () => {
    const { w, file } = await setUp();
    const before = w.modelCalls.length;
    await file('Please bring a spare tube.');
    const sent = JSON.stringify(w.modelCalls.slice(before));
    for (const secret of ['entry_rider1', 'Rider1', 'Rider2', '"cat"']) expect(sent, secret).not.toContain(secret);
  });

  it('when the names cannot be read nothing is filed and the model is not asked', async () => {
    const { w, id } = await ride(SHOWN);
    const list = w.entries.list;
    w.entries.list = async () => { throw new Error('/secret'); };
    const before = w.modelCalls.length;
    const r = await w.caci.propose(w.tokens.ann, { text: 'x y z', scope: scopeOf(id) });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('secret');
    expect(w.modelCalls.length).toBe(before);
    w.entries.list = list;
    expect((await w.caci.propose(w.tokens.ann, { text: 'x y z', scope: scopeOf(id) })).ok).toBe(true);
  });

  it('in a shared circle and in one\'s own brain nothing is marked', async () => {
    const { w, id } = await ride(SHOWN, 'shared');
    for (const scope of [scopeOf(id), undefined]) {
      const made = await w.caci.propose(w.tokens.ann, { text: 'Rider1 and Rider2 have paid.', ...(scope === undefined ? {} : { scope }) });
      expect(made.ok && 'audiences' in made.value).toBe(false);
      expect(JSON.stringify(made)).not.toContain('audience');
    }
  });
});

describe('an organiser says who a fact is for before approving (R-030 D12, D13)', () => {
  const setUp = async (extra: readonly Fact[] = []) => {
    const { w, id } = await ride([...SHOWN, ...extra]);
    const uid = (name: string) => (w.graphIds[name] as string).slice('user-'.length);
    await w.entries.create({ circleId: id, handle: 'entry_rider1', name: 'Rider1', userId: uid('cat'), createdAt: 1 });
    const file = async (text: string) => {
      const made = await w.caci.propose(w.tokens.ann, { text, scope: scopeOf(id) });
      if (!made.ok) throw new Error(JSON.stringify(made.error));
      return made.value;
    };
    const approve = (proposal: string, input?: unknown) => w.caci.approve(w.tokens.ann, proposal, input);
    /** Every fact of the brain as `[summary, audience, entry]`, read from the store. */
    const facts = async () => {
      const r = await query(w.graphs, { version: 1, graphId: circleGraphId(id), from: { all: true }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: 100 } });
      return r.ok && 'nodes' in r.value ? r.value.nodes.map((n) => [n.data?.summary, n.data?.audience, n.data?.entry, n.data?.state]) : [];
    };
    const names = async () => (await w.entries.list(id)).map((e) => e.name);
    return { w, id, file, approve, facts, names };
  };
  const code = (r: { ok: boolean; error?: unknown }) => (r.ok ? 'ok' : (r.error as { error: { code: string; field?: string } }).error.code);

  it('a held-back fact can be given to everyone, and any fact to an entry or to the organisers', async () => {
    const { file, approve, facts } = await setUp();
    const made = await file('Please bring cakes with cat to the ride. Rider1 has paid. Helmets are needed.');
    expect(made.audiences?.map((a) => a.audience)).toEqual(['organisers', 'entry', 'everyone']);
    expect(code(await approve(made.id, { audiences: [{ fact: 1, audience: 'everyone' }, { fact: 2, audience: 'organisers' }, { fact: 3, audience: 'entry', entry: 'entry_rider1' }] }))).toBe('ok');
    const all = await facts();
    expect(all).toContainEqual(['Please bring cakes with cat to the ride.', 'everyone', undefined, undefined]);
    expect(all).toContainEqual(['Rider1 has paid.', 'organisers', undefined, undefined]);
    expect(all).toContainEqual(['Helmets are needed.', 'entry', 'entry_rider1', undefined]);
  });

  it('a name with no entry makes one, once for two facts, linked to nobody; without the word of an organiser none is made', async () => {
    const { w, id, file, approve, facts, names } = await setUp();
    const left = await file('Rider8 has paid.');
    expect(code(await approve(left.id))).toBe('ok');
    expect(await names()).toEqual(['Rider1']);
    const made = await file('Rider9 has entered. Rider9 has paid.');
    expect(made.audiences?.map((a) => a.unknownName)).toEqual(['Rider9', 'Rider9']);
    expect(code(await approve(made.id, { audiences: [{ fact: 1, audience: 'entry', name: 'Rider9' }, { fact: 2, audience: 'entry', name: ' rider9 ' }] }))).toBe('ok');
    expect(await names()).toEqual(['Rider1', 'Rider9']);
    const entry = await w.entries.findByName(id, 'Rider9');
    expect(entry).toEqual({ circleId: id, handle: expect.stringMatching(/^entry_[a-z0-9]{6}$/), name: 'Rider9', createdAt: NOW });
    const theirs = (await facts()).filter((f) => f[1] === 'entry');
    expect(theirs).toEqual([['Rider9 has entered.', 'entry', entry?.handle, undefined], ['Rider9 has paid.', 'entry', entry?.handle, undefined]]);
    const named = await file('Rider1 has cancelled.');
    expect(code(await approve(named.id, { audiences: [{ fact: 1, audience: 'entry', name: 'RIDER1' }] }))).toBe('ok'); // the name of an entry is that entry
    expect(await names()).toEqual(['Rider1', 'Rider9']);
  });

  it('refuses anything that is not exact, and then nothing is written, no entry is made, and it can still be approved', async () => {
    const { w, file, approve, facts, names } = await setUp();
    await w.entries.create({ circleId: 'c0000000000000002', handle: 'entry_other1', name: 'Elsewhere', createdAt: 1 });
    const made = await file('Rider9 has paid.');
    const before = await facts();
    const good = { fact: 1, audience: 'entry', name: 'Rider9' };
    for (const audiences of [
      'x', [1], [{ fact: 1 }], [{ audience: 'everyone' }], [{ fact: 0, audience: 'everyone' }], [{ fact: 2, audience: 'everyone' }], [{ fact: 1.5, audience: 'everyone' }], [{ fact: 1, audience: 'members' }],
      [{ fact: 1, audience: 'entry' }], [{ fact: 1, audience: 'entry', entry: 'entry_rider1', name: 'Rider1' }], [{ fact: 1, audience: 'everyone', entry: 'entry_rider1' }], [{ fact: 1, audience: 'entry', entry: 'entry_zzzzzz' }],
      [{ fact: 1, audience: 'entry', entry: 'entry_other1' }], [{ fact: 1, audience: 'entry', entry: 'nonsense' }], [{ fact: 1, audience: 'entry', name: '' }], [{ fact: 1, audience: 'entry', name: 'everyone' }],
      [good, { fact: 1, audience: 'everyone' }], [good, { fact: 7, audience: 'everyone' }], [{ ...good, userId: 'u1' }], Array.from({ length: 21 }, (_, i) => ({ fact: i + 1, audience: 'everyone' })),
    ]) {
      const r = await approve(made.id, { audiences });
      expect(r, JSON.stringify(audiences)).toMatchObject({ ok: false, error: { source: 'caci', error: { code: 'INVALID_INPUT', field: 'audiences' } } });
    }
    expect(code(await approve(made.id, { audiences: [good], choices: [{ conflict: 1, use: 'new' }] }))).toBe('INVALID_INPUT'); // a bad choice, found before the entry is made
    expect(code(await approve(made.id, { audience: [] }))).toBe('INVALID_INPUT');
    expect(await facts()).toEqual(before);
    expect(await names()).toEqual(['Rider1']);
    expect(code(await approve(made.id, { audiences: [good] }))).toBe('ok');
    expect(await names()).toEqual(['Rider1', 'Rider9']);
  });

  it('when it changes what is replaced, nothing is written until the new preview has been read and approved', async () => {
    const OLD = { id: at(30), text: 'Parking with cat costs 5 pounds', under: ['parking'], data: { audience: 'everyone', key: 'parking cat' } };
    const { w, file, approve, facts } = await setUp([OLD]);
    const made = await file('Parking with cat now costs 6 pounds.');
    expect(made.audiences?.[0]).toMatchObject({ audience: 'organisers', names: ['cat'] });
    expect(made.summary.removed).toEqual([]);
    expect(made.text).toContain('Not replaced');
    const before = await facts();
    expect(code(await approve(made.id, { audiences: [{ fact: 1, audience: 'everyone' }] }))).toBe('PREVIEW_CHANGED');
    expect(await facts()).toEqual(before);
    const again = await w.caci.get(w.tokens.ann, made.id);
    expect(again).toMatchObject({ ok: true, value: { id: made.id, expiresAt: made.expiresAt, audiences: [{ audience: 'everyone' }], summary: { removed: [{ id: OLD.id }] } } });
    expect(code(await approve(made.id))).toBe('ok');
    const after = await facts();
    expect(after).toContainEqual(['Parking with cat costs 5 pounds.', 'everyone', undefined, 'superseded']);
    expect(after).toContainEqual(['Parking with cat now costs 6 pounds.', 'everyone', undefined, undefined]);
  });

  it('a write that fails can be tried again, and the entry is not made twice', async () => {
    const { w, id, file, approve, facts, names } = await setUp();
    const made = await file('Rider9 has paid.');
    const real = w.graphs.transaction;
    const broken = w.graphs as { transaction: typeof real };
    broken.transaction = async (graphId, fn) => real.call(w.graphs, graphId, (tx) => fn({ ...tx, putNodes: async () => { throw new Error('disk full'); } })) as never;
    expect((await approve(made.id, { audiences: [{ fact: 1, audience: 'entry', name: 'Rider9' }] })).ok).toBe(false);
    broken.transaction = real;
    const handle = (await w.entries.findByName(id, 'Rider9'))?.handle;
    expect(handle).toBeDefined();
    expect(code(await approve(made.id))).toBe('ok');
    expect(await names()).toEqual(['Rider1', 'Rider9']);
    expect(await facts()).toContainEqual(['Rider9 has paid.', 'entry', handle, undefined]);
  });

  it('when someone else makes an entry with the name first, the fact goes to theirs, after the preview is read again', async () => {
    const { w, id, file, approve, facts } = await setUp();
    const made = await file('Rider9 has paid.');
    const { findByName } = w.entries;
    w.entries.findByName = async (c, n) => { // they make it between our look and our write
      const found = await findByName(c, n);
      w.entries.findByName = findByName;
      await w.entries.create({ circleId: id, handle: 'entry_theirs', name: 'RIDER9', createdAt: 1 });
      return found;
    };
    expect(code(await approve(made.id, { audiences: [{ fact: 1, audience: 'entry', name: 'Rider9' }] }))).toBe('PREVIEW_CHANGED');
    expect(await w.caci.get(w.tokens.ann, made.id)).toMatchObject({ ok: true, value: { audiences: [{ entry: { handle: 'entry_theirs', name: 'RIDER9' } }] } });
    expect(code(await approve(made.id))).toBe('ok');
    expect(await facts()).toContainEqual(['Rider9 has paid.', 'entry', 'entry_theirs', undefined]);
    expect((await w.entries.list(id)).length).toBe(2);
  });

  it('a circle that has all the entries it may have says so, and nothing is written', async () => {
    const { w, file, approve, facts } = await setUp();
    const made = await file('Rider9 has paid.');
    const before = await facts();
    const { create } = w.entries;
    w.entries.create = async () => ({ ok: false, error: { code: 'LIMIT_REACHED', message: 'a circle may have at most 500 entries' } });
    expect(code(await approve(made.id, { audiences: [{ fact: 1, audience: 'entry', name: 'Rider9' }] }))).toBe('LIMIT_REACHED');
    expect(await facts()).toEqual(before);
    w.entries.create = create;
  });

  it('only whoever made the proposal, while still an organiser, may; and it means nothing in a shared circle or one\'s own brain', async () => {
    const { w, id, file } = await setUp();
    const made = await file('Rider9 has paid.');
    for (const who of ['bob', 'cat']) expect(code(await w.caci.approve(w.tokens[who], made.id, { audiences: [{ fact: 1, audience: 'everyone' }] }))).toBe('NOT_FOUND');
    await w.circleStore.changeRole(id, (w.graphIds.bob as string).slice(5), 'owner');
    await w.circleStore.changeRole(id, (w.graphIds.ann as string).slice(5), 'member');
    expect(code(await w.caci.approve(w.tokens.ann, made.id, { audiences: [{ fact: 1, audience: 'entry', name: 'Rider9' }] }))).toBe('FORBIDDEN');
    expect((await w.entries.list(id)).map((e) => e.name)).toEqual(['Rider1']);
    const own = await w.caci.propose(w.tokens.ann, { text: 'Bring cakes.' });
    if (!own.ok) throw new Error('no proposal');
    expect(await w.caci.approve(w.tokens.ann, own.value.id, { audiences: [{ fact: 1, audience: 'everyone' }] })).toMatchObject({ ok: false, error: { error: { code: 'INVALID_INPUT', field: 'audiences' } } });
    expect(code(await w.caci.approve(w.tokens.ann, own.value.id))).toBe('ok');
  });
});

it('a comment on an entry reaches no model and no graph, whoever asks and whatever is filed after it (IV-AC-06)', async () => {
  const { w, id } = await ride(SHOWN);
  const uid = (w.graphIds.cat as string).slice('user-'.length);
  await w.entries.create({ circleId: id, handle: 'entry_rider1', name: 'Rider1', userId: uid, createdAt: 1 });
  const c = createEntryController({ users: w.users, directory: { get: async () => undefined }, circles: w.circleStore, entries: w.entries, notes: createMemoryEntryNoteStore() });
  const whole = () => query(w.graphs, { version: 1, graphId: circleGraphId(id), from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 200 } });
  const before = await whole();
  expect((await c.addNote(w.tokens.cat, id, 'entry_rider1', { text: `I have paid ${MARKER}` })).ok).toBe(true);
  expect(await whole()).toEqual(before);
  for (const who of ['ann', 'cat']) {
    expect((await w.caci.status(w.tokens[who], { text: 'Has Rider1 paid for the Hydra Ride?', scope: scopeOf(id) })).ok).toBe(true);
    expect((await w.caci.status(w.tokens[who], { check: 'pulse' })).ok).toBe(true);
  }
  const made = await w.caci.propose(w.tokens.ann, { text: 'Rider1 is coming to the Hydra Ride.', scope: scopeOf(id) });
  expect(made.ok && (await w.caci.approve(w.tokens.ann, made.value.id)).ok).toBe(true);
  expect(w.modelCalls.length).toBeGreaterThan(4);
  expect(JSON.stringify(w.modelCalls)).not.toContain(MARKER);
  expect(JSON.stringify(await whole())).not.toContain(MARKER);
});
