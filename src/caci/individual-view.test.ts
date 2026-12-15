import { describe, expect, it } from 'vitest';
import { withMonthLinks } from '../app/index.js';
import { write } from '../graph_store/index.js';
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
];
const HIDDEN: readonly Fact[] = [
  { id: at(2), text: `Rider2 has paid for the Hydra Ride ${MARKER}`, under: ['hydra-ride', 'start-times', `payments-${MARKER}`], data: { audience: 'entry', entry: `entry_${MARKER}` } },
  { id: at(4), text: `The Hydra Ride sponsor ${MARKER}`, under: ['hydra-ride'], data: { audience: 'organisers' } },
  { id: at(6), text: `Hydra Ride fact with no audience ${MARKER}`, under: ['hydra-ride', 'kit'] },
  { id: at(8), text: `Hydra Ride rider dinner ${MARKER}`, under: ['hydra-ride'], data: { audience: 'entry', entry: `entry_${MARKER}`, when: '2028-06-01' } },
  { id: at(9), text: `Pay the Hydra Ride marshal ${MARKER}`, under: ['hydra-ride'], data: { audience: 'organisers', when: '2028-05-20', due: true } },
  { id: at(10), text: `The Hydra Ride start was once secret ${MARKER}`, under: ['hydra-ride'], data: { audience: 'organisers', state: 'superseded', supersededBy: at(1), supersededAt: 2 } },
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
    expect((await held.w.caci.searchFacts(held.w.tokens.cat, { text: 'Hydra Ride', scope: scopeOf(held.id) }))).toMatchObject({ ok: true, value: { items: [{}, {}] } });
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
