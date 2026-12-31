// Judging the types of facts (R-031): a note may state, in `expect`, the type each of its facts should be filed as. The facts a filing
// added are compared with that, by rules and with no model, and the new categories named after a kind of thing rather than a subject are
// listed (D10). Pure.
import { containsPhrase, tokens } from './text.mjs';

/** The five types (R-031 D7). A fact with no type, or with one that is not here, is a note (D8). */
export const TYPES = Object.freeze(['note', 'task', 'question', 'event', 'payment']);
export const EXPECT_FIELDS = Object.freeze(['says', 'type', 'open', 'when', 'due']);

export const typeOf = (data) => (TYPES.includes(data?.type) ? data.type : 'note');
/** Whether a fact is open (D11): a task or a question until it is closed, a payment only when it asks for money still to be paid. */
export function isOpen(data) {
  if (data?.state === 'closed') return false;
  const type = typeOf(data);
  return type === 'task' || type === 'question' || (type === 'payment' && data.open === true);
}

const KIND_WORDS = new Set(['payment', 'pay', 'money', 'finance', 'financial', 'task', 'to', 'do', 'todo', 'action', 'question', 'event', 'note', 'reminder', 'issue', 'open', 'outstanding', 'due']);
/** Whether a category's name says only what kind of thing is in it ("Payments", "To-do"), not what it is about. */
export function namesAKind(name) {
  const words = tokens(name);
  return words.length > 0 && words.every((w) => KIND_WORDS.has(w));
}

const asList = (type) => (Array.isArray(type) ? type : [type]);
const textOf = (data) => [data?.title, data?.summary].filter((x) => typeof x === 'string').join(' ');

/**
 * One verdict for each expectation of a note, over the facts its filing added (their data). A fact is about an expectation when its title
 * or summary holds the phrase. Several may be: one of the type expected is enough, but where a note is expected all of them must be notes,
 * as a price or a thought must not be on any list. `open`, `when` (a day or a month, or a list when any will do) and `due`, when given,
 * must all hold for one fact of the type: a date filed on another fact does not count. `got` is empty when no fact says it: lost at filing.
 */
export function judgeTypes(expected, facts) {
  return expected.map((e) => {
    const about = facts.filter((data) => containsPhrase(tokens(textOf(data)), tokens(e.says)));
    const types = asList(e.type);
    const right = (data) => types.includes(typeOf(data)) && (e.open === undefined || isOpen(data) === e.open) && (e.when === undefined || asList(e.when).includes(data.when)) && (e.due === undefined || (data.due === true) === e.due);
    const ok = about.length > 0 && (types.includes('note') ? about.every(right) : about.some(right));
    return { says: e.says, type: types, ...Object.fromEntries(['open', 'when', 'due'].filter((k) => e[k] !== undefined).map((k) => [k, e[k]])), got: about.map((data) => ({ type: typeOf(data), open: isOpen(data), ...(data.when === undefined ? {} : { when: data.when }), ...(data.due === true ? { due: true } : {}) })), ok };
  });
}

/** The system's own hidden index (R-028 months, R-029 editions, R-031 types): not categories anyone named. */
const SYSTEM_CATEGORY = /^(?:when|edition|fact-type)-/;

/** What a filing's change to the graph says about types: the verdicts, the new categories named after a kind, and the open facts nobody expected. */
export function judgeFiling(note, delta, knownCategories) {
  const facts = delta.upsert.filter((n) => n.partition === 'item' && n.data?.state !== 'superseded' && n.data?.state !== 'closed').map((n) => n.data); // what it closed is not what it filed
  const made = delta.upsert.filter((n) => n.partition === 'category' && !knownCategories.has(n.id) && !SYSTEM_CATEGORY.test(n.id)).map((n) => (typeof n.data?.name === 'string' ? n.data.name : n.id));
  // open facts no expectation is about: often a detail split from what it belongs to, such as a deadline apart from its amount
  const said = note.expect.map((e) => tokens(e.says));
  const extraOpen = facts.filter((data) => isOpen(data) && !said.some((s) => containsPhrase(tokens(textOf(data)), s))).map((data) => data.summary ?? data.title);
  return { types: judgeTypes(note.expect, facts), kindCategories: made.filter(namesAKind), extraOpen };
}

/** Everything wrong with a note's `expect`, as sentences. Each phrase must be in the note, or nothing filed from it could match. */
export function expectProblems(note) {
  if (!Array.isArray(note.expect)) return ['expect must be a list'];
  const problems = [];
  const said = typeof note.text === 'string' ? tokens(note.text) : [];
  note.expect.forEach((e, i) => {
    const where = `expect ${i + 1}`;
    if (typeof e !== 'object' || e === null || Array.isArray(e)) return problems.push(`${where} must be an object`);
    for (const key of Object.keys(e)) if (!EXPECT_FIELDS.includes(key)) problems.push(`${where}: unknown field "${key}"`);
    if (typeof e.says !== 'string' || tokens(e.says).length === 0) problems.push(`${where}: says must be a non-empty phrase`);
    else if (!containsPhrase(said, tokens(e.says))) problems.push(`${where}: the note does not say ${JSON.stringify(e.says)}`);
    const types = asList(e.type);
    if (types.length === 0 || types.some((t) => !TYPES.includes(t))) problems.push(`${where}: type must be one of ${TYPES.join(', ')}, or a list of them`);
    if (e.open !== undefined && typeof e.open !== 'boolean') problems.push(`${where}: open must be true or false`);
    if (e.due !== undefined && typeof e.due !== 'boolean') problems.push(`${where}: due must be true or false`);
    if (e.when !== undefined && (asList(e.when).length === 0 || asList(e.when).some((w) => typeof w !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(w)))) problems.push(`${where}: when must be a day like 2027-06-06 or a month like 2027-06, or a list of them`);
  });
  return problems;
}

/** The counts of a run, or null when no note of it stated a type. */
export function typeCounts(filing) {
  const judged = filing.filter((f) => Array.isArray(f.types));
  if (judged.length === 0) return null;
  const all = judged.flatMap((f) => f.types.map((t) => ({ ...t, note: f.note })));
  return { expected: all.length, right: all.filter((t) => t.ok).length, wrong: all.filter((t) => !t.ok), kindCategories: judged.flatMap((f) => f.kindCategories), extraOpen: judged.flatMap((f) => (f.extraOpen ?? []).map((says) => ({ note: f.note, says }))) };
}
