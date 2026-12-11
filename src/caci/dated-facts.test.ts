import { describe, expect, it } from 'vitest';
import { query } from '../graph_store/index.js';
import { world } from './controller.test-util.js';

// R-028 D7, D12, D13 through the CaCi controller and the demo model: a dated note is linked to its month, the person sees the
// date and never the month link, and a verb delete tidies a month left empty.
const must = <T>(r: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!r.ok) throw new Error(`expected success: ${JSON.stringify(r.error)}`);
  return r.value as T;
};

async function graph(w: Awaited<ReturnType<typeof world>>, graphId: string) {
  const r = await query(w.graphs, { version: 1, graphId, from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 1000 } });
  if (!r.ok) throw new Error(r.error.message);
  return r.value as { nodes: Array<{ partition: string; id: string; data?: Record<string, unknown> }>; edges: Array<{ item: string; category: string }> };
}

describe('a dated note through the CaCi controller (R-028)', () => {
  it('the demo model dates it, the view shows the date and hides the month link, and approving writes the link', async () => {
    const w = await world({ people: ['ann'] });
    const made = must(await w.caci.propose(w.tokens.ann, { text: 'Water bill of £86 is due by 1 February 2027.', timeZone: 'Europe/London' }));
    expect(made.summary.facts.map((f) => f.date)).toEqual(['1 Feb 2027 (due)']);
    expect(JSON.stringify(made.operations)).not.toContain('when-');
    expect(made.text).toContain('Dates:');
    must(await w.caci.approve(w.tokens.ann, made.id));
    const g = await graph(w, w.graphIds.ann as string);
    const bill = g.nodes.find((n) => n.partition === 'item');
    expect(bill?.data).toMatchObject({ when: '2027-02-01', due: true });
    expect(g.edges.some((e) => e.item === bill?.id && e.category === 'when-2027-02')).toBe(true);
    expect(g.nodes.find((n) => n.id === 'when-2027-02')?.data).toEqual({ name: 'February 2027' });
  });

  it('clearing the only fact of a month removes the month category with it', async () => {
    const w = await world({ people: ['ann'] });
    const made = must(await w.caci.propose(w.tokens.ann, { text: 'Water bill of £86 is due by 1 February 2027.' }));
    must(await w.caci.approve(w.tokens.ann, made.id));
    const bill = (await graph(w, w.graphIds.ann as string)).nodes.find((n) => n.partition === 'item');
    must(await w.caci.resolveFact(w.tokens.ann, { id: bill?.id, verb: 'clear' }));
    expect((await graph(w, w.graphIds.ann as string)).nodes.map((n) => n.id)).not.toContain('when-2027-02');
  });

  it('a note with no explicit date is not dated', async () => {
    const w = await world({ people: ['ann'] });
    const made = must(await w.caci.propose(w.tokens.ann, { text: 'Bought bread and eggs.' }));
    expect(made.summary.facts.every((f) => f.date === undefined)).toBe(true);
    expect(made.text).not.toContain('Dates:');
  });
});
