import { describe, expect, it } from 'vitest';
import { withTypeLinks } from '../app/index.js';
import { createEditionFiling, createMemoryEditionStore } from '../circles/index.js';
import { query, write, type StorageAdapter } from '../graph_store/index.js';
import { createMemoryLedgerStore } from '../ledger/index.js';
import type { ModelClient } from '../llm/index.js';
import { circleGraphId } from '../scopes/index.js';
import { world, type World } from './controller.test-util.js';

// Closing by a note (R-031 D12 to D15, D23, TY-03 to TY-06, T-476): what the model names is shown first, written with the note's facts in one
// write or not at all, only for an owner or a manager, read again at approval. A member's note is filed and closes nothing.
const must = <T>(r: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!r.ok) throw new Error(`expected success: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
const codeOf = (r: { ok: boolean; error?: unknown }) => (r.error as { error?: { code?: string } } | undefined)?.error?.code;
const at = (n: number): string => `note-0n${String(n).padStart(7, '0')}-00-aaaaaa`;
const [TOILETS, COACH, SIGNS] = [at(1), at(2), at(3)];
/** What the model answers for one note: the data of its facts, and which facts, by a word in them, it settles or replaces. */
interface Answer {
  readonly facts?: ReadonlyArray<Record<string, unknown>>;
  readonly closes?: readonly string[];
  readonly replaces?: readonly string[];
}
type Seed = { id: string; summary: string } & Record<string, unknown>;
const SEEDS: Seed[] = [
  { id: TOILETS, summary: 'Toilets need to be resolved', type: 'task', key: 'toilets' },
  { id: COACH, summary: 'A coach needs to be found', type: 'task' },
  { id: SIGNS, summary: 'The signs are in the shed' },
];
const DONE: Answer = { facts: [{ title: 'Toilets', summary: 'Bogs-are-us provide the toilets' }], closes: ['Toilets need'] };

async function setup(options: { seeds?: Seed[]; yearly?: boolean; captureAdapter?: (a: StorageAdapter) => StorageAdapter } = {}) {
  const answer: { value: Answer } = { value: DONE };
  /** The numbers, in one block of the message, of the lines holding each word. */
  const numbers = (content: string, block: string, words: readonly string[]): number[] => {
    const lines = (new RegExp(`<${block}>\\n([^]*?)\\n</${block}>`).exec(content)?.[1] ?? '').split('\n');
    return words.map((w) => Number(/^\[(\d+)\]/.exec(lines.find((l) => /^\[\d+\]/.test(l) && l.includes(w)) ?? '')?.[1]));
  };
  const client: ModelClient = {
    complete: async (request) => {
      const content = request.messages[0]?.content as string;
      const itemId = /note-[0-9a-z]{9}-[0-9a-z]+-[0-9a-z]+/.exec(request.system as string)?.[0] as string;
      const { facts = [], closes, replaces } = answer.value;
      const ids = facts.map((_, i) => (i === 0 ? itemId : `${itemId}-${i + 1}`));
      const ops = [
        { op: 'upsertNode', partition: 'category', id: 'ride', data: { name: 'Ride' } },
        ...facts.flatMap((data, i) => [{ op: 'upsertNode', partition: 'item', id: ids[i], data }, { op: 'link', item: ids[i], category: 'ride' }]),
      ];
      const value = { ops, ...(replaces === undefined ? {} : { replaces: numbers(content, 'existing', replaces) }), ...(closes === undefined ? {} : { closes: numbers(content, 'open', closes) }) };
      return { ok: true, value: { output: { kind: 'json', value }, usage: { inputTokens: 1, outputTokens: 1 }, model: 'demo', stopReason: 'complete' } } as never;
    },
  };
  const ledger = createMemoryLedgerStore();
  const editions = createMemoryEditionStore();
  const late: { filing?: ReturnType<typeof createEditionFiling> } = {};
  const filing = () => late.filing as ReturnType<typeof createEditionFiling>;
  const w = await world({ people: ['ann', 'dan', 'bob'], ledger, client, editions: { filing: (...a) => filing().filing(...a), start: (...a) => filing().start(...a) }, ...(options.captureAdapter === undefined ? {} : { captureAdapter: options.captureAdapter }) });
  late.filing = createEditionFiling({ circles: w.circleStore, editions, clock: () => w.now.value });
  const circleId = await w.circle(1, 'ann', [['dan', 'manager'], ['bob', 'member']]);
  if (options.yearly === true) {
    must(await w.circleStore.updateCircle(circleId, { repeats: 'yearly', updatedAt: 0 }));
    for (const label of ['2027', '2028']) must(await editions.create({ circleId, label, createdAt: 0 } as never));
  }
  const seeds = options.seeds ?? SEEDS;
  const ops = [{ op: 'upsertNode', partition: 'category', id: 'ride', data: { name: 'Ride' } }, ...seeds.flatMap(({ id, ...data }) => [{ op: 'upsertNode', partition: 'item', id, data: { title: data.summary, ...data } }, { op: 'link', item: id, category: 'ride' }])];
  must(await write(w.graphs, withTypeLinks({ version: 1, kind: 'mutation', graphId: circleGraphId(circleId), ops } as never)));
  const scope = { kind: 'circle', circleId };
  const brain = async () => {
    const r = must(await query(w.graphs, { version: 1, graphId: circleGraphId(circleId), from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000 } })) as unknown as { nodes: Array<{ id: string; partition: string; data?: Record<string, unknown> }>; edges: Array<{ item: string; category: string }> };
    return { facts: r.nodes.filter((n) => n.partition === 'item'), data: (id: string) => r.nodes.find((n) => n.id === id)?.data, open: r.edges.filter((e) => e.category === 'fact-type-open').map((e) => e.item).sort() };
  };
  const propose = async (who: string, given: Answer = DONE, text = 'Arranged with Bogs-are-us to provide the toilets.') => {
    answer.value = given;
    return must(await w.caci.propose(w.tokens[who], { text, scope }));
  };
  return { w, scope, circleId, ledger, brain, propose, // a page that shows closings always says which to leave open, if none
    approve: (who: string, id: string, input: object = {}) => w.caci.approve(w.tokens[who], id, { leaveOpen: [], ...input }) };
}
/** An adapter that counts the transactions that write, and can fail inside one. */
function watched() {
  const wrote = { value: 0 };
  const failOn: { value: string | undefined } = { value: undefined };
  const adapter = (inner: StorageAdapter): StorageAdapter => ({
    ...inner,
    transaction: (graphId, fn) => {
      let writes = false;
      return inner.transaction(graphId, async (tx) => {
        const out = await fn(new Proxy(tx, {
          get: (t, k) => {
            const v = Reflect.get(t, k) as unknown;
            if (typeof v !== 'function') return v;
            return (...args: unknown[]) => {
              if (k === failOn.value) throw new Error('disk full');
              if (/^(put|delete)/.test(String(k))) writes = true;
              return (v as (...x: unknown[]) => unknown).apply(t, args);
            };
          },
        }));
        if (writes) wrote.value += 1;
        return out;
      });
    },
  });
  return { adapter, wrote, failOn };
}
const idOf = (w: World, name: string): string => (w.graphIds[name] as string).slice('user-'.length);

describe('a note that settles something, from an owner or a manager', () => {
  it('the preview lists what would close and writes nothing; approval writes the facts, the closing and the link in one write, and logs who', async () => {
    const watch = watched();
    const s = await setup({ captureAdapter: watch.adapter });
    const before = await s.brain();
    const p = await s.propose('dan');
    expect(p.closes).toEqual([{ closing: 1, title: 'Toilets need to be resolved', summary: 'Toilets need to be resolved' }]);
    expect(p).not.toHaveProperty('maySettle');
    expect(p.text).toContain('This closes, for everyone:\n  - Toilets need to be resolved');
    expect(await s.brain()).toMatchObject({ facts: before.facts, open: [TOILETS, COACH] });
    expect(watch.wrote.value).toBe(0);
    watch.failOn.value = 'deleteEdges'; // the closing's last part fails: neither it nor the note's facts are there
    expect((await s.approve('dan', p.id)).ok).toBe(false);
    expect(await s.brain()).toMatchObject({ facts: before.facts, open: before.open });
    watch.failOn.value = undefined;
    watch.wrote.value = 0;
    const done = must(await s.approve('dan', p.id));
    expect(watch.wrote.value).toBe(1); // one atomic write (TY-03)
    expect(done.closed).toEqual([{ id: TOILETS, title: 'Toilets need to be resolved', summary: 'Toilets need to be resolved' }]);
    const after = await s.brain();
    expect(after.data(TOILETS)).toEqual({ ...before.data(TOILETS), state: 'closed', closedAt: s.w.now.value, settledBy: done.summary.newItems[0] });
    expect(after.open).toEqual([COACH]);
    const log = must(await s.w.caci.ledger(s.w.tokens.ann, s.scope)).items.filter((e) => e.action === 'closed') as unknown as Array<Record<string, unknown>>;
    expect(log).toHaveLength(1);
    const stored = (await s.ledger.list(s.scope as never, { limit: 100, cursor: null })).items.find((e) => e.action === 'closed');
    expect([stored?.subject, stored?.actor]).toEqual([TOILETS, idOf(s.w, 'dan')]);
  });

  it('approved by a page that did not say what to leave open, as one loaded before closings does: refused, nothing written, and it can still be approved', async () => {
    const s = await setup();
    const p = await s.propose('ann');
    const before = await s.brain();
    for (const input of [undefined, {}, { choices: [] }]) {
      const r = await s.w.caci.approve(s.w.tokens.ann, p.id, input);
      expect(r).toMatchObject({ ok: false, error: { error: { code: 'INVALID_INPUT', field: 'leaveOpen', message: expect.stringContaining('reload the page') } } });
    }
    expect((await s.brain()).facts).toEqual(before.facts);
    expect(must(await s.approve('ann', p.id)).closed).toHaveLength(1);
  });

  it('one left open stays open, and the facts are still filed (TY-04); a number that is not there is refused by name', async () => {
    const s = await setup();
    const p = await s.propose('ann', { ...DONE, closes: ['Toilets need', 'A coach'] });
    expect(p.closes).toHaveLength(2);
    for (const leaveOpen of [[3], [0], [1, 1], ['1'], 'x']) expect(await s.approve('ann', p.id, { leaveOpen }), JSON.stringify(leaveOpen)).toMatchObject({ ok: false, error: { error: { code: 'INVALID_INPUT', field: 'leaveOpen' } } });
    const coach = p.closes?.find((c) => c.summary.includes('coach'))?.closing as number;
    const done = must(await s.approve('ann', p.id, { leaveOpen: [coach] }));
    const after = await s.brain();
    expect([after.open, after.data(TOILETS)?.state, after.data(COACH)?.state]).toEqual([[COACH], 'closed', undefined]);
    expect(after.data(done.summary.newItems[0] as string)).toMatchObject({ summary: 'Bogs-are-us provide the toilets' });
  });

  it('an open fact replaced by one that is not open is closed, not made history (D15); replaced by an open one it stays open through it (TY-06)', async () => {
    const s = await setup();
    const p = await s.propose('ann', { facts: [{ title: 'Toilets', summary: 'Bogs-are-us provide the toilets', key: 'toilets' }], replaces: ['Toilets need'] });
    expect([p.closes?.length, p.summary.removed]).toEqual([1, []]);
    const again = await setup();
    const open = await again.propose('ann', { facts: [{ title: 'Toilets', summary: 'Six toilets are needed, not ordered', type: 'task', key: 'toilets' }], replaces: ['Toilets need'], closes: ['Toilets need'] });
    expect(open).not.toHaveProperty('closes');
    const id = must(await again.approve('ann', open.id)).summary.newItems[0] as string;
    const after = await again.brain();
    expect([after.open, after.data(TOILETS)?.state, after.data(TOILETS)?.supersededBy]).toEqual([[COACH, id].sort(), 'superseded', id]);
  });
});

describe('something changed since the preview (TY-03)', () => {
  it('what it closes was closed meanwhile: nothing is written, the new preview no longer closes it, and approving that files the note', async () => {
    const s = await setup();
    const p = await s.propose('ann');
    must(await s.w.caci.resolveFact(s.w.tokens.dan, { scope: s.scope as never, id: TOILETS, verb: 'done' }));
    const before = await s.brain();
    expect(codeOf(await s.approve('ann', p.id))).toBe('PREVIEW_CHANGED');
    expect(await s.brain()).toMatchObject({ facts: before.facts });
    const next = must(await s.w.caci.get(s.w.tokens.ann, p.id));
    expect(next).not.toHaveProperty('closes');
    expect(must(await s.approve('ann', p.id))).not.toHaveProperty('closed');
    expect((await s.brain()).data(TOILETS)).toEqual(before.data(TOILETS)); // still as the manager closed it
  });

  it('it was removed, or replaced by another note: the same; and one left open does not matter', async () => {
    const s = await setup();
    const p = await s.propose('ann');
    must(await s.w.caci.resolveFact(s.w.tokens.ann, { scope: s.scope as never, id: TOILETS, verb: 'remove' }));
    const q = await s.propose('dan', { facts: [{ title: 'x', summary: 'A coach is booked' }], closes: ['A coach'] });
    expect(codeOf(await s.approve('ann', p.id))).toBe('PREVIEW_CHANGED');
    expect((await s.brain()).data(TOILETS)).toBeUndefined(); // not brought back
    must(await s.w.caci.resolveFact(s.w.tokens.ann, { scope: s.scope as never, id: COACH, verb: 'done' }));
    expect((await s.approve('dan', q.id, { leaveOpen: [1] })).ok).toBe(true);
  });

  it('two people approve notes that settle the same task at once: it is closed once, and the other sees a new preview', async () => {
    const s = await setup();
    const [a, b] = [await s.propose('ann'), await s.propose('dan')];
    const both = await Promise.all([s.approve('ann', a.id), s.approve('dan', b.id)]);
    expect(both.map((r) => (r.ok ? 'ok' : codeOf(r))).sort()).toEqual(['PREVIEW_CHANGED', 'ok']);
    expect((await s.ledger.list(s.scope as never, { limit: 100, cursor: null })).items.filter((e) => e.action === 'closed')).toHaveLength(1);
  });
});

describe('someone who may not close (D5, D15, TY-05)', () => {
  it.each([
    ['naming it as settled', DONE],
    ['replacing it by a fact that is not open', { facts: [{ title: 'Toilets', summary: 'Bogs-are-us provide the toilets', key: 'toilets' }], replaces: ['Toilets need'] }],
  ] as const)("a member's note, %s: filed, closes nothing, and the preview says who can", async (_n, given) => {
    const s = await setup();
    const before = await s.brain();
    const p = await s.propose('bob', given);
    expect(p).not.toHaveProperty('closes');
    expect(p.maySettle).toEqual([{ title: 'Toilets need to be resolved', summary: 'Toilets need to be resolved' }]);
    expect(p.summary.removed).toEqual([]);
    expect(p.text).toContain('This may settle these; an owner or manager can mark them done:\n  - Toilets need to be resolved');
    expect(await s.approve('bob', p.id, { leaveOpen: [1] })).toMatchObject({ ok: false, error: { error: { code: 'INVALID_INPUT' } } });
    const done = must(await s.approve('bob', p.id));
    expect(done).not.toHaveProperty('closed');
    const after = await s.brain();
    expect([after.data(TOILETS), after.open]).toEqual([before.data(TOILETS), before.open]);
    expect(after.data(done.summary.newItems[0] as string)).toMatchObject({ summary: 'Bogs-are-us provide the toilets' });
  });

  it('a manager made a member between the preview and the approval: nothing is written, and the new preview says who can close it', async () => {
    const s = await setup();
    const p = await s.propose('dan');
    must(await s.w.circleStore.changeRole(s.circleId, idOf(s.w, 'dan'), 'member'));
    const before = await s.brain();
    expect(codeOf(await s.approve('dan', p.id))).toBe('PREVIEW_CHANGED');
    expect(await s.brain()).toMatchObject({ facts: before.facts });
    const next = must(await s.w.caci.get(s.w.tokens.dan, p.id));
    expect([next.closes, next.maySettle?.length]).toEqual([undefined, 1]);
    expect((await s.approve('dan', p.id)).ok).toBe(true);
    expect((await s.brain()).data(TOILETS)).not.toHaveProperty('state');
  });
});

describe('when the role cannot be read (T-479)', () => {
  it('nothing is written and the preview keeps what it closes, so a moment\'s failure is not taken for a lost right', async () => {
    const s = await setup();
    const p = await s.propose('ann');
    const real = s.w.circleStore.membershipOf.bind(s.w.circleStore);
    for (const failing of [1, 2]) {
      let reads = 0;
      s.w.circleStore.membershipOf = async (...args) => {
        reads += 1;
        if (reads === failing) throw new Error('busy');
        return real(...args);
      };
      expect((await s.approve('ann', p.id)).ok, `read ${failing}`).toBe(false);
      expect(reads, `read ${failing}`).toBe(failing);
      s.w.circleStore.membershipOf = real;
      expect(must(await s.w.caci.get(s.w.tokens.ann, p.id)).closes, `read ${failing}`).toHaveLength(1);
      expect((await s.brain()).data(TOILETS), `read ${failing}`).not.toHaveProperty('state');
    }
    expect(must(await s.approve('ann', p.id)).closed).toHaveLength(1);
  });
});

describe('a circle that repeats (D23, TY-AC-10)', () => {
  const seeds: Seed[] = [
    { id: at(1), summary: 'Toilets need to be resolved for 2027', type: 'task', edition: '2027' },
    { id: at(2), summary: 'Toilets need to be resolved for 2028', type: 'task', edition: '2028' },
  ];
  it.each([
    ['a 2027 fact closes only 2027\'s', { occurrence: '2027' }, [at(1)]],
    ['a standing fact may close either', { standing: true }, [at(1), at(2)]],
  ] as const)('%s', async (_n, level, closed) => {
    const s = await setup({ seeds, yearly: true });
    const p = await s.propose('ann', { facts: [{ title: 'Toilets', summary: 'Bogs-are-us provide the toilets', ...level }], closes: ['for 2027', 'for 2028'] });
    expect(p.closes).toHaveLength(closed.length);
    if (closed.length === 1) expect(p.text).toContain('Left open, because they are about another edition:\n  - Toilets need to be resolved for 2028');
    expect(must(await s.approve('ann', p.id)).closed?.map((c) => c.id).sort()).toEqual([...closed]);
    const after = await s.brain();
    expect([at(1), at(2)].filter((id) => after.data(id)?.state === 'closed')).toEqual([...closed]);
  });

  it('moving the new fact to the other edition changes what it closes, so the preview is read again', async () => {
    const s = await setup({ seeds, yearly: true });
    const p = await s.propose('ann', { facts: [{ title: 'Toilets', summary: 'Bogs-are-us provide the toilets', occurrence: '2027' }], closes: ['for 2027', 'for 2028'] });
    expect(codeOf(await s.approve('ann', p.id, { editions: [{ fact: 1, edition: '2028' }] }))).toBe('PREVIEW_CHANGED');
    expect(must(await s.w.caci.get(s.w.tokens.ann, p.id)).closes?.map((c) => c.summary)).toEqual(['Toilets need to be resolved for 2028']);
  });
});
