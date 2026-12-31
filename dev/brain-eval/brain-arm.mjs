// The brain arm (R-013 D5): the real product stack in memory, notes filed through the real propose and approve at their own
// dates, questions asked as status requests. Nothing here creates a model client: the caller supplies them, so a real one
// exists only when the caller (the command, behind its real-run switch) made it.
import { askedAt, timeOf } from './scenario.mjs';
import { scoreAnswer } from './score.mjs';
import { writeSeedFacts } from './seed-facts.mjs';
import { applyDelta, graphDelta } from './saved-brain.mjs';
import { containsPhrase, tokens } from './text.mjs';

/** `--answer-with none` (R-027 D23): each context is built as for a real answer and scored, and no answer model is called. */
export const NO_ANSWER = Object.freeze({ label: 'none', choice: Object.freeze({ tier: 'fast' }), none: true });
/** The client behind NO_ANSWER: it keeps nothing and answers nothing, so the status request stops after its context is built. */
export const refusingClient = () => ({ complete: async () => ({ ok: false, error: { code: 'MODEL_ERROR', message: 'no answer model (--answer-with none)', retryable: false } }) });

const HUGE = 1_000_000;
const DAY = 86_400_000;
const PASSWORD = 'correct horse 7 staple';

const unescapeBlock = (text) => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const sum = (usages) => usages.reduce((t, u) => ({ inputTokens: t.inputTokens + u.inputTokens, outputTokens: t.outputTokens + u.outputTokens }), { inputTokens: 0, outputTokens: 0 });

export { sum as sumTokens };

/** The whole of one graph, read through `adapter` (which may be one person's view of it). */
export async function snapshotOf(lib, adapter, graphId) {
  const items = [];
  const categories = [];
  const edges = [];
  let cursor = null;
  do {
    const r = await lib.query(adapter, { version: 1, graphId, from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: 500, ...(cursor === null ? {} : { cursor }) } });
    if (!r.ok) throw new Error(`could not read the brain: ${r.error.message}`);
    for (const n of r.value.nodes) (n.partition === 'item' ? items : categories).push(n);
    edges.push(...r.value.edges);
    cursor = r.value.nextCursor ?? null;
  } while (cursor !== null);
  return { items, categories, edges, info: { itemCount: items.length, categoryCount: categories.length, edgeCount: edges.length } };
}

/** Wraps a client so every request and the tokens it used are kept, per capability. */
export function recordingClient(inner) {
  const log = [];
  return {
    log,
    client: {
      async complete(request) {
        const entry = { capability: request.meta?.capability ?? null, model: request.model, content: request.messages.map((m) => m.content).join('\n'), usage: null };
        log.push(entry);
        const result = await inner.complete(request);
        if (result.ok) entry.usage = result.value.usage;
        return result;
      },
    },
  };
}

/** The text of the entries block of a status request, as the model saw it. */
export function entriesOf(content) {
  const m = /<entries>\n?([\s\S]*?)\n?<\/entries>/.exec(content);
  return m === null ? '' : unescapeBlock(m[1]);
}

/** Per group, whether any of its phrases is in any of the texts (token lists). */
export const groupsIn = (groups, texts) => groups.map((group) => group.some((alt) => texts.some((t) => containsPhrase(t, tokens(alt)))));

/**
 * Where the first missing fact was lost, or null when every must group got through. A fact that is not in the brain was either
 * never stored ('filing') or stored and then deleted because a later note replaced it ('replace', R-014): `inRemoved` says, per
 * group, whether an item a filing removed held it.
 */
export function lostAt(inBrain, inContext, inAnswer, inRemoved = []) {
  if (inBrain.some((x) => !x)) return inBrain.some((held, i) => !held && inRemoved[i] === true) ? 'replace' : 'filing';
  if (inContext.some((x) => !x)) return 'context';
  if (inAnswer.some((x) => !x)) return 'answer';
  return null;
}

