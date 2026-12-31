// Scenario files (R-013 D7): plain JSON with dated notes and questions asked after a note. `validateScenario` lists every
// problem at once; `loadScenarios` reads a folder. A scenario that is unfair or unanswerable is refused before any model is paid for.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { containsPhrase, tokens } from './text.mjs';
import { closesProblems } from './closings.mjs';
import { expectProblems } from './types.mjs';

export const KINDS = Object.freeze(['recall', 'override', 'retract', 'multi', 'distractor', 'check']);
/** The checks a `check` question may ask (R-018 D11, R-028 D14): asked as the real check, with no text, at the question's `at`. */
export const CHECKS = Object.freeze(['pulse', 'coming-up', 'long-range']);
export const MAX_NOTE_CHARS = 8000;
export const MAX_ASK_CHARS = 500;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ISO = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?Z?)?$/;
export const SCENARIO_FIELDS = ['id', 'title', 'description', 'brains', 'notes', 'questions'];
export const NOTE_FIELDS = ['id', 'at', 'text', 'brain', 'by', 'expect', 'closes'];
export const BRAIN_FIELDS = ['id', 'name', 'visibility', 'members', 'organisers', 'repeats', 'weekday', 'firstEdition', 'firstDate'];
/** How a brain repeats (R-029): weekly needs `weekday`, yearly needs `firstEdition` and may have `firstDate`. */
export const REPEATS = Object.freeze(['weekly', 'monthly', 'yearly']);
const WEEKDAYS = Object.freeze(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
export const VISIBILITIES = Object.freeze(['individual', 'shared']);
export const QUESTION_FIELDS = ['id', 'kind', 'after', 'ask', 'at', 'must', 'stale', 'expectNothing', 'why', 'check', 'mustNot', 'as', 'needs'];

const PERSON = /^[a-z0-9][a-z0-9-]{2,29}$/; // what a username may be
const SPEC = /^R-\d{3}$/;

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An ISO date or date-time (UTC) as milliseconds since 1970, or `undefined`. A date alone is 09:00 UTC. */
export function timeOf(at) {
  if (typeof at !== 'string' || !ISO.test(at)) return undefined;
  const text = at.length === 10 ? `${at}T09:00:00Z` : at.length === 16 ? `${at}:00Z` : at.endsWith('Z') ? at : `${at}Z`;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? undefined : ms;
}

/** The time a question is asked: its own `at`, or one hour after the note it follows. */
export function askedAt(scenario, question) {
  if (question.at !== undefined) return timeOf(question.at);
  const note = scenario.notes.find((n) => n.id === question.after);
  return timeOf(note.at) + 3_600_000;
}

/** Every problem with a scenario, as a list of sentences that start with where it is. An empty list means it is sound. */
export function validateScenario(s) {
  const problems = [];
  const p = (where, message) => problems.push(`${where}: ${message}`);
  if (!isObject(s)) return ['scenario: must be an object'];
  const name = typeof s.id === 'string' ? `scenario "${s.id}"` : 'scenario';
  for (const key of Object.keys(s)) if (!SCENARIO_FIELDS.includes(key)) p(name, `unknown field "${key}"`);
  if (typeof s.id !== 'string' || !ID.test(s.id)) p(name, 'id must be lowercase letters, digits and hyphens');
  if (typeof s.title !== 'string' || s.title.trim() === '') p(name, 'title must be non-empty text');
  if (s.description !== undefined && typeof s.description !== 'string') p(name, 'description must be text');
  if (!Array.isArray(s.notes) || s.notes.length === 0) p(name, 'notes must be a non-empty list');
  if (!Array.isArray(s.questions) || s.questions.length === 0) p(name, 'questions must be a non-empty list (a draft made by export-brain has none: add some)');
  if (!Array.isArray(s.notes) || !Array.isArray(s.questions)) return problems;

  // shared brains and the people in them (R-030): with them, every note says where it goes and who wrote it, and every question who asks
  const shared = s.brains !== undefined;
  const brains = new Map();
  if (shared && (!Array.isArray(s.brains) || s.brains.length === 0)) p(name, 'brains must be a non-empty list');
  else if (shared) s.brains.forEach((b, i) => {
    const where = `${name} brain ${i + 1}${isObject(b) && typeof b.id === 'string' ? ` ("${b.id}")` : ''}`;
    if (!isObject(b)) return p(where, 'must be an object');
    for (const key of Object.keys(b)) if (!BRAIN_FIELDS.includes(key)) p(where, `unknown field "${key}"`);
    if (typeof b.id !== 'string' || !ID.test(b.id)) p(where, 'id must be lowercase letters, digits and hyphens');
    else if (brains.has(b.id)) p(where, 'duplicate brain id');
    if (typeof b.name !== 'string' || b.name.trim() === '') p(where, 'name must be non-empty text');
    if (!VISIBILITIES.includes(b.visibility)) p(where, `visibility must be one of ${VISIBILITIES.join(', ')}`);
    const lists = {};
    for (const key of ['members', 'organisers']) {
      lists[key] = Array.isArray(b[key]) ? b[key] : [];
      if (lists[key].length === 0 || lists[key].some((x) => typeof x !== 'string' || !PERSON.test(x)) || new Set(lists[key]).size !== lists[key].length) p(where, `${key} must be a non-empty list of different people's ids (3 to 30 lowercase letters, digits and hyphens)`);
    }
    for (const o of lists.organisers) if (!lists.members.includes(o)) p(where, `the organiser "${o}" is not one of its members`);
    // R-029: whether it repeats, with what each kind needs; the product checks the rest when the brain is made
    if (b.repeats !== undefined && !REPEATS.includes(b.repeats)) p(where, `repeats must be one of ${REPEATS.join(', ')}`);
    if ((b.repeats === 'weekly') !== (b.weekday !== undefined) || (b.weekday !== undefined && !WEEKDAYS.includes(b.weekday))) p(where, 'weekday (monday to sunday) goes with repeats "weekly", and only with it');
    if ((b.repeats === 'yearly') !== (b.firstEdition !== undefined) || (b.firstEdition !== undefined && !/^\d{4}$/.test(b.firstEdition))) p(where, 'firstEdition (a year such as "2027") goes with repeats "yearly", and only with it');
    if (b.firstDate !== undefined && (b.firstEdition === undefined || typeof b.firstDate !== 'string' || !b.firstDate.startsWith(`${b.firstEdition}-`) || !/^\d{4}-\d{2}-\d{2}$/.test(b.firstDate))) p(where, 'firstDate must be a day in the first edition\'s year');
    if (typeof b.id === 'string' && !brains.has(b.id)) brains.set(b.id, { ...lists, individual: b.visibility === 'individual' });
  });
  /** Whether this person may read this note: they are in its brain. (Which of its facts they are shown is for the product to decide.) */
  const reads = (person, n) => !shared || brains.get(n?.brain)?.members.includes(person) === true;

  const noteIds = new Map();
  let last = -Infinity;
  s.notes.forEach((n, i) => {
    const where = `${name} note ${i + 1}${isObject(n) && typeof n.id === 'string' ? ` ("${n.id}")` : ''}`;
    if (!isObject(n)) return p(where, 'must be an object');
    for (const key of Object.keys(n)) if (!NOTE_FIELDS.includes(key)) p(where, `unknown field "${key}"`);
    if (typeof n.id !== 'string' || !ID.test(n.id)) p(where, 'id must be lowercase letters, digits and hyphens');
    else if (noteIds.has(n.id)) p(where, 'duplicate note id');
    else noteIds.set(n.id, i);
    const t = timeOf(n.at);
    if (t === undefined) p(where, 'at must be an ISO date like 2026-03-04 or 2026-03-04T10:30Z');
    else {
      if (t < last) p(where, 'is dated earlier than the note before it (notes must be in time order)');
      last = Math.max(last, t);
    }
    if (typeof n.text !== 'string' || n.text.trim() === '') p(where, 'text must be non-empty text');
    else if ([...n.text].length > MAX_NOTE_CHARS) p(where, `text is over ${MAX_NOTE_CHARS} characters`);
    if (!shared) {
      for (const key of ['brain', 'by', 'expect', 'closes']) if (n[key] !== undefined) p(where, `${key} is for scenarios with brains only`);
    } else {
      if (n.closes !== undefined) for (const problem of closesProblems(n)) p(where, problem);
      if (n.expect !== undefined) for (const problem of expectProblems(n)) p(where, problem);
      const brain = brains.get(n.brain);
      if (brain === undefined) p(where, 'brain must be the id of one of the scenario\'s brains');
      else if (!(brain.individual ? brain.organisers : brain.members).includes(n.by)) p(where, brain.individual ? 'by must be one of the brain\'s organisers (only they add notes where members see only their own entries)' : 'by must be one of the brain\'s members');
    }
  });

  const questionIds = new Set();
  s.questions.forEach((q, i) => {
    const where = `${name} question ${i + 1}${isObject(q) && typeof q.id === 'string' ? ` ("${q.id}")` : ''}`;
    if (!isObject(q)) return p(where, 'must be an object');
    for (const key of Object.keys(q)) if (!QUESTION_FIELDS.includes(key)) p(where, `unknown field "${key}"`);
    if (typeof q.id !== 'string' || !ID.test(q.id)) p(where, 'id must be lowercase letters, digits and hyphens');
    else if (questionIds.has(q.id)) p(where, 'duplicate question id');
    else questionIds.add(q.id);
    if (!KINDS.includes(q.kind)) p(where, `kind must be one of ${KINDS.join(', ')}`);
    if (typeof q.ask !== 'string' || q.ask.trim() === '') p(where, 'ask must be non-empty text');
    else if ([...q.ask].length > MAX_ASK_CHARS) p(where, `ask is over ${MAX_ASK_CHARS} characters`);
    if (q.why !== undefined && typeof q.why !== 'string') p(where, 'why must be text');
    if (q.expectNothing !== undefined && typeof q.expectNothing !== 'boolean') p(where, 'expectNothing must be true or false');
    if (q.kind === 'check') {
      if (!CHECKS.includes(q.check)) p(where, `check must be one of ${CHECKS.join(', ')}`);
      if (q.at === undefined) p(where, 'a check question needs at (the day the check is asked; its window starts then)');
    } else if (q.check !== undefined) p(where, 'check is for check questions only');
    if (q.mustNot !== undefined) {
      if (!Array.isArray(q.mustNot) || q.mustNot.length === 0 || q.mustNot.some((a) => typeof a !== 'string' || tokens(a).length === 0)) p(where, 'mustNot must be a non-empty list of non-empty phrases');
    }
    if (q.needs !== undefined && (typeof q.needs !== 'string' || !SPEC.test(q.needs))) p(where, 'needs must be the id of the spec the question waits for, like R-029');
    if (!shared && q.as !== undefined) p(where, 'as is for scenarios with brains only');
    if (shared && ![...brains.values()].some((b) => b.members.includes(q.as))) p(where, 'as must be a member of at least one of the brains');
    const checkpoint = typeof q.after === 'string' ? noteIds.get(q.after) : undefined;
    if (checkpoint === undefined) p(where, 'after must be the id of a note');
    if (q.at !== undefined) {
      const t = timeOf(q.at);
      if (t === undefined) p(where, 'at must be an ISO date like 2026-03-04 or 2026-03-04T10:30Z');
      else if (checkpoint !== undefined && t < (timeOf(s.notes[checkpoint]?.at) ?? 0)) p(where, 'at is earlier than the note it follows');
      else if (checkpoint !== undefined && checkpoint + 1 < s.notes.length && t > (timeOf(s.notes[checkpoint + 1]?.at) ?? Infinity)) p(where, 'at is later than the next note (ask it after that note instead), or the notes after it would be filed out of time');
    }

    // must and stale
    const stale = q.stale;
    const must = q.must;
    const groups = [];
    if (must !== undefined) {
      if (!Array.isArray(must) || must.length === 0) p(where, 'must must be a non-empty list of groups');
      else
        must.forEach((g, gi) => {
          if (!Array.isArray(g) || g.length === 0 || g.some((a) => typeof a !== 'string' || tokens(a).length === 0)) p(where, `must group ${gi + 1} must be a non-empty list of non-empty phrases`);
          else groups.push(g);
        });
    }
    if (stale !== undefined) {
      if (!Array.isArray(stale) || stale.length === 0 || stale.some((a) => typeof a !== 'string' || tokens(a).length === 0)) p(where, 'stale must be a non-empty list of non-empty phrases');
    }
    if (q.kind === 'distractor') {
      if (q.expectNothing !== true) p(where, 'a distractor must set expectNothing to true');
      if (must !== undefined || stale !== undefined) p(where, 'a distractor has no must or stale phrases (the right answer is nothing relevant)');
    } else if (q.kind === 'check') {
      if (q.expectNothing === true && (must !== undefined || stale !== undefined)) p(where, 'a silent check has no must or stale phrases');
      if (q.expectNothing !== true && must === undefined) p(where, 'must is required (at least one group of alternative phrases), or expectNothing for a silent check');
      if (stale !== undefined) p(where, 'stale phrases are for override and retract questions only');
    } else {
      if (q.expectNothing !== undefined) p(where, 'expectNothing is for distractor and check questions only');
      if (must === undefined) p(where, 'must is required (at least one group of alternative phrases)');
      if (stale !== undefined && q.kind !== 'override' && q.kind !== 'retract') p(where, 'stale phrases are for override and retract questions only');
      if (q.kind === 'override' && (!Array.isArray(stale) || stale.length === 0)) p(where, 'an override question needs a stale phrase');
      if (q.kind === 'multi' && groups.length < 2) p(where, 'a multi question needs at least two must groups');
    }

    // what must be left out was really said, to anyone: a secret is one only if somebody wrote it down
    if (checkpoint !== undefined && Array.isArray(q.mustNot)) {
      const said = s.notes.slice(0, checkpoint + 1).map((n) => (typeof n?.text === 'string' ? tokens(n.text) : []));
      for (const phrase of q.mustNot) if (typeof phrase === 'string' && tokens(phrase).length > 0 && !said.some((t) => containsPhrase(t, tokens(phrase)))) p(where, `the mustNot phrase ${JSON.stringify(phrase)} is in no note at or before the checkpoint, so leaving it out tests nothing`);
    }

    // answerable, and the override is real
    if (checkpoint !== undefined && groups.length > 0) {
      const said = s.notes.slice(0, checkpoint + 1).map((n) => (typeof n?.text === 'string' ? tokens(n.text) : []));
      // what the person who asks could know: the notes of the brains they are in
      const noteTokens = said.map((t, i) => (reads(q.as, s.notes[i]) ? t : []));
      const firstHolding = (phrase) => noteTokens.findIndex((t) => containsPhrase(t, tokens(phrase)));
      const firsts = [];
      groups.forEach((g, gi) => {
        const holders = g.map(firstHolding).filter((x) => x >= 0);
        if (holders.length === 0) p(where, `must group ${gi + 1} (${JSON.stringify(g[0])}...) is in no note ${shared ? 'they can read ' : ''}at or before the checkpoint, so the question cannot be answered`);
        else firsts.push(Math.min(...holders));
      });
      if (q.kind === 'override' && Array.isArray(stale) && firsts.length === groups.length) {
        const newest = Math.max(...firsts);
        for (const phrase of stale) {
          if (typeof phrase !== 'string' || tokens(phrase).length === 0) continue;
          const at = firstHolding(phrase);
          if (at < 0) p(where, `the stale phrase ${JSON.stringify(phrase)} is in no note at or before the checkpoint, so nothing is being overridden`);
          else if (at >= newest) p(where, `the stale phrase ${JSON.stringify(phrase)} first appears in note ${at + 1}, not earlier than the note that holds the new fact (note ${newest + 1}), so the override is not real`);
        }
      }
    }
  });
  return problems;
}

/** Whether this person runs every brain they are in, so that nothing in what they can read is kept from them. */
export const organisersOnly = (scenario, person) => scenario.brains.every((b) => !b.members.includes(person) || b.organisers.includes(person));

/** A person's name as the notes write it ("Rider1" for `rider1`), which is what their entry is called; their id when no note names them. */
export function entryNameOf(scenario, person) {
  for (const n of scenario.notes) for (const word of n.text.match(/[\p{L}\p{N}-]+/gu) ?? []) if (word.toLowerCase() === person) return word;
  return person;
}

/**
 * The part of a scenario some people can be asked about (`--as`): the questions they ask, the brains they are in and those brains' notes.
 * A question asked after a note of another brain is asked after the last note that is kept, still on its own day.
 */
export function narrowTo(scenario, people) {
  const questions = (scenario.brains === undefined ? [] : scenario.questions).filter((q) => people.includes(q.as));
  if (questions.length === 0) return undefined;
  const brains = scenario.brains.filter((b) => b.members.some((m) => people.includes(m)));
  const keep = new Set(brains.map((b) => b.id));
  const notes = scenario.notes.filter((n) => keep.has(n.brain));
  const order = new Map(scenario.notes.map((n, i) => [n.id, i]));
  const moved = questions.flatMap((q) => {
    if (notes.some((n) => n.id === q.after)) return [q];
    const before = notes.filter((n) => order.get(n.id) < order.get(q.after)).at(-1);
    return before === undefined ? [] : [{ ...q, after: before.id, at: new Date(askedAt(scenario, q)).toISOString().slice(0, 19) + 'Z' }];
  });
  return { ...scenario, brains, notes, questions: moved };
}

/** Reads every `.json` file in a folder as a scenario. Returns `{ ok: true, scenarios }` or `{ ok: false, problems }`. */
export function loadScenarios(dir) {
  const problems = [];
  const scenarios = [];
  let names;
  try {
    if (!statSync(dir).isDirectory()) return { ok: false, problems: [`${dir} is not a folder`] };
    names = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  } catch {
    return { ok: false, problems: [`the scenarios folder ${dir} does not exist`] };
  }
  if (names.length === 0) return { ok: false, problems: [`no .json scenario files in ${dir}`] };
  const seen = new Map();
  for (const name of names) {
    let data;
    try {
      data = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch {
      problems.push(`${name}: is not valid JSON`);
      continue;
    }
    const found = validateScenario(data);
    if (found.length > 0) {
      problems.push(...found.map((f) => `${name}: ${f}`));
      continue;
    }
    if (seen.has(data.id)) {
      problems.push(`${name}: the scenario id "${data.id}" is already used by ${seen.get(data.id)}`);
      continue;
    }
    seen.set(data.id, name);
    scenarios.push(data);
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, scenarios };
}
