// Pure helpers for the Replay tab: they turn the events of a brain-eval run into steps a person can walk through.
// No DOM here, so they run in the browser and in tests.

const EMPTY_GRAPH = Object.freeze({ items: [], categories: [], edges: [], info: { itemCount: 0, categoryCount: 0, edgeCount: 0 } });

/** How each place a fact can stand is shown. A fact is "lost" when it was said in a note and is no longer in the brain. */
export const STANDING = Object.freeze({
  'not-yet': { symbol: '·', text: 'not said yet', lost: false },
  stored: { symbol: '●', text: 'in the brain', lost: false },
  replaced: { symbol: '✕', text: 'deleted when a later note replaced it', lost: true },
  missing: { symbol: '○', text: 'said, but never stored', lost: true },
});

const titleOf = (graph, id) => {
  const item = graph.items.find((n) => n.id === id);
  const title = item?.data?.title;
  return typeof title === 'string' && title !== '' ? title : id;
};

/**
 * One step per note, plus step 0 (nothing filed yet). A step carries the whole graph after the note, where each tracked fact stands,
 * and the answers asked right after that note.
 */
export function buildSteps(events) {
  const start = events.find((e) => e.type === 'start');
  const neededBy = new Map((start?.tracked ?? []).map((t) => [t.label, t.questions]));
  const withQuestions = (list) => list.map((t) => ({ ...t, questions: neededBy.get(t.label) ?? [] }));
  const steps = [{ index: 0, title: 'Before any note', note: null, filing: null, added: null, graph: EMPTY_GRAPH, tracked: withQuestions((start?.tracked ?? []).map((t) => ({ label: t.label, status: 'not-yet' }))), answers: [] }];
  for (const event of events) {
    if (event.type === 'note') {
      steps.push({ index: steps.length, title: `Note ${event.index + 1}: ${event.note.id}`, note: event.note, filing: event.filing, added: event.added, graph: event.graph, tracked: withQuestions(event.tracked), answers: [] });
    } else if (event.type === 'answer') {
      const step = steps.find((s) => s.note?.id === event.after);
      if (step !== undefined) step.answers.push(event);
    }
  }
  return steps;
}

/** The lines that say what filing a note did. */
export function filingLines(step) {
  if (step.filing === null) return ['Nothing is filed yet.'];
  if (!step.filing.ok) return [`The note was not filed: ${step.filing.error?.message ?? step.filing.error?.code ?? 'unknown error'}.`];
  const lines = [];
  const titles = (ids) => ids.map((id) => titleOf(step.graph, id));
  const added = step.added;
  if (added !== null) {
    lines.push(`Filed as ${step.filing.facts} fact${step.filing.facts === 1 ? '' : 's'}.`);
    for (const t of titles(added.items)) lines.push(`+ ${t}`);
    for (const t of titles(added.updatedItems)) lines.push(`~ ${t}`);
    if (added.categories.length > 0) lines.push(`new categories: ${added.categories.join(', ')}`);
    if (added.reusedCategories.length > 0) lines.push(`reused: ${added.reusedCategories.join(', ')}`);
  }
  for (const r of step.filing.replaced) lines.push(`− REPLACED: ${r.title}${r.summary && !r.summary.startsWith(r.title) ? ` (${r.summary})` : ''}`);
  if (step.filing.tidied > 0) lines.push(`${step.filing.tidied} empty categor${step.filing.tidied === 1 ? 'y' : 'ies'} tidied away`);
  if (step.filing.attempts > 1) lines.push(`the model needed ${step.filing.attempts} attempts`);
  return lines;
}

/** The tracked facts for a step, lost ones first, each with how it stands. */
export function trackerRows(step) {
  return step.tracked
    .map((t) => ({ label: t.label, status: t.status, questions: t.questions, ...STANDING[t.status] }))
    .sort((a, b) => Number(b.lost) - Number(a.lost));
}

/** What one answer came to, and where a fact was lost when it failed. */
export function answerSummary(event) {
  const r = event.record;
  const lines = event.context === '' ? [] : event.context.split('\n').filter((l) => l.trim() !== '');
  return {
    question: r.question,
    kind: r.kind,
    pass: r.pass,
    lostAt: r.diagnostic?.lostAt ?? null,
    answer: r.answer === null ? (r.error?.message ?? 'no answer') : r.answer.nothing ? 'Nothing relevant.' : r.answer.points.join(' / '),
    reasons: r.score.reasons ?? [],
    contextLines: lines,
    entriesUsed: r.entriesUsed,
    entriesLeftOut: r.entriesLeftOut,
  };
}

/** For each fact that was ever lost: the first step where it was, and how. */
export function losses(steps) {
  const first = new Map();
  for (const step of steps) {
    for (const t of step.tracked) {
      if (STANDING[t.status].lost && !first.has(t.label)) first.set(t.label, { label: t.label, status: t.status, step: step.index, note: step.note?.id ?? null });
    }
  }
  return [...first.values()];
}

/** A short line for the status under the transport bar. */
export function stepHeadline(step, total) {
  const lost = step.tracked.filter((t) => STANDING[t.status].lost).length;
  return `${step.title} (${step.index}/${total - 1}) · ${step.graph.info.itemCount} items, ${step.graph.info.categoryCount} categories, ${step.graph.info.edgeCount} links${lost > 0 ? ` · ${lost} fact${lost === 1 ? '' : 's'} lost` : ''}`;
}
