// The report: pure, from the records of a run. Numbers are plain counts and rates, no prices.
import { aggregate } from './score.mjs';
import { closingCounts } from './closings.mjs';
import { typeCounts } from './types.mjs';

const pct = (x) => `${Math.round(x * 100)}%`;
const pp = (x) => `${x > 0 ? '+' : ''}${Math.round(x * 100)} pp`;
const pad = (text, n) => String(text).padEnd(n);
const table = (rows) => {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((r) => `  ${r.map((c, i) => pad(c, widths[i])).join('  ').trimEnd()}`).join('\n');
};
const unique = (list) => [...new Set(list)];

/** Records that hold an answer (`--answer-with none` records only a context, R-027 D23). */
const answeredOnly = (records) => records.filter((r) => r.noAnswer !== true);

/**
 * Retrieval recall (R-027 D23), scored in code: of the brain's answers to questions that need facts, how many had every needed
 * fact (each `must` group) in the context sent. `rate` is null when there is nothing to count.
 */
export function retrievalCounts(records) {
  const counted = records.filter((r) => r.arm === 'brain' && r.diagnostic !== null && r.diagnostic !== undefined && Array.isArray(r.diagnostic.inContext));
  const retrieved = counted.filter((r) => r.diagnostic.inContext.every(Boolean) && !(r.diagnostic.leaked?.length > 0)).length;
  return { n: counted.length, retrieved, rate: counted.length === 0 ? null : retrieved / counted.length };
}
const recall = (c) => (c.rate === null ? '-' : `${pct(c.rate)} (${c.retrieved}/${c.n})`);

const stats = (all) => {
  const records = answeredOnly(all);
  const a = aggregate(records.map((r) => r.score));
  const tokens = records.reduce((t, r) => ({ inputTokens: t.inputTokens + r.tokens.inputTokens, outputTokens: t.outputTokens + r.tokens.outputTokens }), { inputTokens: 0, outputTokens: 0 });
  return { ...a, tokens, errors: records.filter((r) => r.error !== null).length, overWindow: records.filter((r) => r.overWindow === true).length };
};

/** Structured numbers behind the report, kept in the saved file and used to compare two runs. */
export function summarise(results) {
  const arms = unique(results.map((r) => r.arm));
  const models = unique(results.map((r) => r.model));
  const kinds = unique(results.map((r) => r.kind));
  const cells = {};
  for (const arm of arms) {
    for (const model of models) {
      const mine = results.filter((r) => r.arm === arm && r.model === model);
      if (mine.length === 0) continue;
      cells[`${arm}|${model}`] = { ...stats(mine), ...(arm === 'brain' ? { retrieval: retrievalCounts(mine) } : {}), answered: answeredOnly(mine).length, byKind: Object.fromEntries(kinds.filter((k) => mine.some((r) => r.kind === k)).map((k) => [k, stats(mine.filter((r) => r.kind === k))])) };
    }
  }
  return { arms, models, kinds, cells };
}

const lostCounts = (records) => {
  const c = { filing: 0, replace: 0, context: 0, answer: 0, stale: 0, other: 0 };
  for (const r of answeredOnly(records)) {
    if (r.pass) continue;
    const lost = r.diagnostic?.lostAt ?? null;
    if (lost !== null) c[lost]++;
    else if (r.score.stale.some((s) => s.status === 'surfaced')) c.stale++;
    else c.other++;
  }
  return c;
};

/** What replacing did in a run, or null when no filing recorded it (a run from before R-014, or with replacing off and nothing replaced). */
export function replacementCounts(filing, results) {
  if (!filing.some((f) => Array.isArray(f.replaced))) return null;
  const replacing = filing.filter((f) => Array.isArray(f.replaced) && f.replaced.length > 0);
  return {
    notes: replacing.length,
    removed: replacing.reduce((n, f) => n + f.replaced.length, 0),
    tidied: filing.reduce((n, f) => n + (f.tidied ?? 0), 0),
    wrong: answeredOnly(results).filter((r) => !r.pass && r.diagnostic?.lostAt === 'replace').length,
  };
}