/**
 * Files the scenario's notes and asks its questions.
 * @param {object} p
 * @param {object} p.lib     the library pieces (see `LIB` in the tests)
 * @param {object} p.controls the LLM controls
 * @param {object} p.scenario a validated scenario
 * @param {{label:string, choice:object}} p.fileWith the model that files the notes
 * @param {{label:string, choice:object}[]} p.answerWith the models that answer
 * @param {(who:{role:'file'|'answer', label:string, choice:object}) => object} p.makeClient
 * @param {number} [p.repeat] how many times each question is asked of each model
 * @param {boolean} [p.replace] whether a note that changes an existing one replaces it (the product's behaviour, R-014); false files notes only, adding
 * @param {AbortSignal} [p.signal]
 * @param {(event:object)=>void} [p.onResult]
 * @param {object[]} [p.seedFacts] facts written straight into the graph, without a model, each just before the first note dated after it (R-027 D21; see `seedFacts` in seed-facts.mjs)
 * @param {boolean} [p.record] keep the change to the graph after each note, so the filed brain can be saved (R-027 D22); returned as `steps`
 * @param {{steps:object[], filing:object[]}} [p.saved] rebuild the brain from a saved entry instead of filing: no filing model is called and `seedFacts` is ignored (the steps hold them)
 * @param {(event:object)=>void} [p.onEvent] a running commentary for the replay view: `start`, then per note a `note` (the filing, the whole graph and where each fact a question needs now stands), an `answer` per answer (with the context sent) and `end`
 */
