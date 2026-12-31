// The quick commands (R-031 D18): `/tasks`, `/questions`, `/payments`, `/events` and `/help`, and the words of the lists they show. Pure: no
// page access and no request. A list is an answer like any other (D19), numbered, with one fact behind each line.

import { pointText, sourcesText } from './status-view.js';

/** The commands that list facts, with the type each one lists. Verbs may not take these names (the service refuses to start). */
export const LISTS = Object.freeze({ tasks: 'task', questions: 'question', payments: 'payment', events: 'event' });
export const HELP = 'help';
export const LIST_WORDS = 'After a list, type "all" for the closed, paid or past ones too, or "more" for the next ones: for example /payments all.';

const plural = (n, one, many) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const COUNTED = Object.freeze({
  task: Object.freeze(['open task', 'open tasks', 'task in all', 'tasks in all']),
  question: Object.freeze(['open question', 'open questions', 'question in all', 'questions in all']),
  payment: Object.freeze(['payment to be paid', 'payments to be paid', 'payment in all, paid ones too', 'payments in all, paid ones too']),
  event: Object.freeze(['event', 'events', 'event in all, past ones too', 'events in all, past ones too']),
});
const NONE = Object.freeze({ task: 'No open tasks', question: 'No open questions', payment: 'Nothing to be paid', event: 'No events' });
const NONE_AT_ALL = Object.freeze({ task: 'No tasks', question: 'No questions', payment: 'No payments', event: 'No events' });

const typeOf = (command) => LISTS[command];

/** The headline: how many there are, and which of them these are when they do not all fit. `from` is how many came before. */
export function listHeadline(command, { all, total, count, from }) {
  const type = typeOf(command);
  if (total === 0) return `${(all ? NONE_AT_ALL : NONE)[type]}.`;
  const [one, many, oneAll, manyAll] = COUNTED[type];
  const counted = plural(total, all ? oneAll : one, all ? manyAll : many);
  return count === total ? `${counted}.` : `${counted}: ${from + 1} to ${from + count}.`;
}

const sentence = (text) => (/[.!?…]$/u.test(text) ? text : `${text}.`);
/** One fact as a line: what it says, an event's time and place after it, its date, and whether it is done with when that is not plain. */
export function listLine(fact, all) {
  const words = fact.summary || fact.title || 'A fact with no words';
  const details = fact.details ?? [];
  const text = details.length === 0 ? words : [words, ...details.map((d) => d.summary)].map(sentence).join(' ');
  const state = !all || fact.open === true || fact.type === 'event' ? '' : fact.type === 'payment' && fact.closed !== true ? 'already paid' : 'closed';
  return [text, fact.date ?? '', state].filter((x) => x !== '').join(' · ');
}

/** The lines of a list, and where it is all from, said once when every fact has the same source and on each line otherwise. */
export function listLines(facts, all) {
  const from = facts.map((f) => sourcesText([f.scope]));
  const origin = from.length > 0 && from.every((s) => s === from[0]) ? from[0] : '';
  return { origin, lines: facts.map((f) => (origin === '' ? pointText({ text: listLine(f, all), sources: [f.scope] }) : listLine(f, all))) };
}

/** What `/help` says: the lists, then the verbs, each with its line. */
export function helpLines(verbs) {
  return [
    '/tasks: what is still to be done.',
    '/questions: what nobody has answered yet.',
    '/payments: what is still to be paid.',
    '/events: what is coming, with its time and place.',
    LIST_WORDS,
    ...verbs.map((v) => `/${v.name} and the number of a line, such as /${v.name} 2: ${v.help}`),
  ];
}