/** How many facts the filings stored (R-015), or null when no filing recorded it. */
export function factCounts(filing) {
  const filed = filing.filter((f) => f.ok && Number.isSafeInteger(f.facts));
  if (filed.length === 0) return null;
  const facts = filed.reduce((n, f) => n + f.facts, 0);
  return { notes: filed.length, facts, perNote: Math.round((facts / filed.length) * 10) / 10 };
}

export function formatReport({ results, filing = [], meta }) {
  const pads = unique(results.map((r) => r.pad ?? 0)).sort((a, b) => a - b);
  const sizes = unique(results.map((r) => r.seedFacts ?? 0)).sort((a, b) => a - b);
  // a run varies the filler or the seeded facts (R-027 D21), never both (the command refuses two lists)
  if (sizes.length > 1) return byVolume({ results, filing, meta: { ...meta, pad: meta.pad ?? pads[0] }, field: 'seedFacts', values: sizes, heading: (n) => `${n} seeded facts per brain`, column: (n) => `${n} facts`, effect: 'seeded facts' });
  if (pads.length <= 1) return section({ results, filing, meta: { ...meta, pad: meta.pad ?? pads[0], seedFacts: meta.seedFacts ?? sizes[0] } });
  return byVolume({ results, filing, meta: { ...meta, seedFacts: meta.seedFacts ?? sizes[0] }, field: 'pad', values: pads, heading: (n) => `${n} filler notes per scenario`, column: (n) => `${n} notes`, effect: 'filler' });
}

/** One section per value of `field` (filler notes or seeded facts), then a table of the pass rate at each. */
function byVolume({ results, filing, meta, field, values, heading, column, effect }) {
  const at = (n) => (r) => (r[field] ?? 0) === n;
  const parts = values.map((n) => `=== ${heading(n)} ===\n${section({ results: results.filter(at(n)), filing: filing.filter(at(n)), meta: { ...meta, [field]: n } })}`);
  const s = summarise(results);
  const rows = Object.keys(s.cells).map((key) => {
    const [arm, model] = key.split('|');
    return [arm, model, ...values.map((n) => {
      const mine = answeredOnly(results.filter((r) => r.arm === arm && r.model === model && at(n)(r)));
      return mine.length === 0 ? '-' : `${pct(aggregate(mine.map((r) => r.score)).passRate)} (${mine.length})`;
    })];
  }).filter((row) => row.slice(2).some((c) => c !== '-'));
  if (rows.length > 0) parts.push(`=== Effect of ${effect} on the pass rate (answers) ===\n${table([['arm', 'model', ...values.map(column)], ...rows])}`);
  const brainModels = unique(results.filter((r) => r.arm === 'brain').map((r) => r.model));
  if (brainModels.length > 0) {
    const recallRows = brainModels.map((model) => ['brain', model, ...values.map((n) => recall(retrievalCounts(results.filter((r) => r.arm === 'brain' && r.model === model && at(n)(r)))))]);
    parts.push(`=== Effect of ${effect} on retrieval recall (the needed facts reached the context) ===\n${table([['arm', 'model', ...values.map(column)], ...recallRows])}`);
  }
  return parts.join('\n\n');
}

/** The size of the contexts sent (B4): characters of the entries block, and tokens at about 4 characters each, for questions and checks. */
function contextSizeLines(all, out) {
  const sized = all.filter((r) => r.arm === 'brain' && typeof r.contextChars === 'number');
  if (sized.length === 0) return;
  out.push('', 'Size of the context sent (the facts; about 4 characters a token)');
  out.push(table([['asked as', 'contexts', 'average chars', 'largest chars', 'about tokens (average)'], ...[['question', (r) => r.kind !== 'check'], ['check', (r) => r.kind === 'check']].flatMap(([label, keep]) => {
    const mine = sized.filter(keep).map((r) => r.contextChars);
    if (mine.length === 0) return [];
    const average = Math.round(mine.reduce((a, b) => a + b, 0) / mine.length);
    return [[label, mine.length, average, Math.max(...mine), Math.round(average / 4)]];
  })]));
}

