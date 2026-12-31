import { describe, expect, it } from 'vitest';
import { query, write } from '../graph_store/index.js';
import { createMemoryLedgerStore } from '../ledger/index.js';
import { world, type World } from './controller.test-util.js';

// R-031 D5, D12, D24, D25, TY-07: a task, a question or a payment request finished for everyone, by an owner or a manager, and opened again.
const must = <T>(r: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!r.ok) throw new Error(`expected success: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
const codeOf = (r: { ok: boolean; error?: unknown }) => (r.error as { error?: { code?: string } } | undefined)?.error?.code;
const NO_CIRCLE = { ok: false, error: { source: 'caci', error: { code: 'NOT_FOUND', message: 'no such circle' } } };

const idOf = (w: World, name: string): string => (w.graphIds[name] as string).slice('user-'.length);
async function brain(w: World, graphId: string) {
  const r = await query(w.graphs, { version: 1, graphId, from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000 } });
  if (!r.ok) throw new Error(r.error.message);
  const g = r.value as unknown as { nodes: Array<{ partition: string; id: string; data?: Record<string, unknown> }>; edges: Array<{ item: string; category: string }> };
  return { data: (id: string) => g.nodes.find((n) => n.id === id)?.data, filedUnder: (id: string) => g.edges.filter((e) => e.item === id).map((e) => e.category).sort() };
}

async function setup(type: { type: string; open?: true } = { type: 'task' }, visibility: 'shared' | 'individual' = 'shared') {
  const ledger = createMemoryLedgerStore();
  const w = await world({ people: ['ann', 'dan', 'bob', 'cat', 'eve'], ledger });
  const circleId = await w.circle(1, 'ann', [['dan', 'manager'], ['bob', 'member'], ['cat', 'observer']], visibility);
  const scope = { kind: 'circle', circleId };
  const made = must(await w.caci.propose(w.tokens.ann, { text: 'Toilets need to be resolved.', scope }));
  const id = must(await w.caci.approve(w.tokens.ann, made.id)).summary.newItems[0] as string;
  must(await w.caci.setFactType(w.tokens.ann, { scope, id, ...type }));
  w.now.value += 1000;
  return { w, ledger, scope, id, look: () => brain(w, `circle-${circleId}`), done: (who: string, fact = id, where: unknown = scope) => w.caci.resolveFact(w.tokens[who], { scope: where, id: fact, verb: 'done' }), reopen: (who: string, fact = id, where: unknown = scope) => w.caci.reopenFact(w.tokens[who], { scope: where, id: fact }) };
}

describe('closing a fact for everyone (R-031 D12)', () => {
  it('a manager closes it: the state and the time are written, it leaves the open index and nothing else, and the log says who', async () => {
    const { w, ledger, scope, id, look, done } = await setup();
    const before = await look();
    expect(before.filedUnder(id)).toContain('fact-type-open');
    expect(must(await done('dan'))).toEqual({ fact: { scope, id }, verb: 'done', effect: 'close', result: 'closed', changed: true });
    const after = await look();
    expect(after.data(id)).toEqual({ ...before.data(id), state: 'closed', closedAt: w.now.value });
    expect(after.filedUnder(id)).toEqual(before.filedUnder(id).filter((c) => c !== 'fact-type-open'));
    const log = (await ledger.list(scope as never, { limit: 100, cursor: null })).items[0] as unknown as Record<string, unknown>;
    expect([log.action, log.kind, log.subject, log.title, log.actor]).toEqual(['closed', 'item', id, 'Toilets need to be resolved.', idOf(w, 'dan')]);
    expect(JSON.stringify(after.data(id))).not.toContain(idOf(w, 'dan')); // who closed it is in the log only (D24)
  });

  it('closing a closed fact changes nothing and says so, also when two people press at once', async () => {
    const { w, scope, id, look, done } = await setup();
    const both = await Promise.all([done('ann'), done('dan')]);
    expect(both.map((r) => must(r).changed).sort()).toEqual([false, true]);
    const once = (await look()).data(id);
    w.now.value += 5000;
    expect(must(await done('ann')).changed).toBe(false);
    expect((await look()).data(id)).toEqual(once);
    expect(must(await w.caci.ledger(w.tokens.ann, scope)).items.filter((e) => e.action === 'closed')).toHaveLength(1);
  });

  it('opening it again leaves the fact and its links exactly as before it was closed, and is logged', async () => {
    const { w, ledger, scope, id, look, done, reopen } = await setup();
    const before = await look();
    must(await done('ann'));
    w.now.value += 1000;
    expect(must(await reopen('dan'))).toEqual({ fact: { scope, id }, changed: true });
    const after = await look();
    expect(after.data(id)).toEqual(before.data(id));
    expect(after.filedUnder(id)).toEqual(before.filedUnder(id));
    expect(must(await reopen('dan')).changed).toBe(false);
    expect((await ledger.list(scope as never, { limit: 2, cursor: null })).items.map((e) => [e.action, e.actor])).toEqual([['reopened', idOf(w, 'dan')], ['closed', idOf(w, 'ann')]]);
  });

  it('opening a fact again leaves the one that settled it alone (D25)', async () => {
    const { w, scope, id, look, done, reopen } = await setup();
    const made = must(await w.caci.propose(w.tokens.ann, { text: 'Bogs-are-us provide the toilets.', scope }));
    const by = must(await w.caci.approve(w.tokens.ann, made.id)).summary.newItems[0] as string;
    must(await done('ann'));
    must(await write(w.graphs, { version: 1, kind: 'mutation', graphId: `circle-${scope.circleId}`, ops: [{ op: 'upsertNode', partition: 'item', id, mode: 'merge', data: { settledBy: by } }] }));
    const settling = (await look()).data(by);
    must(await reopen('ann'));
    expect((await look()).data(by)).toEqual(settling);
    expect((await look()).data(id)).not.toHaveProperty('settledBy');
  });

  it('a question and a payment that was asked for can be closed; a note, an event and money already paid cannot', async () => {
    for (const type of [{ type: 'question' }, { type: 'payment', open: true as const }]) {
      const { id, done, look, reopen } = await setup(type);
      expect(must(await done('ann')).changed).toBe(true);
      must(await reopen('ann'));
      expect((await look()).filedUnder(id)).toContain('fact-type-open');
    }
    for (const type of [{ type: 'note' }, { type: 'event' }, { type: 'payment' }]) {
      const { id, done, reopen, look } = await setup(type);
      const before = (await look()).data(id);
      for (const r of [await done('ann'), await reopen('ann')]) expect(!r.ok && r.error.source === 'caci' && [r.error.error.code, r.error.error.field]).toEqual(['INVALID_INPUT', 'id']);
      expect((await look()).data(id)).toEqual(before);
    }
  });

  it('a closed fact given another type stays closed, unless that kind has no such state', async () => {
    const { w, scope, id, look, done } = await setup();
    must(await done('ann'));
    must(await w.caci.setFactType(w.tokens.ann, { scope, id, type: 'question' }));
    expect((await look()).data(id)).toMatchObject({ type: 'question', state: 'closed' });
    expect((await look()).filedUnder(id)).not.toContain('fact-type-open');
    must(await w.caci.setFactType(w.tokens.ann, { scope, id, type: 'note' }));
    expect((await look()).data(id)).not.toHaveProperty('state');
    expect((await look()).data(id)).not.toHaveProperty('closedAt');
    must(await w.caci.setFactType(w.tokens.ann, { scope, id, type: 'task' }));
    expect((await look()).filedUnder(id)).toContain('fact-type-open');
  });
});

describe('who may close and reopen (R-031 D5, TY-AC-08)', () => {
  it('a member and an observer are refused, for a real fact and a made-up one alike; nothing changes', async () => {
    for (const visibility of ['shared', 'individual'] as const) {
      const { id, look, done, reopen } = await setup({ type: 'task' }, visibility);
      const before = (await look()).data(id);
      for (const who of ['bob', 'cat']) {
        for (const act of [done, reopen]) {
          const answers = [await act(who), await act(who, 'nope')];
          expect(answers.map(codeOf), `${visibility} ${who}`).toEqual(['FORBIDDEN', 'FORBIDDEN']);
          expect(JSON.stringify(answers[0])).toBe(JSON.stringify(answers[1]));
        }
      }
      expect((await look()).data(id)).toEqual(before);
    }
  });

  it('a stranger gets the made-up-circle answer, and someone signed out is told so', async () => {
    const { w, id, done, reopen } = await setup();
    for (const act of [done, reopen]) {
      expect(await act('eve')).toEqual(NO_CIRCLE);
      expect(await act('eve', id, { kind: 'circle', circleId: 'c9999999999999999' })).toEqual(NO_CIRCLE);
      expect(codeOf(await act('nobody'))).toBe('UNAUTHENTICATED');
      expect(codeOf(await act('ann', 'nope'))).toBe('NOT_FOUND');
    }
    expect(codeOf(await w.caci.reopenFact(w.tokens.ann, { id, state: 'open' }))).toBe('INVALID_INPUT');
  });

  it('in their own brain a person may, and it is kept, not deleted as `clear` does there', async () => {
    const w = await world({ people: ['ann', 'bob'], ledger: createMemoryLedgerStore() });
    const made = must(await w.caci.propose(w.tokens.ann, { text: 'Boiler to be serviced.' }));
    const id = must(await w.caci.approve(w.tokens.ann, made.id)).summary.newItems[0] as string;
    must(await w.caci.setFactType(w.tokens.ann, { id, type: 'task' }));
    expect(must(await w.caci.resolveFact(w.tokens.ann, { id, verb: 'done' }))).toMatchObject({ result: 'closed', changed: true });
    expect((await brain(w, w.graphIds.ann as string)).data(id)).toMatchObject({ state: 'closed' });
    expect(codeOf(await w.caci.reopenFact(w.tokens.bob, { id }))).toBe('NOT_FOUND');
    expect(must(await w.caci.reopenFact(w.tokens.ann, { id })).changed).toBe(true);
  });

  it('a change log that cannot be written does not undo the closing', async () => {
    const said: string[] = [];
    const w = await world({ people: ['ann'], ledger: { ...createMemoryLedgerStore(), append: async () => { throw new Error('down'); } }, onLedgerFailure: (m: string) => said.push(m) } as never);
    const made = must(await w.caci.propose(w.tokens.ann, { text: 'Boiler to be serviced.' }));
    const id = must(await w.caci.approve(w.tokens.ann, made.id)).summary.newItems[0] as string;
    must(await w.caci.setFactType(w.tokens.ann, { id, type: 'task' }));
    expect(must(await w.caci.resolveFact(w.tokens.ann, { id, verb: 'done' })).changed).toBe(true);
    expect((await brain(w, w.graphIds.ann as string)).data(id)).toMatchObject({ state: 'closed' });
  });
});
