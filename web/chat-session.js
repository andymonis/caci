// The everyday app's chat (R-016): a thread of messages in memory, an update field that files a note and a question field that
// asks CaCi. Pure logic over the notes client; the page only draws what this says.
//
// - **Home** (no `circle` given): **Send** records the note against the person's own brain (R-016 D16, no question), **Ask** is
//   `POST /api/status` reading every brain the person can read, with where each point came from.
// - **A circle's screen** (`circle` given: its id, name and whether the person may add to it): **Send** records the note against
//   that circle's brain (a read-only circle refuses it, the service decides in the end) and **Pulse** asks for a status of that
//   circle only, with the predefined text the service holds (D18 to D21). There is no question field there.
// - A note is proposed AND approved in one go (no preview, no Undo, D5; but see the exceptions below) and the thread says which brain it was recorded against,
//   the facts recorded and any fact replaced (D6). Any problem, refusal or failure records nothing, says why in the service's
//   words, and rejects the proposal so no place is held.
// - **A circle whose members see only their own entries** (R-030 D13) is the exception: there Send makes a preview that says who will see
//   each fact, held here as `pending`, and nothing is recorded until `approvePending`; `discardPending` drops it. **So is a circle that
//   repeats** (R-029 D5, D7): its preview says which time each fact is about, and an edition the note would start is started only then.
//   **So is any note, on Home too, that would drop a detail** (R-015, T-453): a time, a price or a phone number in a fact it replaces.
// - One request at a time. The thread is in memory only: `reset()` (sign-out, leaving) clears it and drops late answers.
// - **Quick commands** (R-031 D18): `/tasks`, `/questions`, `/payments` and `/events` list facts of one type, on a circle's screen that circle's and
//   on Home everything the person can read; `/help` says what can be typed. No model is asked, so they work before the model is known.
// - **Verbs** (R-025): text beginning with `/` is a command and is never filed or asked (D17): `/paid 2` applies the verb `paid` to the
//   fact behind point 2 of the last answer, `/paid` alone to a one-point answer, `/paid 2.1` to the first of several facts a point cites.
//   The page keeps the answer's fact references in memory only (they go with the answer) and the server never parses a number.
// - Nothing is written to the browser; nothing the person or CaCi wrote is treated as anything but text.

import { closedWords, countedTypes, typeOfValue, typeSaid, typeWords } from './type-view.js';
import { HELP, helpLines, listHeadline, listLines, LISTS } from './fact-lists.js';
import { closedText, maySettleLines } from './closing-view.js';
import { dropsSomething, formatTime, withWait } from './capture-view.js';
import { CHECK_LABELS } from './notes-client.js';
import { pointText, sharedSource, STATUS_NOTHING } from './status-view.js';
import { browserTimeZone } from './status-session.js';

const BUSY = Object.freeze({ ok: false, kind: 'busy', message: 'Please wait: the last request is still being sent.' });
const DROPPED = Object.freeze({ ok: false, kind: 'dropped', message: '' });
const NOT_READY = Object.freeze({ ok: false, kind: 'mode-unknown', message: 'Wait until CaCi has said which model it uses.' });
const READ_ONLY = Object.freeze({ ok: false, kind: 'read-only', message: 'You can read this circle but not add to it.' });
const PERSONAL = Object.freeze({ kind: 'personal' });

export const RECORDED_PERSONAL = 'Recorded against your brain';
export const recordedCircle = (name) => `Recorded against the circle "${typeof name === 'string' && name !== '' ? name : 'this circle'}"`;

export const PULSE_LABEL = 'Pulse';

/** The thread's words for where a fact came from (R-017): who, when, the exact words, and whether it was replaced later. */
export function sourceLines(source) {
  const who = source.enteredBy === undefined ? 'someone who has since left' : source.enteredBy.displayName === '' ? source.enteredBy.username : source.enteredBy.displayName;
  const when = source.at === undefined ? '' : formatTime(source.at);
  const lines = [];
  if (source.words !== undefined) lines.push(`Entered by ${who}${when === '' ? '' : ` on ${when}`}: "${source.words}"`);
  else if (source.at !== undefined || source.enteredBy !== undefined) lines.push(`Entered by ${who}${when === '' ? '' : ` on ${when}`}.`);
  if (source.words === undefined && source.note !== undefined) lines.push(source.note);
  else if (source.words === undefined && source.at === undefined && source.enteredBy === undefined) lines.push(SOURCE_NOT_KEPT);
  if (source.replacedLater) lines.push('This fact was replaced later.');
  return lines;
}
export const SOURCE_NOT_KEPT = 'The words behind this fact are not kept: it was entered before they were recorded, or the change log no longer holds them.';