function section({ results: all, filing, meta }) {
  const out = [];
  const results = answeredOnly(all);
  const s = summarise(results);
  out.push('Brain against replay');
  out.push(`  mode ${meta.mode} · arms ${s.arms.join(', ')} · filed with ${meta.fileWith ?? 'n/a'} · repeats ${meta.repeat} · controls ${meta.controls}${meta.replace === undefined ? '' : ` · replacing ${meta.replace ? 'on' : 'off'}`}${meta.aborted ? ' · STOPPED EARLY' : ''}`);
  if (meta.pad !== undefined && meta.pad > 0) out.push(`  padded with ${meta.pad} filler notes (seed ${meta.seed ?? 1})`);
  if (meta.contextChars != null || meta.checkChars != null) out.push(`  context budgets: ${meta.contextChars ?? 'the product\'s'} characters for a question, ${meta.checkChars ?? 'the product\'s'} for a check`);
  if (meta.seedFacts !== undefined && meta.seedFacts > 0) out.push(`  ${meta.seedFacts} seeded facts per brain, written without a model (seed ${meta.seed ?? 1})`);
  const unanswered = all.length - results.length;
  out.push(`  ${results.length} answers over ${unique(all.map((r) => r.scenario)).length} scenarios${unanswered > 0 ? `; ${unanswered} contexts built with no answer model (--answer-with none)` : ''}`);
  retrievalSection(all, out);
  contextSizeLines(all, out);
  if (results.length === 0) {
    filingLines(filing, results, out);
    return out.join('\n');
  }

  out.push('', 'Pass rate and stale facts, by arm and answering model');
  out.push(table([['arm', 'model', 'answers', 'pass', 'old fact as current', 'old fact mentioned as old', 'errors', 'tokens in/out'], ...Object.entries(s.cells).map(([key, c]) => {
    const [arm, model] = key.split('|');
    return [arm, model, c.n, pct(c.passRate), pct(c.staleSurfacedRate), pct(c.supersededRate), c.errors + (c.overWindow ? ` (${c.overWindow} over window)` : ''), `${c.tokens.inputTokens}/${c.tokens.outputTokens}`];
  })]));

  // questions that wait for a spec not built yet (R-030 T-426): counted apart, so what is built is not judged by them
  const waiting = unique(results.map((r) => r.needs).filter((x) => x !== undefined)).sort();
  if (waiting.length > 0) {
    const count = (mine) => `${mine.filter((r) => r.pass).length} of ${mine.length} pass`;
    out.push('', `Questions that wait for a spec that is not built: ${waiting.map((w) => `${w}, ${count(results.filter((r) => r.needs === w))}`).join('; ')}. Every other question: ${count(results.filter((r) => r.needs === undefined))}.`);
  }

  out.push('', 'By kind of question (pass rate)');
  out.push(table([['arm', 'model', ...s.kinds], ...Object.entries(s.cells).map(([key, c]) => {
    const [arm, model] = key.split('|');
    return [arm, model, ...s.kinds.map((k) => (c.byKind[k] === undefined ? '-' : `${pct(c.byKind[k].passRate)} (${c.byKind[k].n})`))];
  })]));

  if (s.arms.includes('brain') && s.arms.includes('replay')) {
    out.push('', 'Brain minus replay (positive means the brain did better)');
    out.push(table([['model', 'pass', 'old fact as current', ...s.kinds], ...s.models.filter((m) => s.cells[`brain|${m}`] && s.cells[`replay|${m}`]).map((m) => {
      const b = s.cells[`brain|${m}`];
      const r = s.cells[`replay|${m}`];
      return [m, pp(b.passRate - r.passRate), pp(b.staleSurfacedRate - r.staleSurfacedRate), ...s.kinds.map((k) => (b.byKind[k] && r.byKind[k] ? pp(b.byKind[k].passRate - r.byKind[k].passRate) : '-'))];
    })]));
  }

  out.push('', 'Where failed answers lost the fact (a fact lost at filing never reached the brain; at replace, it was stored and then a later note replaced it (deleted before R-027, kept as an earlier version since); at context, never reached the model; at answer, the model had it and did not say it; stale, the old fact was given as current)');
  out.push(table([['arm', 'model', 'filing', 'replace', 'context', 'answer', 'stale', 'other'], ...Object.keys(s.cells).map((key) => {
    const [arm, model] = key.split('|');
    const c = lostCounts(results.filter((r) => r.arm === arm && r.model === model));
    return [arm, model, c.filing, c.replace, c.context, c.answer, c.stale, c.other];
  })]));

  const brain = results.filter((r) => r.arm === 'brain');
  const leftOut = brain.filter((r) => (r.entriesLeftOut ?? 0) > 0);
  if (leftOut.length > 0) out.push('', `The brain left notes out of the context in ${leftOut.length} of ${brain.length} answers (most in one: ${Math.max(...leftOut.map((r) => r.entriesLeftOut))}).`);

  filingLines(filing, results, out);

  out.push('', 'By question (passes of answers)');
  const labels = Object.keys(s.cells);
  const qkeys = unique(results.map((r) => `${r.scenario}/${r.question}`));
  out.push(table([['question', 'kind', ...labels.map((l) => l.replace('|', ' '))], ...qkeys.map((qk) => {
    const mine = results.filter((r) => `${r.scenario}/${r.question}` === qk);
    return [`${qk}${mine[0].as === undefined ? '' : ` (${mine[0].as})`}${mine[0].needs === undefined ? '' : `, needs ${mine[0].needs}`}`, mine[0].kind, ...labels.map((l) => {
      const [arm, model] = l.split('|');
      const cell = mine.filter((r) => r.arm === arm && r.model === model);
      return cell.length === 0 ? '-' : `${cell.filter((r) => r.pass).length}/${cell.length}`;
    })];
  })]));
  failureLines(results, out);
  return out.join('\n');
}

