// Puts the chat (R-016) on the Home screen. Like the other pages it only sets text, `hidden`, `disabled`, values, a few ARIA
// attributes and the focus; thread rows come from `<template>` elements; anything the person, the service or the model wrote is text.
// It returns the hooks `user-mount.js` calls: `route(name)` when the screen changes and `reset()` on sign-out.

import { closingRows, leaveOpenOf, setLeftOpen } from './closing-view.js';
import { chatPreviewLines } from './capture-view.js';
import { changedTypes, TYPE_HINT, typeRows } from './type-view.js';
import { createChatSession } from './chat-session.js';
import { chatModeNotice } from './chat-view.js';
import { createThreadDrawer } from './thread-view.js';

/** The roles that may change a fact's type (R-031 D5); the service decides in the end. */
const RUNS = Object.freeze(['owner', 'manager']);

export function mountChatPage(document, notes, onSignedOut, ledger, facts, roleIn = () => undefined) {
  const $ = (id) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`the page has no element "${id}"`);
    return element;
  };
  const chat = createChatSession({ notes, ledger, facts, onSignedOut });
  const notice = $('chat-notice');
  const modeError = $('chat-mode-error');
  const retry = $('chat-retry');
  const thread = $('chat-thread');
  const updateForm = $('update-form');
  const updateText = $('update-text');
  const updateError = $('update-error');
  const updateSend = $('update-send');
  const questionForm = $('question-form');
  const questionText = $('question-text');
  const questionError = $('question-error');
  const questionAsk = $('question-ask');
  // T-453: a note that would drop a detail waits here
  const preview = { section: $('chat-preview'), heading: $('chat-preview-heading'), lines: $('chat-preview-lines'), error: $('chat-preview-error'), approve: $('chat-preview-approve'), discard: $('chat-preview-discard') };
  const previewLineTemplate = $('preview-line-template');
  // R-031 D16: what kind of thing each fact is
  const typesUi = { hint: $('chat-preview-types-hint'), list: $('chat-preview-types'), row: $('type-row-template'), option: $('option-template') };
  let shown = null; // the proposal the choices below are about
  // R-031 D14: what approving closes, ticked; the numbers of those the person unticked
  const closesUi = { list: $('chat-preview-closes'), row: $('closing-row-template') };
  let leftOpen = new Set();
  let types = new Map();
  const checks = { pulse: $('check-pulse'), 'coming-up': $('check-coming-up'), 'long-range': $('check-long-range') };
  const msgTemplate = $('msg-template');
  const lineTemplate = $('msg-line-template');
  const verbTemplate = facts === undefined ? undefined : $('verb-button-template');

  const setError = (target, message) => {
    target.textContent = message;
    target.hidden = message === '';
  };

  const showSource = async (id, index, factIndex) => {
    const result = await chat.showSource(id, index, factIndex);
    if (result.ok) drawer.focusLast();
  };
  const applyVerb = async (name, id, line, factIndex) => {
    await chat.applyVerb(name, id, line, factIndex); // its failures are in the thread
  };
  let typedIn = updateText; // the box a command was typed in, which gets the focus back if its delete is cancelled
  const cancelDelete = (typed) => {
    chat.cancelDelete();
    if (typed) typedIn.focus();
  };
  const drawer = createThreadDrawer({ thread, msgTemplate, lineTemplate, factTemplate: $('fact-template'), onShowSource: ledger === undefined ? undefined : showSource, verbTemplate, onVerb: facts === undefined ? undefined : applyVerb, onConfirm: () => void chat.confirmDelete(), onCancel: cancelDelete, onUndo: (id, line, factIndex) => void chat.undo(id, line, factIndex), optionTemplate: $('option-template'), onRetype: facts === undefined ? undefined : (id, line, factIndex, value) => void chat.setType(id, line, factIndex, value) });
  // what the verb buttons need: the service's vocabulary, who may remove (your own brain, or a circle you own), and what is done
  const verbsFor = (state) => ({ items: state.verbs.items, doneCount: state.resolved.length, retyped: state.retyped, asking: state.asking, canRemove: (fact) => fact.scope.kind === 'personal' || roleIn(fact.scope.circleId) === 'owner', canRetype: (fact) => fact.scope.kind === 'personal' || RUNS.includes(roleIn(fact.scope.circleId)), outcomeOf: (id, line, factIndex) => chat.outcomeOf(id, line, factIndex) });

  function render(state) {
    notice.textContent = chatModeNotice(state.mode);
    setError(modeError, state.mode.status === 'error' && typeof state.mode.error === 'string' ? state.mode.error : '');
    retry.hidden = state.mode.status !== 'error';
    retry.disabled = state.busy;
    drawer.draw(state.messages, state.busy, verbsFor(state));
    preview.section.hidden = state.pending === null;
    if (shown !== state.pending) {
      shown = state.pending;
      types = new Map();
      leftOpen = new Set();
    }
    const closes = shown?.closes ?? [];
    closesUi.list.hidden = closes.length === 0;
    closesUi.list.replaceChildren(...closingRows({ rowTemplate: closesUi.row, closes, leftOpen, busy: state.busy, onChange: (n, close) => setLeftOpen(leftOpen, n, close) }));
    const typed = shown?.types ?? [];
    typesUi.hint.textContent = typed.length === 0 ? '' : TYPE_HINT;
    typesUi.hint.hidden = typed.length === 0;
    typesUi.list.hidden = typed.length === 0;
    typesUi.list.replaceChildren(...typeRows({ rowTemplate: typesUi.row, optionTemplate: typesUi.option, types: typed, chosen: types, busy: state.busy, onChange: (fact, value) => void types.set(fact, value) }));
    preview.lines.replaceChildren(
      ...(state.pending === null ? [] : chatPreviewLines(state.pending)).map((line) => {
        const row = previewLineTemplate.content.firstElementChild.cloneNode(true);
        row.querySelector('[data-slot="text"]').textContent = line;
        return row;
      }),
    );
    if (state.pending === null) setError(preview.error, '');
    preview.approve.disabled = state.busy;
    preview.discard.disabled = state.busy;
    updateText.disabled = state.pending !== null;
    updateSend.disabled = !state.canSend;
    questionAsk.disabled = !state.canAsk;
    for (const button of Object.values(checks)) button.disabled = !state.canAsk;
    updateForm.setAttribute('aria-busy', state.busy ? 'true' : 'false');
    questionForm.setAttribute('aria-busy', state.busy ? 'true' : 'false');
  }

  updateForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setError(updateError, '');
    setError(questionError, '');
    typedIn = updateText;
    const result = await chat.send(updateText.value);
    if (result.ok) {
      updateText.value = '';
      if (result.preview === true) preview.heading.focus();
      else if (result.asking !== true) updateText.focus(); // else the focus is on the question before a delete
      return;
    }
    if (result.kind === 'invalid' || result.kind === 'mode-unknown') {
      setError(updateError, result.message);
      updateText.focus();
    }
  });
  preview.approve.addEventListener('click', async () => {
    setError(preview.error, '');
    const result = await chat.approvePending(undefined, undefined, undefined, changedTypes(shown?.types ?? [], types), leaveOpenOf(leftOpen));
    if (result.ok || chat.getState().pending === null) updateText.focus();
    else if (result.kind !== 'busy' && result.kind !== 'dropped') {
      setError(preview.error, result.message);
      preview.error.focus();
    }
  });
  preview.discard.addEventListener('click', async () => {
    await chat.discardPending();
    updateText.focus();
  });
  questionForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setError(updateError, '');
    setError(questionError, '');
    typedIn = questionText;
    const result = await chat.ask(questionText.value);
    if (result.ok) {
      questionText.value = '';
      if (result.asking !== true) questionText.focus();
      return;
    }
    if (result.kind === 'invalid' || result.kind === 'mode-unknown') {
      setError(questionError, result.message);
      questionText.focus();
    }
  });
  for (const [name, button] of Object.entries(checks)) {
    button.addEventListener('click', async () => {
      setError(updateError, '');
      setError(questionError, '');
      await chat.check(name); // its failures are in the thread; the buttons are disabled until the model is known
    });
  }
  retry.addEventListener('click', () => void chat.loadMode());
  chat.subscribe(render);
  render(chat.getState());

  return Object.freeze({
    chat,
    route(name) {
      if (name !== 'home') return;
      const mode = chat.getState().mode;
      if (mode.status === 'unknown') void chat.loadMode().then(() => (facts === undefined ? undefined : chat.loadVerbs()));
    },
    reset() {
      chat.reset();
      drawer.clear();
      updateText.value = '';
      questionText.value = '';
      setError(updateError, '');
      setError(questionError, '');
    },
  });
}
