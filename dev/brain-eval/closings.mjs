// Judging what filing closes (R-031 D13, TY-AC-05 to 07, 10): in a scenario where any note states `closes`, every note's filing is compared
// with what that note settles, by rules and with no model. A fact closed that the note does not settle is a failure: it is work forgotten.
// One left open that the note settles is a miss: a nuisance. Pure.
import { containsPhrase, tokens } from './text.mjs';

export const CLOSES_FIELDS = Object.freeze(['says', 'edition']);
const textOf = (data) => [data?.title, data?.summary].filter((x) => typeof x === 'string').join(' ');

/** Whether a scenario's closings are judged at all. */
export const judgesClosings = (scenario) => scenario.notes.some((n) => n.closes !== undefined);

/** What one filing closed, against what its note settles: `closed` that was expected, `unsupported` that was not, and `missed`. */
export function judgeClosings(expected = [], delta) {
  const closed = delta.upsert.filter((n) => n.partition === 'item' && n.data?.state === 'closed').map((n) => n.data);
  const about = (e, data) => containsPhrase(tokens(textOf(data)), tokens(e.says)) && (e.edition === undefined || data.edition === e.edition);
  const said = (data) => `${data.summary ?? data.title ?? ''}${data.edition === undefined ? '' : ` (${data.edition})`}`;
  return {
    closed: closed.filter((d) => expected.some((e) => about(e, d))).map(said),
    unsupported: closed.filter((d) => !expected.some((e) => about(e, d))).map(said),
    missed: expected.filter((e) => !closed.some((d) => about(e, d))).map((e) => `${e.says}${e.edition === undefined ? '' : ` (${e.edition})`}`),
  };
}

/** Everything wrong with a note's `closes`, as sentences. */
export function closesProblems(note) {
  if (!Array.isArray(note.closes)) return ['closes must be a list'];
  const problems = [];
  note.closes.forEach((e, i) => {
    const where = `closes ${i + 1}`;
    if (typeof e !== 'object' || e === null || Array.isArray(e)) return problems.push(`${where} must be an object`);
    for (const key of Object.keys(e)) if (!CLOSES_FIELDS.includes(key)) problems.push(`${where}: unknown field "${key}"`);
    if (typeof e.says !== 'string' || tokens(e.says).length === 0) problems.push(`${where}: says must be a non-empty phrase of the open fact`);
    if (e.edition !== undefined && (typeof e.edition !== 'string' || e.edition === '')) problems.push(`${where}: edition must be a label such as "2027"`);
  });
  return problems;
}

/** The counts of a run, or null when no scenario of it states what its notes settle. */
export function closingCounts(filing) {
  const judged = filing.filter((f) => f.closings !== undefined);
  if (judged.length === 0) return null;
  const all = (name) => judged.flatMap((f) => f.closings[name].map((says) => ({ note: f.note, says })));
  const [closed, unsupported, missed] = [all('closed'), all('unsupported'), all('missed')];
  return { expected: judged.reduce((n, f) => n + f.closings.expected, 0), closed: closed.length, unsupported, missed };
}