/** The slash that starts a command, written as an escape so it is not mistaken for a request path by the guard that lists them. */
const SLASH = '\u002f';
const LIST_COMMAND = /^\/([a-z]{1,20})(?:\s+(all|more))?$/;
const COMMAND = /^\/([a-z0-9-]{1,20})(?:\s+(\d{1,3})(?:\.(\d{1,2}))?)?$/;
export const NO_VERBS = 'Verbs are not available here.';
export const NOT_A_COMMAND = 'That is not a command I know. Use a verb and the number of a point in the last answer, for example /paid 2, or type /help.';
export const NO_ANSWER = 'There is no answer to apply that to. Ask or press a check first.';

const sameFact = (a, b) => a.id === b.id && a.scope.kind === b.scope.kind && a.scope.circleId === b.scope.circleId;

export function createChatSession({ notes, ledger, facts, onSignedOut, timeZone = browserTimeZone, circle }) {
  for (const m of ['mode', 'propose', 'approve', 'reject', 'status', ...(circle === undefined ? [] : ['pulse'])]) if (!notes || typeof notes[m] !== 'function') throw new TypeError(`createChatSession needs a notes client with ${m}()`);
  let epoch = 0;
  let busy = false;
  let counter = 0;
  let mode = { status: 'unknown', value: null, error: null };
  let messages = [];
  let verbs = { status: 'unknown', items: Object.freeze([]) };
  /** Facts already dealt with, as `messageId:lineIndex:factIndex` -> 'hidden' or 'deleted', what the service did: in memory with the answer, gone with it. */
  const resolved = new Map();
  /** How many times a fact's type or state was changed here, so the page draws the thread again. */
  let retyped = 0;
  /** A delete that waits for a second press (R-025 A8): which fact, by which verb, and whether it was typed. Anything else done here drops it. */
  let asking = null;
  /** The note waiting for its person: to say who will see each fact (R-030 D13), or to see what it would drop (T-453). The service's proposal, or nothing. */
  let pending = null;
  /** The last list shown, so that `more` goes on from it: which command, whether all, where it stopped and how many were shown. */
  let listed = null;
  const place = circle === undefined ? undefined : Object.freeze({ circleId: circle.circleId, circleName: circle.circleName, canCapture: circle.canCapture === true, individual: circle.individual === true });
  const listeners = new Set();

  const snapshot = () =>
    Object.freeze({
      mode: Object.freeze({ ...mode }),
      messages: Object.freeze([...messages]),
      verbs: Object.freeze({ status: verbs.status, items: verbs.items }),
      resolved: Object.freeze([...resolved.keys()]),
      retyped,
      asking,
      busy,
      circle: place,
      pending,
      canSend: mode.status === 'known' && !busy && pending === null && (place === undefined || place.canCapture),
      canAsk: mode.status === 'known' && !busy,
    });
  function notify() {
    const view = snapshot();
    for (const l of [...listeners]) {
      try {
        l(view);
      } catch {
        // a broken listener must not stop the others
      }
    }
  }
  function say(from, kind, text, extra = {}) {
    messages.push(Object.freeze({ id: ++counter, from, kind, text, origin: extra.origin ?? '', openLines: Object.freeze(extra.openLines ?? []), lines: Object.freeze(extra.lines ?? []), lineFacts: Object.freeze((extra.lineFacts ?? []).map((f) => Object.freeze([...f]))) }));
  }
  function signedOut(error) {
    if (error.kind !== 'signed-out' || typeof onSignedOut !== 'function') return;
    try {
      onSignedOut();
    } catch {
      // ignored
    }
  }
  const words = (error) => withWait(error.message, error.retryAfterSeconds);

  /** Runs one request: `body()` returns a promise; anything late after a reset is dropped. */
  async function exclusive(body) {
    busy = true;
    asking = null;
    const mine = epoch;
    notify();
    try {
      const r = await body(mine);
      return mine === epoch ? r : DROPPED;
    } catch {
      if (mine !== epoch) return DROPPED;
      say('cacci', 'error', 'Something went wrong on the service. Try again in a moment.');
      return Object.freeze({ ok: false, kind: 'server', message: 'Something went wrong on the service. Try again in a moment.' });
    } finally {
      if (mine === epoch) busy = false;
      notify();
    }
  }

  /** The note is checked by the notes client's own rules (1 to 8,000 characters after trimming). */
  const noteProblem = (text) => {
    const t = typeof text === 'string' ? text.trim() : '';
    if (t === '') return 'Type an update first.';
    if ([...t].length > 8000) return 'An update is at most 8,000 characters.';
    return undefined;
  };

  async function file(text, scope, mine, label, preview = false) {
    // R-028 D5: the browser's zone goes with the note, so the model knows the note's own date
    const made = await notes.propose(text, scope.kind === 'personal' ? undefined : { kind: 'circle', circleId: scope.circleId }, timeZone());
    if (mine !== epoch) return DROPPED;
    if (!made.ok) {
      signedOut(made.error);
      say('cacci', 'error', `Not recorded: ${words(made.error)}`);
      return Object.freeze({ ok: false, kind: made.error.kind, message: made.error.message });
    }
    const proposal = made.value;
    if (proposal.summary.problems.length > 0) {
      await notes.reject(proposal.id);
      if (mine !== epoch) return DROPPED;
      say('cacci', 'error', 'Not recorded: the filing did not fit what is already there. Try again.');
      return Object.freeze({ ok: false, kind: 'refused', message: 'Not recorded' });
    }
    if (preview || Array.isArray(proposal.editions) || dropsSomething(proposal.summary) || (proposal.closes ?? []).length > 0) {
      pending = proposal;
      return Object.freeze({ ok: true, preview: true });
    }
    const done = await notes.approve(proposal.id);
    if (mine !== epoch) return DROPPED;
    if (!done.ok) {
      // a refused write keeps the proposal pending in the service; it is discarded so it holds no place
      if (done.error.kind !== 'not-found' && done.error.kind !== 'expired') await notes.reject(proposal.id);
      if (mine !== epoch) return DROPPED;
      signedOut(done.error);
      say('cacci', 'error', `Not recorded: ${words(done.error)}`);
      return Object.freeze({ ok: false, kind: done.error.kind, message: done.error.message });
    }
    recorded(proposal, label);
    return Object.freeze({ ok: true });
  }

  /** Says in the thread what a written proposal recorded, replaced and kept. */
  function recorded(proposal, label) {
    // R-028 D12: a dated fact says the date the model read, after a middle dot
    const facts = proposal.summary.facts.map((f) => `${f.summary === '' ? f.title : f.title === '' ? f.summary : `${f.title}: ${f.summary}`}${typeof f.date === 'string' && f.date !== '' ? ` · ${f.date}` : ''}${typeWords(f) === '' ? '' : ` · ${typeWords(f)}`}`);
    const replaced = proposal.summary.removed.map((r) => `Replaced: ${r.summary === '' ? r.title : r.title === '' ? r.summary : `${r.title}: ${r.summary}`}`);
    // R-027 D15: the chat has no preview, so a conflict keeps the brain's value; the thread says so and how to use the note's
    const said = (f) => (f.summary !== '' ? f.summary : f.title).replace(/[.]+$/u, '');
    const kept = (Array.isArray(proposal.conflicts) ? proposal.conflicts : []).flatMap((c) => [
      `Kept: ${said(c.current)}${c.kind === 'confirmed' ? ' (confirmed)' : ''}`,
      `Not used: ${said(c.proposed)}${c.kind === 'restates' ? ' (an earlier value)' : ''}. To use it, send the update again starting with !`,
    ]);
    // R-031 D14, D15: what it closed, whose buttons here follow; or, for someone who may not close it, who can
    const closed = proposal.closed ?? [];
    const at = place === undefined ? { kind: 'personal' } : { kind: 'circle', circleId: place.circleId };
    for (const c of closed) changeFact({ scope: at, id: c.id }, { closed: true, open: undefined });
    // R-031 D16: what kinds of thing were filed, so a wrong one is seen at once
    const counted = countedTypes(proposal.summary.facts);
    say('cacci', 'recorded', counted === '' ? label : `${label}: ${counted}`, { lines: [...facts, ...replaced, ...closed.map(closedText), ...kept, ...maySettleLines(proposal)] });
  }

  /** Puts a status answer (or its failure) in the thread. */
  function present(r, mine, focused = false) {
    if (mine !== epoch) return DROPPED;
    if (!r.ok) {
      signedOut(r.error);
      say('cacci', 'error', words(r.error));
      return Object.freeze({ ok: false, kind: r.error.kind, message: r.error.message });
    }
    const a = r.value;
    const empty = a.nothing || a.points.length === 0;
    // a focused check that finds nothing is silent: its headline is the whole answer (R-018 D1)
    // where it came from is said once under the answer when every point shares it, else on each point (R-025 A4)
    const origin = empty ? '' : sharedSource(a.points);
    const lines = empty ? (focused ? [] : [STATUS_NOTHING]) : a.points.map((p) => (origin === '' ? pointText(p) : p.text));
    const lineFacts = empty ? (focused ? [] : [[]]) : a.points.map((p) => (Array.isArray(p.facts) ? p.facts : []));
    say('cacci', 'answer', a.headline, { lines, lineFacts, origin });
    return Object.freeze({ ok: true });
  }

  const isCommand = (text) => typeof text === 'string' && text.trimStart().startsWith(SLASH);
  const invalid = (message) => Object.freeze({ ok: false, kind: 'invalid', message });
  const unknownVerb = (name) => `There is no verb "${name}". The verbs are: ${verbs.items.map((v) => `${SLASH}${v.name}`).join(', ')}. Type /help for the lists too.`;

  async function ensureVerbs() {
    if (verbs.status === 'known') return true;
    if (facts === undefined || typeof facts.verbs !== 'function') return false;
    const r = await facts.verbs();
    if (!r.ok) return false; // the vocabulary is only for the buttons: a failure here ends nothing, the next real request finds a sign-out
    verbs = { status: 'known', items: Object.freeze(r.value.items.map((v) => Object.freeze({ ...v }))) };
    return true;
  }

  /** What was done with one fact of one line: closed for everyone, which the fact itself says, else what this person did here. */
  function outcome(messageId, lineIndex, factIndex) {
    const done = resolved.get(`${messageId}:${lineIndex}:${factIndex}`);
    return done !== 'deleted' && messages.find((m) => m.id === messageId)?.lineFacts[lineIndex]?.[factIndex]?.closed === true ? 'closed' : done;
  }
  /** Changes a fact wherever it is in this thread, as the same fact may be behind several lines and answers, and has the page draw it again. */
  function changeFact(fact, change) {
    const now = (f) => (sameFact(f, fact) ? Object.freeze(Object.fromEntries(Object.entries({ ...f, ...change }).filter(([, v]) => v !== undefined))) : f);
    messages = messages.map((m) => Object.freeze({ ...m, lineFacts: Object.freeze(m.lineFacts.map((line) => Object.freeze(line.map(now)))) }));
    retyped += 1;
  }

  /** Applies one verb to one fact of one line of an answer in the thread, and says what was done. One that deletes only asks, until `sure`. */
  async function apply(verb, messageId, lineIndex, factIndex, { typed = false, sure = false } = {}) {
    const message = messages.find((m) => m.id === messageId);
    const fact = message?.lineFacts[lineIndex]?.[factIndex];
    if (fact === undefined) return invalid('There is nothing for that verb to apply to.');
    const label = message.lineFacts[lineIndex].length > 1 ? `${lineIndex + 1}.${factIndex + 1}` : String(lineIndex + 1);
    if (!sure && (verb.effect === 'remove' || (verb.effect === 'clear' && fact.scope.kind === 'personal'))) {
      asking = Object.freeze({ verb: verb.name, messageId, lineIndex, factIndex, typed });
      if (!busy) notify(); // a typed command is drawn once, when it ends
      return Object.freeze({ ok: true, asking: true });
    }
    return exclusive(async (mine) => {
      const r = await facts.resolve(fact, verb.name);
      if (mine !== epoch) return DROPPED;
      if (!r.ok) {
        signedOut(r.error);
        say('cacci', 'error', words(r.error));
        return Object.freeze({ ok: false, kind: r.error.kind, message: r.error.message });
      }
      if (r.value.result === 'closed') {
        changeFact(fact, { closed: true, open: undefined });
        const mine = fact.scope.kind === 'personal';
        say('cacci', 'resolved', `Point ${label} ${r.value.changed === false ? 'was already' : 'is'} ${closedWords(fact).toLowerCase()}. ${mine ? 'It is kept, and is out of your checks.' : 'It is out of everyone\'s checks.'}`);
        return Object.freeze({ ok: true, result: 'closed' });
      }
      resolved.set(`${messageId}:${lineIndex}:${factIndex}`, r.value.result);
      const done = r.value.result === 'deleted' ? 'the fact was removed' : 'it will stay out of your checks';
      say('cacci', 'resolved', `${verb.help.replace(/\.$/, '')}: done for point ${label}; ${done}.`);
      return Object.freeze({ ok: true, result: r.value.result });
    });
  }

  /** What can be typed. It is no answer, so a number still means a point of the last one. */
  async function help() {
    await ensureVerbs(); // without them the lists are still told
    say('cacci', 'help', 'What you can type', { lines: helpLines(verbs.items) });
    return Object.freeze({ ok: true });
  }

  /** One page of a list, put in the thread as an answer with one fact behind each line. */
  async function showList(name, how) {
    const refuse = (m) => {
      say('cacci', 'error', m);
      return invalid(m);
    };
    if (facts === undefined || typeof facts.ofType !== 'function') return refuse('Lists are not available here.');
    if (how === 'more' && (listed?.name !== name || listed.cursor === null)) return refuse(listed?.name === name ? 'That is all of them.' : `Type /${name} first.`);
    const mine = epoch;
    const all = how === 'more' ? listed.all : how === 'all';
    const from = how === 'more' ? listed.shown : 0;
    const r = await facts.ofType(LISTS[name], { all, timeZone: timeZone(), ...(place === undefined ? {} : { scope: { kind: 'circle', circleId: place.circleId } }), ...(how === 'more' ? { cursor: listed.cursor } : {}) });
    if (mine !== epoch) return DROPPED;
    if (!r.ok) {
      signedOut(r.error);
      say('cacci', 'error', words(r.error));
      return Object.freeze({ ok: false, kind: r.error.kind, message: r.error.message });
    }
    const { items, total, nextCursor, cut } = r.value;
    listed = { name, all, cursor: nextCursor, shown: from + items.length };
    const { origin, lines } = listLines(items, all);
    const more = nextCursor === null ? '' : `Type /${name} more for the next ones.`;
    const hidden = items.flatMap((f, i) => (f.hidden === true ? [i] : []));
    say('cacci', 'answer', [listHeadline(name, { all, total, count: items.length, from }), ...(cut ? ['There are too many to read at once, so some are missing.'] : [])].join(' '), { lines, lineFacts: items.map((f) => [f]), origin: [origin, more].filter((x) => x !== '').join('. '), openLines: hidden });
    // what the person hid says so, with Undo, as it does when it is hidden here (D19)
    for (const i of hidden) resolved.set(`${counter}:${i}:0`, 'hidden');
    return Object.freeze({ ok: true });
  }

  /** A line of text starting with `/`: never filed, never asked. Says in the thread what it did, or why it did nothing. */
  async function command(text) {
    const typed = text.trim();
    say('me', 'text', typed);
    const list = LIST_COMMAND.exec(typed);
    if (list !== null && list[1] === HELP && list[2] === undefined) return help();
    if (list !== null && Object.hasOwn(LISTS, list[1])) return showList(list[1], list[2]);
    const parsed = COMMAND.exec(typed);
    if (parsed !== null && (Object.hasOwn(LISTS, parsed[1]) || parsed[1] === HELP)) {
      const m = parsed[1] === HELP ? 'Type /help on its own.' : `Type /${parsed[1]}, /${parsed[1]} all or /${parsed[1]} more.`;
      say('cacci', 'error', m);
      return invalid(m);
    }
    if (parsed === null) {
      say('cacci', 'error', NOT_A_COMMAND);
      return invalid(NOT_A_COMMAND);
    }
    if (!(await ensureVerbs())) {
      say('cacci', 'error', NO_VERBS);
      return invalid(NO_VERBS);
    }
    const verb = verbs.items.find((v) => v.name === parsed[1]);
    if (verb === undefined) {
      const m = unknownVerb(parsed[1]);
      say('cacci', 'error', m);
      return invalid(m);
    }
    const answer = [...messages].reverse().find((m) => m.kind === 'answer');
    if (answer === undefined) {
      say('cacci', 'error', NO_ANSWER);
      return invalid(NO_ANSWER);
    }
    const withFacts = answer.lineFacts.map((f, i) => (f.length > 0 ? i : -1)).filter((i) => i >= 0);
    let line;
    if (parsed[2] === undefined) {
      if (withFacts.length !== 1) {
        const m = withFacts.length === 0 ? 'Nothing in the last answer has a fact behind it.' : `The last answer has ${withFacts.length} points: say which, for example /${verb.name} ${withFacts[0] + 1}.`;
        say('cacci', 'error', m);
        return invalid(m);
      }
      line = withFacts[0];
    } else {
      line = Number(parsed[2]) - 1;
      if (line < 0 || line >= answer.lineFacts.length) {
        const m = `There is no point ${parsed[2]} in the last answer.`;
        say('cacci', 'error', m);
        return invalid(m);
      }
      if (answer.lineFacts[line].length === 0) {
        const m = `Point ${parsed[2]} has no fact behind it.`;
        say('cacci', 'error', m);
        return invalid(m);
      }
    }
    const behind = answer.lineFacts[line];
    let factIndex;
    if (parsed[3] === undefined) {
      if (behind.length > 1) {
        const m = `Point ${line + 1} cites ${behind.length} facts: say which, from /${verb.name} ${line + 1}.1 to /${verb.name} ${line + 1}.${behind.length}.`;
        say('cacci', 'error', m);
        return invalid(m);
      }
      factIndex = 0;
    } else {
      factIndex = Number(parsed[3]) - 1;
      if (factIndex < 0 || factIndex >= behind.length) {
        const m = `Point ${line + 1} does not cite a fact numbered ${parsed[3]}.`;
        say('cacci', 'error', m);
        return invalid(m);
      }
    }
    return apply(verb, answer.id, line, factIndex, { typed: true });
  }

  return Object.freeze({
    getState: snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Forget the thread, the model and anything half done (sign-out, or leaving). An answer still on its way is dropped. */
    reset() {
      epoch += 1;
      busy = false;
      messages = [];
      pending = null;
      asking = null;
      listed = null;
      resolved.clear();
      verbs = { status: 'unknown', items: Object.freeze([]) };
      mode = { status: 'unknown', value: null, error: null };
      notify();
    },
    /** Ask which model files notes and answers. Calling it again is the way to try after a failure. */
    async loadMode() {
      if (busy) return BUSY;
      mode = { status: 'loading', value: null, error: null };
      return exclusive(async (mine) => {
        const r = await notes.mode();
        if (mine !== epoch) return DROPPED;
        if (!r.ok) {
          mode = { status: 'error', value: null, error: r.error.message };
          signedOut(r.error);
          return Object.freeze({ ok: false, kind: r.error.kind, message: r.error.message });
        }
        mode = { status: 'known', value: r.value.mode, error: null };
        return Object.freeze({ ok: true });
      });
    },
    /** An update from the person: recorded against their own brain on Home, or against this circle's brain on a circle's screen. */
    async send(text) {
      if (busy) return BUSY;
      if (isCommand(text)) return exclusive(() => command(text));
      if (mode.status !== 'known') return NOT_READY;
      if (place !== undefined && !place.canCapture) return READ_ONLY;
      if (pending !== null) return Object.freeze({ ok: false, kind: 'invalid', message: 'Approve or discard the last update first.' });
      const problem = noteProblem(text);
      if (problem !== undefined) return Object.freeze({ ok: false, kind: 'invalid', message: problem });
      const note = text.trim();
      say('me', 'text', note);
      return exclusive((mine) => (place === undefined ? file(note, PERSONAL, mine, RECORDED_PERSONAL) : file(note, { kind: 'circle', circleId: place.circleId }, mine, recordedCircle(place.circleName), place.individual)));
    },
    /**
     * Records the note that is waiting, with who is to see each fact where that was changed (R-030 D13), and what kind of thing it is (R-031 D16). When that changes what the note
     * does, nothing is recorded, the preview here is the new one, and the answer's kind is `changed`. Any other failure keeps it waiting,
     * unless the service no longer has it.
     */
    async approvePending(audiences, editions, newEditions, types, leaveOpen) {
      if (busy) return BUSY;
      if (pending === null) return Object.freeze({ ok: false, kind: 'invalid', message: 'There is nothing to approve.' });
      const held = pending;
      return exclusive(async (mine) => {
        // R-031 D14: `leaveOpen`, even empty, tells the service that what the note closes was shown here
        let done = (held.closes ?? []).length === 0 ? await notes.approve(held.id, [], audiences, editions, newEditions, types) : await notes.approve(held.id, [], audiences, editions, newEditions, types, leaveOpen ?? []);
        if (mine !== epoch) return DROPPED;
        if (done.ok) {
          pending = null;
          recorded({ ...held, summary: done.value.summary, closed: done.value.closed ?? [] }, place === undefined ? RECORDED_PERSONAL : recordedCircle(place.circleName));
          return Object.freeze({ ok: true });
        }
        if (done.error.kind === 'changed') {
          const again = await notes.getProposal(held.id);
          if (mine !== epoch) return DROPPED;
          if (again.ok) {
            pending = again.value;
            return Object.freeze({ ok: false, kind: 'changed', message: done.error.message });
          }
          done = again;
        }
        signedOut(done.error);
        if (done.error.kind === 'not-found' || done.error.kind === 'expired' || done.error.kind === 'signed-out') {
          pending = null;
          say('cacci', 'error', `Not recorded: ${words(done.error)}`);
        }
        return Object.freeze({ ok: false, kind: done.error.kind, message: words(done.error) });
      });
    },
    /** Drops the note that is waiting. Nothing is recorded. */
    async discardPending() {
      if (busy) return BUSY;
      if (pending === null) return Object.freeze({ ok: true });
      const held = pending;
      return exclusive(async (mine) => {
        await notes.reject(held.id); // if that fails the service forgets it by itself in a few minutes
        if (mine !== epoch) return DROPPED;
        pending = null;
        say('cacci', 'error', 'Discarded: nothing was recorded.');
        return Object.freeze({ ok: true });
      });
    },
    /** A question from the person (Home only: a circle's screen has the Pulse instead). */
    async ask(text) {
      if (busy) return BUSY;
      if (isCommand(text)) return exclusive(() => command(text));
      if (place !== undefined) return Object.freeze({ ok: false, kind: 'invalid', message: 'Use the Pulse button here.' });
      if (mode.status !== 'known') return NOT_READY;
      const t = typeof text === 'string' ? text.trim() : '';
      if (t === '') return Object.freeze({ ok: false, kind: 'invalid', message: 'Type a question first.' });
      if ([...t].length > 500) return Object.freeze({ ok: false, kind: 'invalid', message: 'A question is at most 500 characters.' });
      say('me', 'text', t);
      return exclusive(async (mine) => present(await notes.status(t, timeZone()), mine));
    },
    /** Asks the service for the vocabulary of verbs (once; a second call is free). The buttons are drawn from it. */
    async loadVerbs() {
      if (busy) return BUSY;
      return exclusive(async (mine) => {
        const ok = await ensureVerbs();
        return mine !== epoch ? DROPPED : ok ? Object.freeze({ ok: true }) : invalid(NO_VERBS);
      });
    },
    /** Applies a verb (by name) to one fact of one line of an answer: what a button does. The same path as `/verb N`. */
    async applyVerb(verbName, messageId, lineIndex, factIndex = 0) {
      if (busy) return BUSY;
      const verb = verbs.items.find((v) => v.name === verbName);
      if (verb === undefined || facts === undefined) return invalid(NO_VERBS);
      return apply(verb, messageId, lineIndex, factIndex);
    },
    /**
     * Corrects what kind of thing one fact of one line is, for everyone (R-031 D16): `value` is a choice as `type-view.js` offers them.
     * The same fact in any other answer here is that kind too, so its buttons follow.
     */
    async setType(messageId, lineIndex, factIndex, value) {
      if (busy) return BUSY;
      const fact = messages.find((m) => m.id === messageId)?.lineFacts[lineIndex]?.[factIndex];
      if (fact === undefined || facts === undefined || typeof facts.setType !== 'function') return invalid('There is nothing to change.');
      return exclusive(async (mine) => {
        const r = await facts.setType(fact, typeOfValue(value));
        if (mine !== epoch) return DROPPED;
        if (!r.ok) {
          signedOut(r.error);
          say('cacci', 'error', words(r.error));
          return Object.freeze({ ok: false, kind: r.error.kind, message: r.error.message });
        }
        changeFact(fact, { type: r.value.type, open: r.value.open });
        say('cacci', 'typed', `"${fact.summary || fact.title || 'That fact'}" is now ${typeSaid(r.value)}${fact.scope.kind === 'personal' ? '' : ', for everyone who can see it'}.`);
        return Object.freeze({ ok: true });
      });
    },
    /** The second press: does the delete that was asked about. */
    async confirmDelete() {
      if (busy) return BUSY;
      const verb = verbs.items.find((v) => v.name === asking?.verb);
      if (verb === undefined) return invalid('There is nothing to confirm.');
      return apply(verb, asking.messageId, asking.lineIndex, asking.factIndex, { sure: true });
    },
    /** Takes back a fact this person hid, here (R-025 A9), or opens again one closed for everyone (R-031 D25). A deleted fact cannot come back. */
    async undo(messageId, lineIndex, factIndex = 0) {
      if (busy) return BUSY;
      const fact = messages.find((m) => m.id === messageId)?.lineFacts[lineIndex]?.[factIndex];
      const was = outcome(messageId, lineIndex, factIndex);
      if (fact === undefined || facts === undefined || (was !== 'hidden' && was !== 'closed')) return invalid('There is nothing to undo.');
      return exclusive(async (mine) => {
        const r = await (was === 'closed' ? facts.reopen(fact) : facts.unresolve(fact));
        if (mine !== epoch) return DROPPED;
        if (!r.ok) {
          signedOut(r.error);
          say('cacci', 'error', `Not undone: ${words(r.error)}`);
          return Object.freeze({ ok: false, kind: r.error.kind, message: r.error.message });
        }
        if (was === 'closed') {
          changeFact(fact, { closed: undefined, open: true });
          say('cacci', 'resolved', `Undone: it is open again${fact.scope.kind === 'personal' ? '' : ', for everyone'}.`);
          return Object.freeze({ ok: true });
        }
        // the same fact may be hidden in another point or an earlier answer: it is back there too
        const same = (key) => {
          const [m, line, index] = key.split(':').map(Number);
          const other = messages.find((x) => x.id === m)?.lineFacts[line]?.[index];
          return other !== undefined && sameFact(other, fact);
        };
        for (const key of [...resolved.keys()]) if (same(key)) resolved.delete(key);
        say('cacci', 'resolved', 'Undone: it will be in your checks again.');
        return Object.freeze({ ok: true });
      });
    },
    /** Drops the delete that was asked about. Nothing is sent. */
    cancelDelete() {
      asking = null;
      notify();
    },
    /** Whether the fact behind one line of an answer has been dealt with in this thread. */
    isResolved(messageId, lineIndex, factIndex = 0) {
      return outcome(messageId, lineIndex, factIndex) !== undefined;
    },
    /** What was done with it: 'hidden', 'deleted', 'closed', or undefined when nothing was. */
    outcomeOf(messageId, lineIndex, factIndex = 0) {
      return outcome(messageId, lineIndex, factIndex);
    },
    /** Whether a line of an answer has facts behind it that can be traced. */
    canShowSource(messageId, lineIndex) {
      if (ledger === undefined || typeof ledger.source !== 'function') return false;
      const m = messages.find((x) => x.id === messageId);
      return m !== undefined && m.kind === 'answer' && Number.isInteger(lineIndex) && (m.lineFacts[lineIndex]?.length ?? 0) > 0;
    },
    /** Adds to the thread who entered the facts behind one line of an answer (or only the one numbered `factIndex`), when, and their words (R-017). */
    async showSource(messageId, lineIndex, factIndex) {
      if (busy) return BUSY;
      if (!this.canShowSource(messageId, lineIndex)) return Object.freeze({ ok: false, kind: 'invalid', message: 'There is nothing to trace for that line.' });
      const behind = messages.find((x) => x.id === messageId).lineFacts[lineIndex];
      const facts = factIndex === undefined ? behind : behind.slice(factIndex, factIndex + 1);
      if (facts.length === 0) return Object.freeze({ ok: false, kind: 'invalid', message: 'There is nothing to trace for that line.' });
      return exclusive(async (mine) => {
        const blocks = [];
        for (const f of facts) {
          const r = await ledger.source(f.scope, f.id);
          if (mine !== epoch) return DROPPED;
          if (!r.ok) {
            signedOut(r.error);
            say('cacci', 'error', words(r.error));
            return Object.freeze({ ok: false, kind: r.error.kind, message: r.error.message });
          }
          const fact = r.value.fact;
          const title = [fact.title, fact.summary].filter((x) => typeof x === 'string' && x !== '').join(': ');
          blocks.push(...(blocks.length > 0 || facts.length > 1 ? [title === '' ? 'A fact' : title] : []), ...sourceLines(r.value));
        }
        say('cacci', 'source', 'The source of this fact', { lines: blocks });
        return Object.freeze({ ok: true });
      });
    },
    /**
     * One of the three checks (R-018): `pulse`, `coming-up` or `long-range`. On a circle's screen it looks at that circle, on Home at
     * every brain the person can read. The service holds the words and works out the window; a silent answer is one line.
     */
    async check(name) {
      if (busy) return BUSY;
      if (typeof name !== 'string' || !Object.hasOwn(CHECK_LABELS, name) || typeof notes.check !== 'function') return Object.freeze({ ok: false, kind: 'invalid', message: 'Choose Pulse, Coming up or Long range.' });
      if (mode.status !== 'known') return NOT_READY;
      say('me', 'text', CHECK_LABELS[name]);
      return exclusive(async (mine) => present(await notes.check(name, place === undefined ? undefined : { kind: 'circle', circleId: place.circleId }, timeZone()), mine, true));
    },
    /** The Pulse (a circle's screen only): a status of this circle alone, with the predefined text the service holds. */
    async pulse() {
      if (busy) return BUSY;
      if (place === undefined) return Object.freeze({ ok: false, kind: 'invalid', message: 'The Pulse is on a circle\'s screen.' });
      if (mode.status !== 'known') return NOT_READY;
      say('me', 'text', PULSE_LABEL);
      return exclusive(async (mine) => present(await notes.pulse({ kind: 'circle', circleId: place.circleId }, timeZone()), mine, true));
    },
  });
}
