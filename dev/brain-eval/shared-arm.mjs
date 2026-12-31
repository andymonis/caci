// The brain arm for a scenario with shared brains and several people (R-030 D13 to D17): each note is filed by its writer to its brain
// through the real propose and approve, and each question is asked by its person over whatever the product lets them read. What a person
// sees is decided by the product alone; nothing here filters for them. Approving does what an organiser would do without correcting the
// model: a name that has no entry yet gets one, and every other choice of who a fact is for stands as proposed, so a wrong one shows.
import { entriesOf, groupsIn, lostAt, NO_ANSWER, recordingClient, refusingClient, snapshotOf, sumTokens } from './brain-arm.mjs';
import { applyDelta, graphDelta } from './saved-brain.mjs';
import { askedAt, entryNameOf, organisersOnly, timeOf } from './scenario.mjs';
import { scoreAnswer } from './score.mjs';
import { containsPhrase, tokens } from './text.mjs';
import { judgeClosings, judgesClosings } from './closings.mjs';
import { judgeFiling } from './types.mjs';

const HUGE = 1_000_000;
const DAY = 86_400_000;
const PASSWORD = 'correct horse 7 staple';
const LIMITS = Object.freeze({ maxCirclesPerUser: 1000, maxMembersPerCircle: 1000, maxOpenInvitationsPerCircle: 1000 });
const EMPTY = Object.freeze({ items: [], categories: [], edges: [] });
const textOf = (data) => Object.values(data ?? {}).filter((v) => typeof v === 'string').join(' ');

