import { describe, expect, it } from 'vitest';
import { withMonthLinks, withTypeLinks } from '../app/index.js';
import { write } from '../graph_store/index.js';
import { circleGraphId } from '../scopes/index.js';
import { PW, world, type World } from './controller.test-util.js';

// R-031 D21: a check reads what is still open through its own index, at most 100 a brain, and the model is told how many there really are.
const must = <T>(r: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!r.ok) throw new Error(`expected success: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
const NOW = Date.UTC(2027, 1, 20, 12);
const at = (n: number): string => `note-0n${n.toString(36).padStart(7, '0')}-00-aaaaaa`;
type Fact = { id: string; text: string } & Record<string, unknown>;
const TEXTS = { pulse: 'What needs my attention?', 'coming-up': 'What is coming up?', 'long-range': 'What is ahead?' };

async function brain(facts: readonly Fact[], visibility: 'shared' | 'individual' = 'shared') {
  const w: World = await world({ people: ['ann', 'bob'], checkTexts: TEXTS } as Parameters<typeof world>[0]);
  w.now.value = NOW;
  for (const name of Object.keys(w.tokens)) w.tokens[name] = must(await w.users.login({ username: name, password: PW }, { clientKey: name })).token;
  const circleId = await w.circle(1, 'ann', [['bob', 'member']], visibility);
  for (let from = 0; from < facts.length; from += 250) {
    const ops = [
      { op: 'upsertNode', partition: 'category', id: 'ride', mode: 'merge', data: { name: 'Ride' } },
      ...facts.slice(from, from + 250).flatMap(({ id, text, ...data }) => [{ op: 'upsertNode', partition: 'item', id, data: { title: text, summary: `${text}.`, ...data } }, { op: 'link', item: id, category: 'ride' }]),
    ];
    must(await write(w.graphs, withTypeLinks(withMonthLinks({ version: 1, kind: 'mutation', graphId: circleGraphId(circleId), ops } as never))));
  }
  const scope = { kind: 'circle' as const, circleId };
  const ask = async (who: string, what: Record<string, unknown>) => {
    const before = w.modelCalls.length;
    const answer = must(await w.caci.status(w.tokens[who], { scope, ...what }));
    return { answer, sent: w.modelCalls.slice(before).flatMap((c) => c.messages.map((m) => m.content)).join('\n') };
  };
  return { w, scope, ask };
}
const tasks = (n: number, from = 1): Fact[] => Array.from({ length: n }, (_, i) => ({ id: at(from + i), text: `Job number ${from + i} to do`, type: 'task' }));

describe('what is still open, in a check (R-031 D21)', () => {
  it('an open task older than 5,000 facts is in the Pulse, and its closing takes it out', async () => {
    const notes = Array.from({ length: 5000 }, (_, i) => ({ id: at(10 + i), text: `Note ${i}` }));
    const { w, scope, ask } = await brain([{ id: at(1), text: 'Toilets need to be resolved', type: 'task' }, ...notes]);
    const { sent } = await ask('bob', { check: 'pulse' });
    expect(sent).toContain('Toilets need to be resolved');
    expect(sent).toContain('circle "Circle 1": 1 still to be done, answered or paid in all; every one is among the entries below.');
    must(await w.caci.resolveFact(w.tokens.ann, { scope, id: at(1), verb: 'done' }));
    const after = (await ask('bob', { check: 'pulse' })).sent;
    expect(after).not.toContain('Toilets');
    expect(after).not.toContain('<open>');
  }, 30_000);

  it('at most 100 of one brain, the newest, before any other undated fact, with the true count', async () => {
    const { ask } = await brain([...tasks(130), { id: at(500), text: 'A plain newer note' }]);
    const { sent } = await ask('bob', { check: 'pulse' });
    const shown = [...sent.matchAll(/Job number (\d+) to do:/g)].map((m) => Number(m[1]));
    expect(shown.slice(0, 100)).toEqual(Array.from({ length: 100 }, (_, i) => 130 - i));
    expect(sent.indexOf('A plain newer note')).toBeGreaterThan(sent.indexOf('Job number 31 to do'));
    expect(sent).toContain(': 130 still to be done, answered or paid in all;');
    expect(Number(/in all; (\d+) of them/.exec(sent)?.[1] ?? 130)).toBe(new Set(shown).size);
  });

  it('what a person hid is neither shown nor counted for them, and is for everyone else', async () => {
    const { w, scope, ask } = await brain(tasks(3));
    must(await w.caci.resolveFact(w.tokens.bob, { scope, id: at(2), verb: 'clear' }));
    const bob = (await ask('bob', { check: 'pulse' })).sent;
    expect(bob).not.toContain('Job number 2 ');
    expect(bob).toContain(': 2 still to be done');
    expect((await ask('ann', { check: 'pulse' })).sent).toContain(': 3 still to be done');
  });

  it('a member of an individual circle is told only of those they may read', async () => {
    const { ask } = await brain([{ id: at(1), text: 'Order medals', type: 'task', audience: 'everyone' }, { id: at(2), text: 'Chase the sponsor', type: 'task', audience: 'organisers' }], 'individual');
    const bob = (await ask('bob', { check: 'pulse' })).sent;
    expect(bob).toContain(': 1 still to be done');
    expect(bob).not.toContain('sponsor');
    expect((await ask('ann', { check: 'pulse' })).sent).toContain(': 2 still to be done');
  });

  it('a day still decides what is shown (R-028 D8): overdue is, long overdue and beyond the window are only counted', async () => {
    const { ask } = await brain([{ id: at(3), text: 'Pay the van deposit', type: 'task', when: '2026-06-01', due: true }, { id: at(1), text: 'Return the hired van', type: 'task', when: '2027-02-01', due: true }, { id: at(2), text: 'Book the hall', type: 'task', when: '2027-09-01', due: true }]);
    const { sent, answer } = await ask('bob', { check: 'pulse' });
    expect(sent).toContain('Return the hired van');
    expect(sent).not.toMatch(/Book the hall|van deposit/);
    expect(sent).toContain(': 3 still to be done, answered or paid in all; 1 of them is among the entries below.');
    expect([answer.entriesUsed, answer.entriesOutsideWindow, answer.entriesLeftOut]).toEqual([1, 2, 0]);
  });

  it('a question, and a brain with nothing open, are sent as before', async () => {
    const { ask } = await brain(tasks(2));
    expect((await ask('bob', { text: 'Which job is number 2?' })).sent).not.toContain('<open>');
    const quiet = await brain([{ id: at(1), text: 'It starts at 9am' }]);
    expect((await quiet.ask('bob', { check: 'pulse' })).sent).not.toContain('<open>');
  });
});