/** Retrieval recall by brain model, by scenario, and the questions whose needed facts did not all reach the context. */
function retrievalSection(all, out) {
  const brain = all.filter((r) => r.arm === 'brain');
  const total = retrievalCounts(brain);
  if (total.n === 0) return;
  const models = unique(brain.map((r) => r.model));
  out.push('', 'Retrieval recall: answers whose context held every fact the question needs (scored in code, no model)');
  const scenarioIds = unique(brain.map((r) => r.scenario));
  out.push(table([['scenario', ...models.map((m) => `brain ${m}`)], ...scenarioIds.map((id) => [id, ...models.map((m) => recall(retrievalCounts(brain.filter((r) => r.scenario === id && r.model === m))))]), ['all', ...models.map((m) => recall(retrievalCounts(brain.filter((r) => r.model === m))))]]));
  const missed = unique(brain.filter((r) => r.diagnostic?.inContext?.some((x) => !x)).map((r) => `${r.scenario}/${r.question}`));
  if (missed.length > 0) {
    out.push(`  Questions whose needed facts did not all reach the context (${missed.length}):`);
    for (const qk of missed) {
      const mine = brain.filter((r) => `${r.scenario}/${r.question}` === qk && Array.isArray(r.diagnostic?.inContext));
      const misses = mine.filter((r) => r.diagnostic.inContext.some((x) => !x));
      const notInBrain = misses.filter((r) => r.diagnostic.inBrain.some((x) => !x)).length;
      out.push(`    ${qk}: ${misses.length} of ${mine.length}${notInBrain > 0 ? ` (${notInBrain} because the fact was not in the brain)` : ''}`);
    }
  }
  // checks (R-028 D14): a fact outside the window that reached the context is a miss too
  leakLines(brain.filter((r) => r.kind === 'check'), 'Checks whose context held a fact outside their window', out);
  // a person who runs no brain (R-030): something that is not for them reached the model
  leakLines(brain.filter((r) => r.kind !== 'check'), 'Questions whose context held something that is not for the person who asked', out);
}

function leakLines(brain, title, out) {
  const leaks = unique(brain.filter((r) => r.diagnostic?.leaked?.length > 0).map((r) => `${r.scenario}/${r.question}`));
  if (leaks.length > 0) {
    out.push(`  ${title} (${leaks.length}):`);
    for (const qk of leaks) {
      const mine = brain.filter((r) => `${r.scenario}/${r.question}` === qk);
      out.push(`    ${qk}: ${unique(mine.flatMap((r) => r.diagnostic?.leaked ?? [])).map((x) => JSON.stringify(x)).join(', ')} in ${mine.filter((r) => r.diagnostic?.leaked?.length > 0).length} of ${mine.length}`);
    }
  }
}

