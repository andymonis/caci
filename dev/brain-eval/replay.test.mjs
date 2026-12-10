import { describe, expect, it } from 'vitest';
import { replaceEverything } from './answerers.test-util.mjs';
import { controls, demoClient, lib } from './lib.test-util.mjs';
import { runReplay } from './replay.mjs';
import { loadScenarios } from './scenario.mjs';

const scenario = {
  id: 'meds', title: 'Meds', description: 'd',
  notes: [
    { id: 'n1', at: '2026-01-05', text: 'GP prescribed Mum 2 x Tablet A a day.' },
    { id: 'n2', at: '2026-01-12', text: 'Bought bread and milk.' },
    { id: 'n3', at: '2026-03-02T10:30Z', text: 'Check-up: Mum now takes 1 x Tablet B a day.' },
  ],
  questions: [
    { id: 'q-now', kind: 'override', after: 'n3', ask: 'What tablets does Mum take?', must: [['1 x Tablet B']], stale: ['2 x Tablet A'], why: 'The check-up changed it.' },
    { id: 'q-first', kind: 'recall', after: 'n3', ask: 'What was Mum first prescribed?', must: [['2 x Tablet A']], why: 'The first prescription.' },
    { id: 'q-none', kind: 'distractor', after: 'n3', ask: 'zzz', expectNothing: true, why: 'Not in the notes.' },
  ],
};
const run = (over = {}) => runReplay({ lib, controls, scenario, replace: false, makeClient: () => demoClient(), ...over });
const statusOf = (event, label) => event.tracked.find((t) => t.label === label).status;

describe('the replay trace', () => {
  it('is a start, one note event per note with the whole graph, an answer per question, and an end', async () => {
    const { events, aborted } = await run();
    expect(aborted).toBe(false);
    expect(events.map((e) => e.type)).toEqual(['start', 'note', 'note', 'note', 'answer', 'answer', 'answer', 'end']);
    expect(events[0].scenario.notes).toHaveLength(3);
    expect(events[0].tracked).toEqual([{ label: '1 x Tablet B', questions: ['q-now'] }, { label: '2 x Tablet A', questions: ['q-first'] }]);
    const notes = events.filter((e) => e.type === 'note');
    expect(notes.map((e) => e.index)).toEqual([0, 1, 2]);
    expect(notes.map((e) => e.graph.info.itemCount)).toEqual([1, 2, 3]);
    for (const n of notes) {
      expect(n.graph.items).toHaveLength(n.graph.info.itemCount);
      expect(n.filing).toMatchObject({ note: n.note.id, ok: true });
      expect(n.added.items).toHaveLength(1);
    }
  });

  it('tracks each fact a question needs: not said yet, then stored', async () => {
    const notes = (await run()).events.filter((e) => e.type === 'note');
    expect(notes.map((n) => statusOf(n, '2 x Tablet A'))).toEqual(['stored', 'stored', 'stored']);
    expect(notes.map((n) => statusOf(n, '1 x Tablet B'))).toEqual(['not-yet', 'not-yet', 'stored']);
  });

  it('shows a fact deleted by a replacing note as replaced, and the context sent with each answer', async () => {
    const r = await run({ replace: true, makeClient: (who) => (who.role === 'file' ? replaceEverything(demoClient()) : demoClient()) });
    const notes = r.events.filter((e) => e.type === 'note');
    expect(notes[2].filing.replaced).toHaveLength(1);
    expect(notes.map((n) => statusOf(n, '2 x Tablet A'))).toEqual(['stored', 'stored', 'replaced']);
    const answers = r.events.filter((e) => e.type === 'answer');
    expect(answers.map((a) => a.record.question)).toEqual(['q-now', 'q-first', 'q-none']);
    expect(answers[1].record.diagnostic.lostAt).toBe('replace');
    expect(answers.every((a) => a.after === 'n3' && typeof a.context === 'string')).toBe(true);
    expect(answers[0].context).toContain('Tablet B');
  });

  it('stops when told to, and says so', async () => {
    const controller = new AbortController();
    controller.abort();
    const r = await run({ signal: controller.signal });
    expect(r.aborted).toBe(true);
    expect(r.events.map((e) => e.type)).toEqual(['start', 'end']);
  });

  it('runs the group event scenario, whose facts all start unsaid and are all said by the end', async () => {
    const loaded = loadScenarios(new URL('./scenarios/', import.meta.url).pathname);
    const group = loaded.scenarios.find((s) => s.id === 'group-event-plans-change');
    const r = await runReplay({ lib, controls, scenario: group, replace: false, makeClient: () => demoClient() });
    const notes = r.events.filter((e) => e.type === 'note');
    expect(notes).toHaveLength(group.notes.length);
    expect(notes[0].tracked.some((t) => t.status === 'not-yet')).toBe(true);
    expect(notes.at(-1).tracked.every((t) => t.status !== 'not-yet')).toBe(true);
    expect(r.events.filter((e) => e.type === 'answer')).toHaveLength(group.questions.length);
  }, 120000);
});
