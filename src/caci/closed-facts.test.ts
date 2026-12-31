import { describe, expect, it } from 'vitest';
import { withMonthLinks, withTypeLinks } from '../app/index.js';
import { write } from '../graph_store/index.js';
import { circleGraphId } from '../scopes/index.js';
import { PW, world, type World } from './controller.test-util.js';

// R-031 D22, D23: a closed fact is in no check, for anyone; a typed question still finds it, marked closed with the date and what settled it.
const must = <T>(r: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!r.ok) throw new Error(`expected success: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
const NOW = Date.UTC(2027, 1, 20, 12);
const at = (n: number): string => `note-0n${String(n).padStart(7, '0')}-00-aaaaaa`;
const CLOSED_AT = Date.UTC(2027, 1, 8, 21);
const FACTS: Array<{ id: string; text: string; data?: Record<string, unknown> }> = [
  { id: at(1), text: 'Toilets need to be resolved', data: { type: 'task', state: 'closed', closedAt: CLOSED_AT, settledBy: at(2) } },
  { id: at(2), text: 'Bogs-are-us provide the toilets' },
  { id: at(3), text: 'Medals need to be ordered', data: { type: 'task' } },
  { id: at(4), text: 'Return the licence form', data: { type: 'task', when: '2027-02-22', due: true, state: 'closed', closedAt: CLOSED_AT } },
  { id: at(5), text: 'Insurance to be paid', data: { type: 'payment', open: true, when: '2027-02-10', due: true, state: 'closed', closedAt: CLOSED_AT } },
];
const TEXTS = { pulse: 'What needs my attention?', 'coming-up': 'What is coming up?', 'long-range': 'What is ahead?' };
async function ride(facts = FACTS): Promise<{ w: World; scope: { kind: 'circle'; circleId: string }; sent(who: string, ask: Record<string, unknown>): Promise<string> }> {
  const w = await world({ people: ['ann', 'bob', 'eve'], checkTexts: TEXTS } as Parameters<typeof world>[0]);
  w.now.value = NOW;
  for (const name of Object.keys(w.tokens)) w.tokens[name] = must(await w.users.login({ username: name, password: PW }, { clientKey: name })).token;
  const circleId = await w.circle(1, 'ann', [['bob', 'member']]);
  const ops = [
    { op: 'upsertNode', partition: 'category', id: 'ride', data: { name: 'Ride toilets' } },
    ...facts.flatMap((f) => [{ op: 'upsertNode', partition: 'item', id: f.id, data: { title: f.text, summary: `${f.text}.`, ...f.data } }, { op: 'link', item: f.id, category: 'ride' }]),
  ];
  must(await write(w.graphs, withTypeLinks(withMonthLinks({ version: 1, kind: 'mutation', graphId: circleGraphId(circleId), ops } as never))));
  const scope = { kind: 'circle' as const, circleId };
  return {
    w, scope,
    async sent(who, ask) {
      const before = w.modelCalls.length;
      must(await w.caci.status(w.tokens[who], { scope, ...ask }));
      return w.modelCalls.slice(before).flatMap((c) => c.messages.map((m) => m.content)).join('\n');
    },
  };
}

describe('a closed fact in a check and in an answer (R-031 D22)', () => {
  it('no check has it, dated or not, overdue or not, for the owner or a member; what is open stays, and nothing says some was left out', async () => {
    const { w, scope, sent } = await ride();
    for (const who of ['ann', 'bob']) {
      for (const check of Object.keys(TEXTS)) {
        const asked = await sent(who, { check });
        expect(asked, `${who} ${check}`).toContain('Medals need to be ordered');
        for (const gone of ['Toilets need to be resolved', 'licence form', 'Insurance']) expect(asked, `${who} ${check}`).not.toContain(gone);
      }
      const r = must(await w.caci.status(w.tokens[who], { scope, check: 'pulse' }));
      expect([r.entriesUsed, r.entriesLeftOut, r.entriesOutsideWindow, r.entriesResolved]).toEqual([2, 0, 0, 0]);
    }
  });

  it('a question finds it, marked closed with its date and what settled it, and its raw fields are not repeated', async () => {
    const { sent } = await ride();
    const asked = await sent('bob', { text: 'Are the toilets sorted?' });
    expect(asked).toContain('closed for everyone on 2027-02-08, no longer to be done, answered or paid; settled by: "Bogs-are-us provide the toilets."');
    expect(asked).not.toMatch(/closedAt|settledBy|state: closed/);
  });

  it('the cited fact says it is closed, not open', async () => {
    const { w, scope } = await ride(FACTS.slice(0, 1));
    const r = must(await w.caci.status(w.tokens.bob, { scope, text: 'Are the toilets sorted?' }));
    expect(r.points.flatMap((p) => p.facts)).toEqual([expect.objectContaining({ id: at(1), type: 'task', closed: true })]);
    expect(r.points.flatMap((p) => p.facts)[0]).not.toHaveProperty('open');
  });

  it('what settled it is not named once it is deleted', async () => {
    const { sent } = await ride(FACTS.filter((f) => f.id !== at(2)));
    const asked = await sent('bob', { text: 'Are the toilets sorted?' });
    expect(asked).toContain('closed for everyone on 2027-02-08');
    expect(asked).not.toContain('settled by');
  });

  it('the lists leave it out, and add it with `all`, marked closed; search says so too', async () => {
    const { w, scope } = await ride();
    expect(must(await w.caci.factsByType(w.tokens.bob, { scope, type: 'task' })).items.map((f) => f.id)).toEqual([at(3)]);
    const all = must(await w.caci.factsByType(w.tokens.bob, { scope, type: 'task', all: true }));
    expect(all.items.map((f) => [f.id, f.open, f.closed])).toEqual([[at(4), undefined, true], [at(3), true, undefined], [at(1), undefined, true]]);
    expect(must(await w.caci.factsByType(w.tokens.bob, { scope, type: 'payment', all: true })).items[0]).toMatchObject({ closed: true });
    expect(must(await w.caci.searchFacts(w.tokens.bob, { scope, text: 'toilets' })).items.map((f) => [f.id, f.closedAt])).toEqual(expect.arrayContaining([[at(1), CLOSED_AT], [at(2), undefined]]));
  });
});
