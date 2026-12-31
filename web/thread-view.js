// Draws a chat thread (R-016) into a list: one row per message cloned from the page's templates, everything set as text. Shared by the
// Home chat and the circle screens so they cannot drift. Returns a function that draws a state and skips a redraw when nothing changed.
//
// An answer reads as plain text (R-025 A4): each point that has facts behind it has one control, **Details**, closed at first. It lists
// the facts in words, each with its number (what `/clear 3.1` means), one main button and, behind **More**, the rest. What is open is
// kept here, so a redraw changes neither that, nor the scrolling, nor where the focus is.

import { messageClass } from './chat-view.js';
import { closedWords, fillTypeSelect, typeValue } from './type-view.js';

/** The button in the person's own brain, where `clear` and `remove` both delete (R-025 A7). */
export const DELETE_LABEL = 'Delete';
/** What a fact's row says once it is dealt with, by what the service did. */
export const DEALT_WITH = Object.freeze({ hidden: 'Hidden for you', deleted: 'Deleted' });
/** The button that closes a question (R-031 D17). */
export const ANSWERED_LABEL = 'Answered';

/** The question before a delete (R-025 A8), and what its button says. In your own brain every verb deletes, for you alone. */
export const askWords = (fact) =>
  fact.scope.kind === 'personal'
    ? { question: `Delete "${factText(fact)}"? This cannot be undone.`, yes: 'Yes, delete' }
    : { question: `Remove "${factText(fact)}" for everyone? This cannot be undone.`, yes: 'Yes, remove for everyone' };

/** A fact in words: its summary, which names its subject, or its title. */
export const factText = (fact) => fact.summary || fact.title || 'A fact with no words';

/** Whether a verb that is `for` one type has its button on this fact: one still open, and not a standing payment, which one press would hide every time (R-031 D17, D32). */
const fits = (verb, fact) => verb.for === fact.type && fact.open === true && fact.standing !== true;
/** The types that are dealt with in their own way, so hiding one is under More (R-031 D17). A fact from before types reads as a note. */
const OWN_WAY = Object.freeze(['task', 'question', 'payment']);

/**
 * The buttons a fact has: `main`, or none, and `more`. Only verbs with a label have one (R-025 A7). Your own brain has the one button,
 * Delete, after Done or Answered on an open task or question. Elsewhere they follow the type (R-031 D17): the verb for its type is the main
 * one while it is open, and the first verb for any fact is the main one on a note and an event, and under More on the rest. An open task is
 * Done and an open question Answered, for everyone; on an open payment that is under More. A verb that deletes or closes is offered only to
 * someone who may.
 */
export function factButtons(fact, items, mayRemove, mayClose = false) {
  const labelled = items.filter((v) => typeof v.label === 'string');
  const hides = labelled.filter((v) => v.effect === 'clear' && v.for === undefined);
  const removes = labelled.filter((v) => v.effect === 'remove');
  const closing = mayClose && fact.open === true && ['task', 'question', 'payment'].includes(fact.type) ? labelled.find((v) => v.effect === 'close') : undefined;
  const closes = closing === undefined ? [] : [fact.type === 'question' ? { ...closing, label: ANSWERED_LABEL } : closing];
  const closeFirst = fact.type !== 'payment';
  if (fact.scope.kind === 'personal') {
    const verb = hides[0] ?? removes[0];
    const deletes = verb === undefined ? [] : [{ ...verb, label: DELETE_LABEL }];
    const [main, ...more] = closeFirst ? [...closes, ...deletes] : [...deletes, ...closes];
    return { main, more };
  }
  const own = labelled.filter((v) => v.effect === 'clear' && v.for !== undefined && fits(v, fact));
  const first = closeFirst ? closes[0] : own[0];
  const [main, ...rest] = OWN_WAY.includes(fact.type) ? [first, ...own.filter((v) => v !== first), ...(closeFirst ? [] : closes), ...hides] : [hides[0], ...hides.slice(1)];
  return { main, more: [...rest, ...(mayRemove ? removes : [])] };
}