export async function runBrainArm({ lib, controls, scenario, fileWith, answerWith, makeClient, repeat = 1, replace = true, seedFacts = [], record = false, saved, statusLimits = {}, signal, onResult, onEvent }) {
  const filing = [];
  const answers = [];
  const clock = { value: timeOf(scenario.notes[0].at) };
  const now = () => clock.value;

  const adapter = lib.createMemoryAdapter();
  const users = lib.createUserController({
    users: lib.createMemoryUserStore(),
    sessions: lib.createMemorySessionStore({ idleMs: HUGE * DAY, absoluteMs: HUGE * DAY, renewEveryMs: DAY }),
    graphAdapter: adapter,
    hasher: lib.createPasswordHasher({ params: { N: 16, r: 1, p: 1 } }),
    loginThrottle: lib.createLoginThrottle(),
    registrationThrottle: lib.createRegistrationThrottle({ max: HUGE }),
    clock: now,
  });
  const registered = await users.register({ username: 'tester', displayName: 'Tester', password: PASSWORD }, { clientKey: 'eval' });
  const login = registered.ok ? await users.login({ username: 'tester', password: PASSWORD }, { clientKey: 'eval' }) : registered;
  if (!login.ok) throw new Error('the evaluation user could not be made');
  const token = login.value.token;

  const config = (capability, choice) => {
    const r = lib.createLlmConfig({ capabilities: { [capability]: choice } });
    if (!r.ok) throw new Error(`bad model choice: ${r.error.message}`);
    return r.value;
  };
  const filer = recordingClient(makeClient({ role: 'file', label: fileWith.label, choice: fileWith.choice }));
  const fileLlm = lib.createLlm({ client: filer.client, controls, config: config('categorise', fileWith.choice), now });
  const capture = lib.createController({
    adapter, llm: fileLlm, now, ...(replace && controls.categorise.settings.maxReplaces > 0 ? {} : { candidates: false }), ids: lib.createItemIdGenerator({ now, prefix: 'note' }), proposalIds: lib.createItemIdGenerator({ now, prefix: 'prop' }), maxPending: HUGE,
  });
  const limits = { maxPendingPerUser: HUGE, proposalsPerHour: HUGE, statusPerHour: HUGE, status: { maxPerScope: HUGE, maxReadPerScope: HUGE, ...statusLimits } };
  // the check texts (R-018 D10) so check questions (R-028 D14) are asked as the real checks
  // and the change log when filing is shown the words of earlier notes (T-455)
  const base = { users, capture, graphAdapter: adapter, clock: now, limits, ...(controls.categorise.settings.maxSourceChars > 0 ? { ledger: lib.createMemoryLedgerStore(), sourceWords: true } : {}), ...(lib.checkTexts === undefined ? {} : { checkTexts: lib.checkTexts }) };
  const filerCaci = lib.createCaciController(base);
  const answerers = answerWith.map((m) => {
    const rec = recordingClient(m.none === true ? refusingClient() : makeClient({ role: 'answer', label: m.label, choice: m.choice }));
    const llm = lib.createLlm({ client: rec.client, controls, config: config('status', m.choice), now });
    return { model: m, rec, caci: lib.createCaciController({ ...base, llm }) };
  });

  /** The text of every current item, one string per item. A superseded fact (R-027) is history: it is not "in the brain". */
  async function stored() {
    const out = [];
    let cursor = null;
    do {
      const r = await lib.query(adapter, { version: 1, graphId: login.value.graphId, from: { all: true }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: 500, ...(cursor === null ? {} : { cursor }) } });
      if (!r.ok) throw new Error(`could not read the brain: ${r.error.message}`);
      for (const n of r.value.nodes) if (n.data?.state !== 'superseded') out.push(tokens(Object.values(n.data ?? {}).filter((v) => typeof v === 'string').join(' ')));
      cursor = r.value.nextCursor ?? null;
    } while (cursor !== null);
    return out;
  }

  /** The text of every item a filing replaced (R-014), so a fact that was deleted can be told from one never stored. */
  const removedTexts = [];
  const stopped = () => signal?.aborted === true;

  /** The whole graph as it stands, for the replay view only. */
  const snapshot = () => snapshotOf(lib, adapter, login.value.graphId);

  /** Every fact some question needs (the first phrase of each must group), told apart by that phrase. */
  const tracked = [];
  for (const q of scenario.questions) {
    if (q.expectNothing === true) continue;
    for (const group of q.must ?? []) {
      const known = tracked.find((t) => t.label === group[0]);
      if (known === undefined) tracked.push({ label: group[0], alternatives: group, questions: [q.id] });
      else known.questions.push(q.id);
    }
  }
  const said = []; // the tokens of every note filed so far

  /** Where each tracked fact stands: not said yet, stored, stored and then replaced, or said but never stored. */
  function standing(shot) {
    const texts = shot.items.filter((n) => n.data?.state !== 'superseded').map((n) => tokens(Object.values(n.data ?? {}).filter((v) => typeof v === 'string').join(' ')));
    return tracked.map((t) => {
      const [mentioned] = groupsIn([t.alternatives], said);
      const [inBrain] = groupsIn([t.alternatives], texts);
      const [wasReplaced] = groupsIn([t.alternatives], removedTexts);
      return { label: t.label, status: !mentioned ? 'not-yet' : inBrain ? 'stored' : wasReplaced ? 'replaced' : 'missing' };
    });
  }

  async function ask(question) {
    const items = await stored();
    for (const a of answerers) {
      for (let run = 1; run <= repeat; run++) {
        if (stopped()) return false;
        clock.value = askedAt(scenario, question);
        const before = a.rec.log.length;
        const r = await a.caci.status(token, question.kind === 'check' ? { check: question.check, timeZone: 'UTC' } : { text: question.ask, timeZone: 'UTC' });
        const requests = a.rec.log.slice(before).filter((e) => e.capability === 'status');
        const usage = sum(requests.map((e) => e.usage).filter((u) => u !== null));
        const none = a.model.none === true;
        const view = r.ok ? r.value : null;
        const score = none ? null : scoreAnswer(question, view === null ? null : { headline: view.headline, points: view.points, nothing: view.nothing });
        let diagnostic = null;
        // what must not reach the context at all: for a check, what is outside its window (a question's answer may know more than it says)
        const guarded = question.kind === 'check' && question.mustNot !== undefined;
        if (question.expectNothing !== true || guarded) {
          const sent = requests[0] === undefined ? [] : [tokens(entriesOf(requests[0].content))];
          const must = question.must ?? [];
          const inBrain = groupsIn(must, items);
          const inContext = groupsIn(must, sent);
          const inAnswer = none ? [] : score.groups.map((g) => g.met);
          const inRemoved = groupsIn(must, removedTexts);
          // a check (R-028 D14): facts outside its window that reached the context anyway
          const leaked = (question.mustNot ?? []).filter((phrase) => sent.some((t) => containsPhrase(t, tokens(phrase))));
          diagnostic = { inBrain, inContext, inAnswer, inRemoved, lostAt: lostAt(inBrain, inContext, inAnswer, inRemoved), ...(guarded ? { leaked } : {}) };
        }
        const record = {
          arm: 'brain', scenario: scenario.id, question: question.id, kind: question.kind, model: a.model.label, run,
          ...(none ? { noAnswer: true, pass: null, score: null, error: null } : { pass: score.pass, score, error: r.ok ? null : { source: r.error.source, code: r.error.error?.code ?? null, message: r.error.error?.message ?? null } }),
          answer: view === null ? null : { headline: view.headline, points: view.points.map((p) => p.text), nothing: view.nothing },
          tokens: usage, attempts: requests.length, contextChars: requests[0] === undefined ? null : entriesOf(requests[0].content).length, entriesUsed: view?.entriesUsed ?? null, entriesLeftOut: view?.entriesLeftOut ?? null, diagnostic,
        };
        answers.push(record);
        onResult?.(record);
        onEvent?.({ type: 'answer', after: question.after, record, context: requests[0] === undefined ? '' : entriesOf(requests[0].content) });
      }
    }
    return true;
  }

  onEvent?.({
    type: 'start',
    scenario: { id: scenario.id, title: scenario.title, description: scenario.description ?? '', notes: scenario.notes, questions: scenario.questions },
    tracked: tracked.map((t) => ({ label: t.label, questions: t.questions })),
  });
  let seededSoFar = 0;
  const steps = [];
  let previous = { items: [], categories: [], edges: [] };
  const finish = (aborted) => ({ filing, answers, aborted, seeded: seededSoFar, ...(record ? { steps } : {}) });
  for (const [index, note] of scenario.notes.entries()) {
    if (stopped()) {
      onEvent?.({ type: 'end', aborted: true });
      return finish(true);
    }
    clock.value = Math.max(clock.value, timeOf(note.at));
    if (saved !== undefined) {
      // rebuild this step from the file: the graph as the real filing left it, and that filing's own record
      const step = saved.steps[index];
      if (step?.note !== note.id) throw new Error(`the saved brain does not follow the scenario's notes at ${note.id}`);
      await applyDelta(lib, adapter, login.value.graphId, step.delta);
      const filed = saved.filing[index];
      filing.push(filed);
      if (filed.ok) for (const r of filed.replaced ?? []) removedTexts.push(tokens(`${r.title} ${r.summary}`));
      said.push(tokens(note.text));
      if (onEvent !== undefined) {
        const shot = await snapshot();
        onEvent({ type: 'note', index, note, filing: filed, graph: shot, tracked: standing(shot), added: null });
      }
      for (const q of scenario.questions.filter((x) => x.after === note.id)) {
        if (!(await ask(q))) {
          onEvent?.({ type: 'end', aborted: true });
          return finish(true);
        }
        clock.value = Math.max(clock.value, timeOf(note.at));
      }
      continue;
    }
    // the seeded facts dated before this note go in first, so the brain at each step looks as it would have at that time
    let due = seededSoFar;
    while (due < seedFacts.length && seedFacts[due].at < timeOf(note.at)) due++;
    if (due > seededSoFar) {
      await writeSeedFacts(lib, adapter, login.value.graphId, seedFacts.slice(seededSoFar, due));
      seededSoFar = due;
    }
    const before = filer.log.length;
    // R-028 D5: the note's own date (its `at`, in UTC) goes to the model as today
    const proposed = await filerCaci.propose(token, { text: note.text, timeZone: 'UTC' });
    let error = null;
    const replaced = proposed.ok && Array.isArray(proposed.value.summary?.removed) ? proposed.value.summary.removed.map((r) => ({ id: r.id, title: r.title, summary: r.summary })) : [];
    let tidied = 0;
    if (!proposed.ok) error = { stage: 'propose', source: proposed.error.source, code: proposed.error.error?.code ?? null, message: proposed.error.error?.message ?? null };
    else {
      const approved = await filerCaci.approve(token, proposed.value.id, { leaveOpen: [] });
      if (!approved.ok) error = { stage: 'approve', source: approved.error.source, code: approved.error.error?.code ?? null, message: approved.error.error?.message ?? null };
      else {
        tidied = approved.value.tidied?.length ?? 0;
        for (const r of replaced) removedTexts.push(tokens(`${r.title} ${r.summary}`));
      }
    }
    const requests = filer.log.slice(before).filter((e) => e.capability === 'categorise');
    filing.push({ note: note.id, at: note.at, ok: error === null, error, attempts: requests.length, tokens: sum(requests.map((e) => e.usage).filter((u) => u !== null)), replaced: error === null ? replaced : [], tidied, facts: error === null && proposed.ok ? (proposed.value.summary.newItems?.length ?? 0) : 0 });
    said.push(tokens(note.text));
    if (record) {
      const now = await snapshot();
      steps.push({ note: note.id, delta: graphDelta(previous, now) });
      previous = now;
    }
    if (onEvent !== undefined) {
      const shot = await snapshot();
      const summary = proposed.ok ? proposed.value.summary : null;
      const ids = (list) => (Array.isArray(list) ? list : []);
      onEvent({
        type: 'note', index: filing.length - 1, note, filing: filing.at(-1), graph: shot, tracked: standing(shot),
        added: summary === null ? null : { items: ids(summary.newItems), updatedItems: ids(summary.updatedItems), categories: ids(summary.newCategories), reusedCategories: ids(summary.reusedCategories) },
      });
    }
    for (const q of scenario.questions.filter((x) => x.after === note.id)) {
      if (!(await ask(q))) {
        onEvent?.({ type: 'end', aborted: true });
        return finish(true);
      }
      clock.value = Math.max(clock.value, timeOf(note.at));
    }
  }
  if (saved === undefined && seededSoFar < seedFacts.length) {
    // (never reached today: every seeded fact is dated before the last note)
    await writeSeedFacts(lib, adapter, login.value.graphId, seedFacts.slice(seededSoFar));
    seededSoFar = seedFacts.length;
  }
  onEvent?.({ type: 'end', aborted: false });
  return finish(false);
}
