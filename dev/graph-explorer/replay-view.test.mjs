import { describe, expect, it } from 'vitest';
import { answerSummary, buildSteps, filingLines, losses, stepHeadline, trackerRows } from './public/replay.js';

const item = (id, title) => ({ partition: 'item', id, data: { title } });
const graph = (items) => ({ items, categories: [], edges: [], info: { itemCount: items.length, categoryCount: 0, edgeCount: 0 } });
const filing = (extra = {}) => ({ note: 'n1', at: '2026-01-05', ok: true, error: null, attempts: 1, facts: 1, replaced: [], tidied: 0, ...extra });
const answer = (after, extra = {}) => ({
  type: 'answer', after, context: '[1] (personal) Tablet B\n\n[2] other',
  record: { question: 'q', kind: 'override', pass: true, score: { reasons: [] }, answer: { headline: 'h', points: ['1 x Tablet B'], nothing: false }, error: null, diagnostic: { lostAt: null }, entriesUsed: 2, entriesLeftOut: 0, ...extra },
});

const events = [
  { type: 'start', scenario: {}, tracked: [{ label: 'Tablet A', questions: ['q1'] }, { label: 'Tablet B', questions: ['q2'] }] },
  { type: 'note', index: 0, note: { id: 'n1', at: '2026-01-05', text: 'A' }, filing: filing(), added: { items: ['i1'], updatedItems: [], categories: ['meds'], reusedCategories: [] }, graph: graph([item('i1', 'Tablet A daily')]), tracked: [{ label: 'Tablet A', status: 'stored' }, { label: 'Tablet B', status: 'not-yet' }] },
  { type: 'note', index: 1, note: { id: 'n2', at: '2026-03-02', text: 'B' }, filing: filing({ note: 'n2', replaced: [{ id: 'i1', title: 'Tablet A daily', summary: '2 a day' }], tidied: 1 }), added: { items: ['i2'], updatedItems: [], categories: [], reusedCategories: ['meds'] }, graph: graph([item('i2', 'Tablet B daily')]), tracked: [{ label: 'Tablet A', status: 'replaced' }, { label: 'Tablet B', status: 'stored' }] },
  answer('n2'),
  { type: 'end', aborted: false },
];

describe('buildSteps', () => {
  it('makes an empty step 0, then one step per note, with the answers asked after that note', () => {
    const steps = buildSteps(events);
    expect(steps.map((s) => s.index)).toEqual([0, 1, 2]);
    expect(steps[0].graph.info.itemCount).toBe(0);
    expect(steps[0].tracked).toEqual([{ label: 'Tablet A', status: 'not-yet', questions: ['q1'] }, { label: 'Tablet B', status: 'not-yet', questions: ['q2'] }]);
    expect(steps[1].answers).toHaveLength(0);
    expect(steps[2].answers).toHaveLength(1);
    expect(steps[2].tracked[0].questions).toEqual(['q1']);
  });
});

describe('what a step says', () => {
  const steps = buildSteps(events);

  it('says what filing did, using item titles, and flags a replacement', () => {
    expect(filingLines(steps[1])).toEqual(['Filed as 1 fact.', '+ Tablet A daily', 'new categories: meds']);
    expect(filingLines(steps[2])).toEqual(['Filed as 1 fact.', '+ Tablet B daily', 'reused: meds', '− REPLACED: Tablet A daily (2 a day)', '1 empty category tidied away']);
    expect(filingLines(steps[0])).toEqual(['Nothing is filed yet.']);
  });

  it('says when a note was not filed', () => {
    const bad = { ...steps[1], filing: filing({ ok: false, error: { message: 'refused' } }) };
    expect(filingLines(bad)).toEqual(['The note was not filed: refused.']);
  });

  it('lists lost facts first', () => {
    expect(trackerRows(steps[2]).map((r) => [r.label, r.status, r.lost])).toEqual([['Tablet A', 'replaced', true], ['Tablet B', 'stored', false]]);
  });

  it('finds the first step where each fact was lost, and says nothing for facts that were kept', () => {
    expect(losses(steps)).toEqual([{ label: 'Tablet A', status: 'replaced', step: 2, note: 'n2' }]);
    expect(losses(steps.slice(0, 2))).toEqual([]);
  });

  it('summarises an answer with the context lines that were sent, and where a fact was lost', () => {
    const a = answerSummary(answer('n2', { pass: false, diagnostic: { lostAt: 'replace' } }));
    expect(a).toMatchObject({ question: 'q', pass: false, lostAt: 'replace', answer: '1 x Tablet B', entriesUsed: 2 });
    expect(a.contextLines).toEqual(['[1] (personal) Tablet B', '[2] other']);
    expect(answerSummary({ ...answer('n2'), record: { ...answer('n2').record, answer: null, error: { message: 'down' } } }).answer).toBe('down');
  });

  it('gives a headline with the counts and the number of lost facts', () => {
    expect(stepHeadline(steps[2], steps.length)).toBe('Note 2: n2 (2/2) · 1 items, 0 categories, 0 links · 1 fact lost');
    expect(stepHeadline(steps[1], steps.length)).not.toContain('lost');
  });
});