export function createThreadDrawer({ thread, msgTemplate, lineTemplate, factTemplate, onShowSource, verbTemplate, onVerb, onConfirm, onCancel, onUndo, optionTemplate, onRetype }) {
  const clone = (template) => template.content.firstElementChild.cloneNode(true);
  const slot = (row, name) => {
    const found = row.querySelector(`[data-slot="${name}"]`);
    if (!found) throw new Error(`a row template has no slot "${name}"`);
    return found;
  };
  let drawn = '';
  let drawnRows = [];
  let lastMessage = 0;
  /** What is open, as `messageId:line` for Details and `messageId:line:fact` for More. */
  const open = new Set();
  /** The fact whose button was pressed, by which verb and after which message: its row takes the focus back once the answer is in, as a redraw loses it. */
  let acted;
  let landing;
  /** The fact being asked about, so that the question takes the focus once. */
  let asked;
  const press = (key, verb) => void (acted = { key, verb, after: lastMessage });

  /** Makes a button show or hide a part of the page in place, without drawing the thread again. */
  function toggles(button, part, key) {
    const show = (yes) => {
      part.hidden = !yes;
      button.setAttribute('aria-expanded', yes ? 'true' : 'false');
    };
    show(open.has(key));
    button.addEventListener('click', () => {
      if (open.has(key)) open.delete(key);
      else open.add(key);
      show(open.has(key));
    });
  }

  function factRow(message, index, fact, factIndex, busy, verbs, last) {
    const row = clone(factTemplate);
    const key = `${message.id}:${index}:${factIndex}`;
    const words = factText(fact);
    slot(row, 'number').textContent = `${index + 1}.${factIndex + 1}`;
    slot(row, 'words').textContent = words;
    const said = [...words].slice(0, 80).join('');
    const main = slot(row, 'main');
    const more = slot(row, 'more');
    const extra = slot(row, 'extra');
    const state = slot(row, 'state');
    const act = (button, verb) => {
      button.textContent = verb.label;
      button.disabled = busy;
      button.setAttribute('aria-label', `${verb.label}: ${said}`);
      button.addEventListener('click', () => {
        press(key, verb.name);
        onVerb(verb.name, message.id, index, factIndex);
      });
    };
    const outcome = verbs?.outcomeOf?.(message.id, index, factIndex);
    const question = verbs?.asking && `${verbs.asking.messageId}:${verbs.asking.lineIndex}:${verbs.asking.factIndex}` === key ? verbs.asking : undefined;
    const offered = outcome === undefined && question === undefined && verbTemplate && typeof onVerb === 'function' ? factButtons(fact, verbs?.items ?? [], verbs?.canRemove?.(fact) === true, verbs?.canRetype?.(fact) === true) : { main: undefined, more: [] };
    main.hidden = offered.main === undefined;
    if (offered.main !== undefined) act(main, offered.main);
    const extras = offered.more.map((verb) => {
      const button = clone(verbTemplate);
      act(button, verb);
      return button;
    });
    const source = slot(row, 'source');
    source.hidden = typeof onShowSource !== 'function' || outcome === 'deleted' || question !== undefined;
    if (!source.hidden) {
      source.disabled = busy;
      source.setAttribute('aria-label', `Show the source: ${said}`);
      source.addEventListener('click', () => onShowSource(message.id, index, factIndex));
    }
    slot(row, 'verbs').replaceChildren(...extras);
    // R-031 D16: an owner or a manager corrects what kind of thing it is; a choice and a button, so moving through the choices changes nothing
    const retype = slot(row, 'retype');
    retype.hidden = outcome !== undefined || question !== undefined || typeof onRetype !== 'function' || verbs?.canRetype?.(fact) !== true;
    if (!retype.hidden) {
      const select = slot(row, 'type');
      fillTypeSelect(select, optionTemplate, typeValue({ type: fact.type ?? 'note', open: fact.open }));
      select.disabled = busy;
      select.setAttribute('aria-label', `What kind of thing: ${said}`);
      const set = slot(row, 'setType');
      set.disabled = busy;
      set.setAttribute('aria-label', `Change the type: ${said}`);
      set.addEventListener('click', () => {
        press(key, undefined);
        onRetype(message.id, index, factIndex, select.value);
      });
    }
    more.hidden = extras.length === 0 && source.hidden && retype.hidden;
    more.setAttribute('aria-label', `More: ${said}`);
    toggles(more, extra, key);
    if (more.hidden) extra.hidden = true;
    // a press that failed says why here too: the thread's own message is at the bottom, which may be out of sight
    const mine = acted?.key === key;
    const failed = mine && !busy && last?.kind === 'error' && last.id > acted.after ? last.text : '';
    state.textContent = outcome === undefined ? failed : `${outcome === 'closed' ? closedWords(fact) : DEALT_WITH[outcome]}${failed === '' ? '' : `. ${failed}`}`;
    state.hidden = state.textContent === '';
    const undo = slot(row, 'undo');
    undo.hidden = !(outcome === 'hidden' || (outcome === 'closed' && verbs?.canRetype?.(fact) === true)) || typeof onUndo !== 'function'; // what is closed for everyone is opened again by who may close it
    if (!undo.hidden) {
      undo.disabled = busy;
      undo.setAttribute('aria-label', `Undo: ${said}`);
      undo.addEventListener('click', () => {
        press(key, undefined);
        onUndo(message.id, index, factIndex);
      });
    }
    const ask = slot(row, 'ask');
    ask.hidden = question === undefined;
    if (question !== undefined) {
      const asks = askWords(fact);
      slot(row, 'question').textContent = asks.question;
      const yes = slot(row, 'yes');
      yes.textContent = asks.yes;
      yes.addEventListener('click', () => {
        press(key, question.verb);
        onConfirm();
      });
      slot(row, 'no').addEventListener('click', () => {
        if (!question.typed) press(key, question.verb); // a typed command goes back to its box, which the page knows
        onCancel(question.typed);
      });
    }
    const pressed = acted?.verb === undefined ? undefined : offered.main?.name === acted.verb ? main : extras[offered.more.findIndex((v) => v.name === acted.verb)];
    if (question !== undefined) landing = ask;
    else if (mine) landing = outcome !== undefined ? state : (pressed ?? (main.hidden ? more : main));
    return row;
  }

  return {
    /**
     * Draws the messages; the same last message, count and busy state draws nothing again. `busy` disables the buttons that ask the service.
     * `verbs` (R-025) is what to offer on a fact: `{ items, canRemove(fact), canRetype(fact), outcomeOf(messageId, line, fact), doneCount, retyped, asking }`, where
     * `retyped` counts the types changed here, `items` are the service's `{ name, effect, help, label?, for? }` and a fact that has been dealt with says so instead of offering buttons. `asking` is the
     * delete that waits for a second press: its Details is opened, and the question is on the fact's own row.
     */
    draw(messages, busy = false, verbs = undefined) {
      const last = messages.at(-1);
      const asking = verbs?.asking ?? undefined;
      const askKey = asking && `${asking.messageId}:${asking.lineIndex}:${asking.factIndex}`;
      const key = `${messages.length}:${last ? last.id : 0}:${busy ? 'b' : ''}:${(verbs?.items ?? []).length}:${verbs?.doneCount ?? 0}:${verbs?.retyped ?? 0}:${askKey ?? ''}`;
      if (key === drawn) return;
      drawn = key;
      landing = undefined;
      if (asking) open.add(`${asking.messageId}:${asking.lineIndex}`);
      // a list opens the lines the person has hidden, so that "Hidden for you" and Undo are seen (R-031 D19)
      for (const message of messages) if (message.id > lastMessage) for (const line of message.openLines ?? []) open.add(`${message.id}:${line}`);
      const rows = messages.map((message) => {
        const row = clone(msgTemplate);
        row.setAttribute('class', messageClass(message));
        if (message.kind === 'source') row.setAttribute('tabindex', '-1');
        slot(row, 'text').textContent = message.text;
        const lines = slot(row, 'lines');
        // an answer's points are numbered when any of them has a fact behind it, so `/paid 2` and the page name the same point
        const numbered = message.kind === 'answer' && (message.lineFacts ?? []).some((facts) => facts.length > 0);
        lines.replaceChildren(
          ...message.lines.map((line, index) => {
            const item = clone(lineTemplate);
            slot(item, 'text').textContent = line;
            const number = item.querySelector('[data-slot="number"]');
            if (number) {
              number.hidden = !numbered;
              number.textContent = numbered ? `${index + 1}.` : '';
            }
            const details = item.querySelector('[data-slot="details"]');
            const facts = message.kind === 'answer' ? (message.lineFacts?.[index] ?? []) : [];
            if (details && factTemplate && facts.length > 0) {
              const list = slot(item, 'facts');
              details.hidden = false;
              details.setAttribute('aria-label', `Details: ${[...line].slice(0, 80).join('')}`);
              list.replaceChildren(...facts.map((fact, factIndex) => factRow(message, index, fact, factIndex, busy, verbs, last)));
              toggles(details, list, `${message.id}:${index}`);
            }
            return item;
          }),
        );
        lines.hidden = message.lines.length === 0;
        const origin = slot(row, 'origin');
        origin.textContent = message.origin ?? '';
        origin.hidden = origin.textContent === '';
        return row;
      });
      drawnRows = rows;
      const was = thread.scrollTop;
      thread.replaceChildren(...rows);
      const grew = (last ? last.id : 0) !== lastMessage;
      lastMessage = last ? last.id : 0;
      thread.scrollTop = grew && acted === undefined ? thread.scrollHeight : was; // something new to read moves the thread; a fact's own button does not
      const newQuestion = askKey !== undefined && askKey !== asked;
      asked = askKey;
      if (newQuestion) {
        acted = undefined;
        landing?.focus(asking.typed ? undefined : { preventScroll: true }); // a typed command's fact may be out of sight: go to it
      } else if (!busy && acted !== undefined) {
        acted = undefined;
        // give the focus back, unless the person has moved on to something else meanwhile
        const page = thread.ownerDocument;
        if (!page || !page.activeElement || page.activeElement === page.body) landing?.focus({ preventScroll: true });
      }
    },
    /** Puts the focus on the newest message that has a source in it (so a person who asked for the source is taken to it). */
    focusLast() {
      const row = drawnRows[drawnRows.length - 1];
      if (row && typeof row.focus === 'function') row.focus();
    },
    /** Forget what was drawn (the thread is being emptied). */
    clear() {
      drawn = '';
      drawnRows = [];
      lastMessage = 0;
      open.clear();
      acted = undefined;
      asked = undefined;
      thread.replaceChildren();
    },
  };
}