function filingLines(filing, results, out) {
  if (filing.length > 0) {
    const failed = filing.filter((f) => !f.ok);
    out.push('', `Filing: ${filing.length - failed.length} of ${filing.length} notes filed${failed.length ? `; ${failed.length} not (${unique(failed.map((f) => f.error.code ?? f.error.message ?? 'error')).join(', ')})` : ''}.`);
    const stored = factCounts(filing);
    if (stored !== null) out.push(`Facts: ${stored.facts} fact${stored.facts === 1 ? '' : 's'} stored from ${stored.notes} note${stored.notes === 1 ? '' : 's'} (${stored.perNote} a note).`);
    const counts = replacementCounts(filing, results);
    if (counts !== null) out.push(`Replacing: ${counts.notes} notes replaced ${counts.removed} older notes and left ${counts.tidied} empty categories to be tidied; ${counts.wrong} failed answers lost their fact to a deletion (see "replace" above).`);
  }
  typeLines(filing, out);
  closingLines(filing, out);
  const marked = filing.filter((f) => f.audiences?.length > 0);
  if (marked.length > 0) {
    out.push('', `Who each fact was marked for, in the brains whose members see only their own entries (${marked.reduce((n, f) => n + f.audiences.length, 0)} facts; check them against the notes)`);
    for (const f of marked) for (const a of f.audiences) out.push(`  ${f.note}  ${a.for}: ${a.text}`);
  }
}

/** The types of the facts filed against those the notes state (R-031), each wrong one listed. */
function typeLines(filing, out) {
  const c = typeCounts(filing);
  if (c === null) return;
  const dated = (when, due) => `${when === undefined ? '' : ` ${[when].flat().join(' or ')}`}${due === undefined ? '' : due ? ' due' : ' not due'}`;
  const said = ({ type, open, when, due }) => `${type}${type === 'payment' ? (open ? ' (open)' : ' (not open)') : ''}${dated(when, due)}`;
  const wanted = (t) => `${t.type.join(' or ')}${t.open === undefined ? '' : t.open ? ' (open)' : ' (not open)'}${dated(t.when, t.due)}`;
  out.push('', `Types: ${c.right} of ${c.expected} facts filed with the type and date their note states. Categories named after a kind, not a subject: ${c.kindCategories.length === 0 ? 'none' : `${c.kindCategories.length} (${unique(c.kindCategories).join(', ')})`}.`);
  for (const t of c.wrong) out.push(`  ${t.note}  ${JSON.stringify(t.says)}: expected ${wanted(t)}, got ${t.got.length === 0 ? 'no fact that says it' : t.got.map(said).join(', ')}`);
  if (c.extraOpen.length > 0) out.push(`Open facts no note's expectations are about (often a detail split from what it belongs to): ${c.extraOpen.length}`);
  for (const x of c.extraOpen) out.push(`  ${x.note}  ${JSON.stringify(x.says)}`);
}

/** What the filings closed against what the notes settle (R-031): one closed without support is a failure, one left open a miss. */
function closingLines(filing, out) {
  const c = closingCounts(filing);
  if (c === null) return;
  out.push('', `Closings: ${c.expected - c.missed.length} of ${c.expected} that the notes settle were closed. Closed though the note does not settle it: ${c.unsupported.length === 0 ? 'none' : `${c.unsupported.length}, FAILED`}.`);
  for (const x of c.unsupported) out.push(`  FAILED  ${x.note}  closed ${JSON.stringify(x.says)}`);
  for (const x of c.missed) out.push(`  missed  ${x.note}  left open ${JSON.stringify(x.says)}`);
}

function failureLines(results, out) {
  const failures = results.filter((r) => !r.pass);
  if (failures.length > 0) {
    out.push('', `Failures (${failures.length}${failures.length > 20 ? ', first 20' : ''})`);
    for (const f of failures.slice(0, 20)) {
      const said = f.error !== null ? `error ${f.error.code ?? f.error.source}` : f.overWindow ? 'not sent: over the window' : f.answer === null ? 'no answer' : JSON.stringify([f.answer.headline, ...f.answer.points]).slice(0, 300);
      out.push(`  ${f.arm} ${f.model} ${f.scenario}/${f.question}${f.run > 1 ? ` #${f.run}` : ''}: ${f.score.reasons.join('; ') || 'failed'}${f.diagnostic?.keptBack?.some(Boolean) ? ' (it is in the brain, marked as not for them)' : ''}${f.needs === undefined ? '' : ` [needs ${f.needs}]`}`, `      ${said}`);
    }
  }
}