/** Files a scenario's notes into its shared brains and asks its questions. The same parameters and result as `runBrainArm`, without filler or seeded facts. */
export async function runSharedArm({ lib, controls, scenario, fileWith, answerWith, makeClient, repeat = 1, replace = true, record = false, saved, statusLimits = {}, signal, onResult }) {
  const filing = [];
  const answers = [];
  const steps = [];
  const judged = judgesClosings(scenario);
  const closingsOf = (note, delta) => (judged ? { closings: { expected: note.closes?.length ?? 0, ...judgeClosings(note.closes, delta) } } : {});
  const clock = { value: timeOf(scenario.notes[0].at) };
  const now = () => clock.value;
  const stopped = () => signal?.aborted === true;

  const adapter = lib.createMemoryAdapter();
  const userStore = lib.createMemoryUserStore();
  const users = lib.createUserController({
    users: userStore,
    sessions: lib.createMemorySessionStore({ idleMs: HUGE * DAY, absoluteMs: HUGE * DAY, renewEveryMs: DAY }),
    graphAdapter: adapter,
    hasher: lib.createPasswordHasher({ params: { N: 16, r: 1, p: 1 } }),
    loginThrottle: lib.createLoginThrottle(),
    registrationThrottle: lib.createRegistrationThrottle({ max: HUGE }),
    clock: now,
  });
  const circles = lib.createMemoryCircleStore();
  const entries = lib.createMemoryEntryStore();
  const editionStore = lib.createMemoryEditionStore();
  const scopes = lib.createScopeResolver({ users, store: circles, entries });

  const people = new Map(); // person -> { token, userId }
  for (const person of new Set(scenario.brains.flatMap((b) => b.members))) {
    const who = { username: person, password: PASSWORD };
    const made = await users.register({ ...who, displayName: person }, { clientKey: person });
    const login = made.ok ? await users.login(who, { clientKey: person }) : made;
    if (!login.ok) throw new Error(`the person "${person}" could not be made: ${login.error.message}`);
    people.set(person, { token: login.value.token, userId: login.value.user.id });
  }
  const personOf = new Map([...people].map(([name, p]) => [p.userId, name]));
  const brains = new Map(); // id -> { circleId, graphId, shot, known }
  for (const [i, b] of scenario.brains.entries()) {
    const circleId = `c${String(i + 1).padStart(16, '0')}`;
    const [owner, ...managers] = b.organisers;
    const must = (r) => {
      if (!r.ok) throw new Error(`the brain "${b.id}" could not be made: ${r.error.message}`);
    };
    // R-029: a brain that repeats is made so, and a yearly one with its first edition, as the back office does
    const repeat = b.repeats === undefined ? {} : { repeats: b.repeats, ...(b.weekday === undefined ? {} : { weekday: b.weekday }) };
    must(await circles.createCircle({ id: circleId, name: b.name, visibility: b.visibility, ...repeat, createdAt: now() }, people.get(owner).userId, LIMITS));
    if (b.firstEdition !== undefined) must(await editionStore.create({ circleId, label: b.firstEdition, ...(b.firstDate === undefined ? {} : { date: b.firstDate }), createdAt: now() }));
    must(await lib.createGraph(adapter, lib.circleGraphId(circleId)));
    for (const [n, person] of b.members.filter((m) => m !== owner).entries()) {
      const invitation = `i${String(i * 1000 + n + 1).padStart(16, '0')}`;
      must(await circles.createInvitation({ id: invitation, circleId, username: person, role: managers.includes(person) ? 'manager' : 'member', invitedBy: people.get(owner).userId, createdAt: now(), expiresAt: now() + DAY }, LIMITS, now()));
      must(await circles.acceptInvitation(invitation, people.get(person).userId, person, now(), LIMITS));
    }
    brains.set(b.id, { circleId, graphId: lib.circleGraphId(circleId), individual: b.visibility === 'individual', shot: EMPTY, known: new Set() });
    // a member of an individual brain has their entry from the start; a rebuilt brain brings its entries with it, as its facts name their handles
    if (b.visibility === 'individual' && saved === undefined) {
      for (const person of b.members.filter((m) => !b.organisers.includes(m))) must(await entries.create({ circleId, handle: lib.newEntryHandle(), name: entryNameOf(scenario, person), userId: people.get(person).userId, createdAt: now() }));
    }
  }

  const config = (capability, choice) => {
    const r = lib.createLlmConfig({ capabilities: { [capability]: choice } });
    if (!r.ok) throw new Error(`bad model choice: ${r.error.message}`);
    return r.value;
  };
  const filer = recordingClient(makeClient({ role: 'file', label: fileWith.label, choice: fileWith.choice }));
  const capture = lib.createController({
    adapter, llm: lib.createLlm({ client: filer.client, controls, config: config('categorise', fileWith.choice), now }), now, ...(replace && controls.categorise.settings.maxReplaces > 0 ? {} : { candidates: false }),
    ids: lib.createItemIdGenerator({ now, prefix: 'note' }), proposalIds: lib.createItemIdGenerator({ now, prefix: 'prop' }), maxPending: HUGE,
  });
  const base = {
    users, capture, graphAdapter: adapter, scopes, entries, people: lib.createCirclePeople({ circles, entries, directory: userStore }), clock: now,
    editions: lib.createEditionFiling({ circles, editions: editionStore, clock: now }),
    limits: { maxPendingPerUser: HUGE, proposalsPerHour: HUGE, statusPerHour: HUGE, status: { maxPerScope: HUGE, maxReadPerScope: HUGE, ...statusLimits } },
    ...(lib.checkTexts === undefined ? {} : { checkTexts: lib.checkTexts }),
    // the change log, when filing is shown the words of earlier notes (T-455)
    ...(controls.categorise.settings.maxSourceChars > 0 ? { ledger: lib.createMemoryLedgerStore(), sourceWords: true } : {}),
  };
  const filerCaci = lib.createCaciController(base);
  const answerers = answerWith.map((m) => {
    const rec = recordingClient(m.none === true ? refusingClient() : makeClient({ role: 'answer', label: m.label, choice: m.choice }));
    return { model: m, rec, caci: lib.createCaciController({ ...base, llm: lib.createLlm({ client: rec.client, controls, config: config('status', m.choice), now }) }) };
  });

  /** The current facts, one token list each: those this person is shown, and those of their brains that are kept from them. */
  async function factsFor(token) {
    const readable = await scopes.readable(token);
    if (!readable.ok) throw new Error(`could not list the brains: ${readable.error.message}`);
    const shown = [];
    const kept = [];
    for (const scope of readable.value) {
      const current = (shot) => shot.items.filter((n) => n.data?.state !== 'superseded');
      const seen = current(await snapshotOf(lib, scope.reader(adapter), scope.graphId));
      const ids = new Set(seen.map((n) => n.id));
      shown.push(...seen.map((n) => tokens(textOf(n.data))));
      if (!scope.whole) kept.push(...current(await snapshotOf(lib, adapter, scope.graphId)).filter((n) => !ids.has(n.id)).map((n) => tokens(textOf(n.data))));
    }
    return { shown, kept };
  }

  const removedTexts = [];
  async function ask(question) {
    const { token } = people.get(question.as);
    // what must not reach the model: for a check, what is outside its window; for anyone who runs none of the brains, what is not for them
    const guarded = question.mustNot !== undefined && (question.kind === 'check' || !organisersOnly(scenario, question.as));
    for (const a of answerers) {
      for (let run = 1; run <= repeat; run++) {
        if (stopped()) return false;
        clock.value = askedAt(scenario, question);
        const { shown, kept } = await factsFor(token);
        const before = a.rec.log.length;
        const r = await a.caci.status(token, question.kind === 'check' ? { check: question.check, timeZone: 'UTC' } : { text: question.ask, timeZone: 'UTC' });
        const requests = a.rec.log.slice(before).filter((e) => e.capability === 'status');
        const none = a.model === NO_ANSWER || a.model.none === true;
        const view = r.ok ? r.value : null;
        const score = none ? null : scoreAnswer(question, view === null ? null : { headline: view.headline, points: view.points, nothing: view.nothing });
        const context = requests[0] === undefined ? '' : entriesOf(requests[0].content);
        const must = question.must ?? [];
        const sent = [tokens(context)];
        const inBrain = groupsIn(must, shown);
        const inContext = groupsIn(must, sent);
        const inAnswer = none ? [] : score.groups.map((g) => g.met);
        const inRemoved = groupsIn(must, removedTexts);
        const diagnostic = question.expectNothing === true && !guarded ? null : {
          inBrain, inContext, inAnswer, inRemoved, lostAt: lostAt(inBrain, inContext, inAnswer, inRemoved),
          // stored, but marked as not for the person who asks
          keptBack: groupsIn(must, kept).map((held, i) => held && !inBrain[i]),
          ...(guarded ? { leaked: question.mustNot.filter((phrase) => sent.some((t) => containsPhrase(t, tokens(phrase)))) } : {}),
        };
        const result = {
          arm: 'brain', scenario: scenario.id, question: question.id, kind: question.kind, as: question.as, ...(question.needs === undefined ? {} : { needs: question.needs }), model: a.model.label, run,
          ...(none ? { noAnswer: true, pass: null, score: null, error: null } : { pass: score.pass, score, error: r.ok ? null : { source: r.error.source, code: r.error.error?.code ?? null, message: r.error.error?.message ?? null } }),
          answer: view === null ? null : { headline: view.headline, points: view.points.map((p) => p.text), nothing: view.nothing },
          tokens: sumTokens(requests.map((e) => e.usage).filter((u) => u !== null)), attempts: requests.length, contextChars: requests[0] === undefined ? null : context.length, entriesUsed: view?.entriesUsed ?? null, entriesLeftOut: view?.entriesLeftOut ?? null, diagnostic,
        };
        answers.push(result);
        onResult?.(result);
      }
    }
    return true;
  }

  /** Files one note as its writer. Returns its filing record. */
  async function file(note) {
    const { token } = people.get(note.by);
    const brain = brains.get(note.brain);
    const before = filer.log.length;
    const refused = (stage, e) => ({ stage, source: e.source, code: e.error?.code ?? null, message: e.error?.message ?? null });
    let error = null;
    let view;
    let done;
    const proposed = await filerCaci.propose(token, { text: note.text, timeZone: 'UTC', scope: { kind: 'circle', circleId: brain.circleId } });
    if (!proposed.ok) error = refused('propose', proposed.error);
    else {
      view = proposed.value;
      for (let attempt = 1; ; attempt++) {
        // a name with no entry gets one, as the organiser would say
        const audiences = (view.audiences ?? []).filter((a) => a.unknownName !== undefined).map((a) => ({ fact: a.fact, audience: 'entry', name: a.unknownName }));
        done = await filerCaci.approve(token, view.id, { leaveOpen: [], ...(audiences.length === 0 ? {} : { audiences }) });
        const code = done.ok ? undefined : done.error.error?.code;
        const again = code !== 'PREVIEW_CHANGED' || attempt === 3 ? undefined : await filerCaci.get(token, view.id);
        if (again?.ok !== true) break;
        view = again.value; // the new entry changed what the note replaces: the preview is read again, then approved
      }
      if (!done.ok) error = refused('approve', done.error);
    }
    const ok = error === null;
    const replaced = ok ? (view.summary?.removed ?? []).map((r) => ({ id: r.id, title: r.title, summary: r.summary })) : [];
    for (const r of replaced) removedTexts.push(tokens(`${r.title} ${r.summary}`));
    const requests = filer.log.slice(before).filter((e) => e.capability === 'categorise');
    return {
      note: note.id, at: note.at, brain: note.brain, by: note.by, ok, error, attempts: requests.length, tokens: sumTokens(requests.map((e) => e.usage).filter((u) => u !== null)),
      replaced, tidied: ok ? (done.value.tidied?.length ?? 0) : 0, facts: ok ? (view.summary.newItems?.length ?? 0) : 0, conflicts: view?.conflicts?.length ?? 0,
    };
  }

  /** What changed in a brain since it was last looked at: its graph, and the entries made. */
  async function changeTo(note) {
    const brain = brains.get(note.brain);
    const shot = await snapshotOf(lib, adapter, brain.graphId);
    const delta = graphDelta(brain.shot, shot);
    brain.shot = shot;
    const all = await entries.list(brain.circleId);
    const made = all.filter((e) => !brain.known.has(e.handle));
    for (const e of made) brain.known.add(e.handle);
    return { delta, entries: made.map((e) => ({ handle: e.handle, name: e.name, ...(e.userId === undefined ? {} : { person: personOf.get(e.userId) }) })), names: new Map(all.map((e) => [e.handle, e.name])) };
  }

  const finish = (aborted) => ({ filing, answers, aborted, seeded: 0, ...(record ? { steps } : {}) });
  for (const [index, note] of scenario.notes.entries()) {
    if (stopped()) return finish(true);
    clock.value = Math.max(clock.value, timeOf(note.at));
    if (saved !== undefined) {
      const step = saved.steps[index];
      if (step?.note !== note.id) throw new Error(`the saved brain does not follow the scenario's notes at ${note.id}`);
      const { circleId, graphId } = brains.get(note.brain);
      for (const e of step.entries ?? []) {
        const made = await entries.create({ circleId, handle: e.handle, name: e.name, ...(e.person === undefined ? {} : { userId: people.get(e.person).userId }), createdAt: now() });
        if (!made.ok) throw new Error(`could not rebuild the entries of the saved brain: ${made.error.message}`);
      }
      const known = new Set((await snapshotOf(lib, adapter, graphId)).categories.map((c) => c.id));
      await applyDelta(lib, adapter, graphId, step.delta);
      // the types are judged again, so a scenario's expectations can change without paying to file it again
      filing.push({ ...saved.filing[index], ...(note.expect === undefined ? {} : judgeFiling(note, step.delta, known)), ...closingsOf(note, step.delta) });
      for (const r of saved.filing[index].replaced ?? []) removedTexts.push(tokens(`${r.title} ${r.summary}`));
    } else {
      const filed = await file(note);
      const known = new Set(brains.get(note.brain).shot.categories.map((c) => c.id));
      const { delta, entries: made, names } = await changeTo(note);
      // who each new fact was marked for, so it can be checked against the note by eye (T-427)
      const facts = delta.upsert.filter((n) => n.partition === 'item' && n.data?.state !== 'superseded' && n.data?.state !== 'closed' && n.data?.audience !== undefined).map((n) => ({ text: n.data.summary ?? n.data.title ?? '', for: n.data.audience === 'entry' ? (names.get(n.data.entry) ?? 'an unknown entry') : n.data.audience }));
      filing.push({ ...filed, ...(brains.get(note.brain).individual ? { audiences: facts } : {}), ...(note.expect === undefined ? {} : judgeFiling(note, delta, known)), ...closingsOf(note, delta) });
      if (record) steps.push({ note: note.id, delta, entries: made });
    }
    for (const q of scenario.questions.filter((x) => x.after === note.id)) if (!(await ask(q))) return finish(true);
    clock.value = Math.max(clock.value, timeOf(note.at));
  }
  return finish(false);
}
