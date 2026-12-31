import { describe, expect, it } from 'vitest';
import { query } from '../graph_store/index.js';
import { isIndexCategoryId } from '../llm/index.js';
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

describe('month categories are hidden, dates are shown (R-028 D10, D11)', () => {
  async function dated() {
    const w = await world({ people: ['ann'] });
    for (const text of ['Water bill of £86 is due by 1 February 2027.', 'Dentist for Sam on 12 January 2027 at 3pm.']) {
      const made = must(await w.caci.propose(w.tokens.ann, { text }));
      must(await w.caci.approve(w.tokens.ann, made.id));
    }
    return w;
  }

  it('browse lists and counts no month category, and asking for one is not found', async () => {
    const w = await dated();
    const g = await graph(w, w.graphIds.ann as string);
    expect(g.nodes.filter((n) => n.id.startsWith('when-')).map((n) => n.id).sort()).toEqual(['when-2027-01', 'when-2027-02']);
    const listed = must(await w.caci.categories(w.tokens.ann));
    expect(listed.items.some((c) => c.id.startsWith('when-'))).toBe(false);
    expect(listed.items.length).toBeGreaterThan(0);
    const summary = must(await w.caci.summary(w.tokens.ann));
    expect(summary.categoryCount).toBe(g.nodes.filter((n) => n.partition === 'category' && !isIndexCategoryId(n.id)).length);
    const r = await w.caci.categoryItems(w.tokens.ann, 'when-2027-02');
    expect(!r.ok && r.error.source === 'caci' && r.error.error.code).toBe('NOT_FOUND');
  });

  it('the view of one fact shows its date and not its month category', async () => {
    const w = await dated();
    const bill = (await graph(w, w.graphIds.ann as string)).nodes.find((n) => n.partition === 'item' && n.data?.['due'] === true);
    const detail = must(await w.caci.item(w.tokens.ann, bill?.id));
    expect(detail.date).toBe('1 Feb 2027 (due)');
    expect(detail.categories.some((c) => c.id.startsWith('when-'))).toBe(false);
    expect(detail.categories.length).toBeGreaterThan(0);
  });

  it('an answer entry says the date in words and is not "filed under" a month; a question does not match a month category', async () => {
    const w = await dated();
    must(await w.caci.status(w.tokens.ann, { text: 'What is happening in February 2027?' }));
    const sent = w.modelCalls.at(-1)?.messages.map((m) => m.content).join('\n') ?? '';
    expect(sent).toContain('when: 1 Feb 2027 (due)');
    expect(sent).toContain('when: 12 Jan 2027');
    expect(sent).not.toContain('February 2027,');
    expect(sent).not.toMatch(/filed under[^\n]*(January|February) 2027/);
    expect(sent).not.toContain('due: true');
  });

  it('clearing the only fact of a month records no category removal for the month in the change log', async () => {
    const { createMemoryLedgerStore } = await import('../ledger/index.js');
    const ledger = createMemoryLedgerStore();
    const w = await world({ people: ['ann'], ledger });
    const made = must(await w.caci.propose(w.tokens.ann, { text: 'Water bill of £86 is due by 1 February 2027.' }));
    must(await w.caci.approve(w.tokens.ann, made.id));
    const bill = (await graph(w, w.graphIds.ann as string)).nodes.find((n) => n.partition === 'item');
    must(await w.caci.resolveFact(w.tokens.ann, { id: bill?.id, verb: 'clear' }));
    const log = must(await w.caci.ledger(w.tokens.ann));
    expect(log.items.some((e) => e.subject === 'when-2027-02')).toBe(false);
    expect(log.items.some((e) => e.action === 'removed' && e.kind === 'item')).toBe(true);
  });
});
