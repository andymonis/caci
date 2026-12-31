import { describe, expect, it } from 'vitest';
import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';
import { createGraph, write, type Mutation } from '../graph_store/index.js';
import { createDemoModelClient, createLlm, type ModelRequest } from '../llm/index.js';
import { SHIPPED_CONTROLS } from '../llm/testing/shipped-controls.test-util.js';
import { viewOfGraph } from '../scopes/index.js';
import { createController, MAX_OPEN_SHOWN, withTypeLinks } from '../app/index.js';

// Filing is shown what is still open (R-031 D21, D23, T-475): through the index, newest first, at most 40, and only what the filer may read.
const at = (n: number): string => `note-0n${n.toString(36).padStart(7, '0')}-00-aaaaaa`;
type Fact = { id: string } & Record<string, unknown>;
async function brain(facts: readonly Fact[]) {
  const adapter = createMemoryAdapter();
  await createGraph(adapter, 'g');
  for (let from = 0; from < facts.length; from += 200) {
    const ops = [{ op: 'upsertNode', partition: 'category', id: 'misc', mode: 'merge', data: { name: 'Misc' } }, ...facts.slice(from, from + 200).flatMap(({ id, ...data }) => [{ op: 'upsertNode', partition: 'item', id, mode: 'merge', data }, { op: 'link', item: id, category: 'misc' }])];
    const r = await write(adapter, withTypeLinks({ version: 1, kind: 'mutation', graphId: 'g', ops } as unknown as Mutation));
    if (!r.ok) throw new Error(r.error.message);
  }
  const requests: ModelRequest[] = [];
  const demo = createDemoModelClient();
  const llm = createLlm({ controls: SHIPPED_CONTROLS, client: { complete: (r) => (requests.push(r), demo.complete(r)) } });
  const controller = createController({ adapter, llm });
  const shown = async (options?: Parameters<typeof controller.propose>[2]): Promise<string[]> => {
    const r = await controller.propose('g', { kind: 'text', text: 'Bogs-are-us confirmed for June.' }, options);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const block = /<open>\n([^]*?)\n<\/open>/.exec(requests.at(-1)?.messages[0]?.content as string);
    return block === null ? [] : (block[1] as string).split('\n');
  };
  return { shown, requests };
}

describe('what is still open, shown when a note is filed', () => {
  it('open tasks, questions and payment requests, newest first, though they share no word with the note; nothing closed, replaced or paid', async () => {
    const { shown } = await brain([
      { id: at(1), summary: 'Toilets need to be resolved', type: 'task' }, { id: at(2), summary: 'What are our costs?', type: 'question', edition: '2028' }, { id: at(3), title: 'Pay £8', type: 'payment', open: true },
      { id: at(4), summary: 'Medals', type: 'task', state: 'closed', closedAt: 1 }, { id: at(5), summary: 'Signs', type: 'task', state: 'superseded', supersededBy: at(1) }, { id: at(6), summary: 'Omar has paid', type: 'payment' }, { id: at(7), summary: 'It starts at 9am' },
    ]);
    expect(await shown()).toEqual(['[1] payment: Pay £8', '[2] question: What are our costs? (edition 2028)', '[3] task: Toilets need to be resolved']);
  });

  it('at most 40, and one older than 5,000 facts among them when it is one of few', async () => {
    const many = await brain(Array.from({ length: 60 }, (_, i) => ({ id: at(i + 1), summary: `Job ${i + 1}`, type: 'task' })));
    const lines = await many.shown();
    expect([lines.length, lines[0], lines.at(-1)]).toEqual([MAX_OPEN_SHOWN, '[1] task: Job 60', '[40] task: Job 21']);
    const old = await brain([{ id: at(1), summary: 'Toilets need to be resolved', type: 'task' }, ...Array.from({ length: 5000 }, (_, i) => ({ id: at(i + 2), summary: `Note ${i}` }))]);
    expect(await old.shown()).toEqual(['[1] task: Toilets need to be resolved']);
  }, 30_000);

  it('only what the person filing may read', async () => {
    const { shown, requests } = await brain([{ id: at(1), summary: 'Order medals', type: 'task', audience: 'everyone' }, { id: at(2), summary: 'Chase the zzsponsor', type: 'task', audience: 'organisers' }]);
    expect(await shown({ reader: (adapter) => viewOfGraph(adapter, 'g', (data) => data?.['audience'] === 'everyone') })).toEqual(['[1] task: Order medals']);
    expect(/<open>[^]*<\/open>/.exec(JSON.stringify(requests.at(-1)))?.[0]).not.toContain('zzsponsor');
    expect(await shown()).toHaveLength(2);
  });

  it('nothing open: the request has no such list', async () => {
    const { shown, requests } = await brain([{ id: at(1), summary: 'It starts at 9am' }]);
    expect(await shown()).toEqual([]);
    expect(JSON.stringify(requests)).not.toMatch(/closes|<open>/);
  });
});
