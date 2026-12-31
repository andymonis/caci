// The chat on a Circle screen (R-016 D18 to D22): an update field with Send (recorded against this circle's brain) and a Pulse button
// (a status of this circle only, with the predefined text the service holds); no question field. Each circle has its own thread, kept in
// memory while the person is signed in. Like the other pages it only sets text, `hidden`, `disabled`, values, a few ARIA attributes and the
// focus; thread rows come from the same `<template>` elements as Home; anything anyone wrote is text.

import { createChatSession } from './chat-session.js';
import { closingRows, leaveOpenOf, setLeftOpen } from './closing-view.js';
import { AUDIENCE_HINT, audienceRows, changedAudiences, PREVIEW_CHANGED } from './audience-view.js';
import { changedEditions, EDITION_HINT, latestKnown, levelRows, newEditionRows } from './edition-view.js';
import { changedTypes, TYPE_HINT, typeRows } from './type-view.js';
import { chatPreviewLines } from './capture-view.js';
import { chatModeNotice, CIRCLE_ORGANISERS_ADD, CIRCLE_READ_ONLY, CIRCLE_VISIBLE, CIRCLE_VISIBLE_MEMBER, CIRCLE_VISIBLE_ORGANISER } from './chat-view.js';
import { createThreadDrawer } from './thread-view.js';

export function mountCircleChat(document, notes, onSignedOut, ledger, facts, entries, onRecorded) {
  const $ = (id) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`the page has no element "${id}"`);
    return element;
  };
  const modelNotice = $('circle-model-notice');
  const visible = $('circle-visible');
  const readOnly = $('circle-readonly');
  const modeError = $('circle-mode-error');
  const retry = $('circle-retry');
  const form = $('circle-update-form');
  const text = $('circle-update-text');
  const error = $('circle-update-error');
  const send = $('circle-update-send');
  const pulse = $('circle-pulse');
  const comingUp = $('circle-coming-up');
  const longRange = $('circle-long-range');
  // R-030 D13: the note waiting for someone to say who will see each fact
  const preview = { section: $('circle-preview'), heading: $('circle-preview-heading'), hint: $('circle-preview-hint'), facts: $('circle-preview-facts'), lines: $('circle-preview-lines'), error: $('circle-preview-error'), approve: $('circle-preview-approve'), discard: $('circle-preview-discard') };
  const audienceTemplate = $('audience-row-template');
  // R-029: which time each fact is about, and an edition the note would start
  const editionsUi = { hint: $('circle-preview-editions-hint'), list: $('circle-preview-editions'), starts: $('circle-preview-new-editions'), level: $('level-row-template'), start: $('new-edition-template') };
  // R-031 D16: what kind of thing each fact is
  const typesUi = { hint: $('circle-preview-types-hint'), list: $('circle-preview-types'), row: $('type-row-template') };
  // R-031 D14: what approving closes, ticked; the numbers of those the person unticked
  const closesUi = { list: $('circle-preview-closes'), row: $('closing-row-template') };
  let leftOpen = new Set();
  let types = new Map();
  let levels = new Map();
  let declined = new Set();
  let dates = new Map();
  const optionTemplate = $('option-template');
  const previewLineTemplate = $('preview-line-template');
  let shown = null; // the proposal the choices below are about
  let chosen = new Map();
  let people = { circleId: null, items: [] };
  async function loadPeople(circleId) {
    people = { circleId, items: [] };
    const r = await entries?.list(circleId);
    if (r?.ok !== true || people.circleId !== circleId || active === undefined) return;
    people = { circleId, items: r.value.items };
    render(active.getState());
  }
  function renderPreview(state) {
    const p = state.pending;
    preview.section.hidden = p === null;
    if (p === null) {
      shown = null;
      chosen = new Map();
      people = { circleId: null, items: [] };
      preview.facts.replaceChildren();
      preview.lines.replaceChildren();
      editionsUi.list.replaceChildren();
      editionsUi.starts.replaceChildren();
      typesUi.list.replaceChildren();
      closesUi.list.replaceChildren();
      levels = new Map();
      types = new Map();
      leftOpen = new Set();
      declined = new Set();
      dates = new Map();
      setPreviewError('');
      return;
    }
    if (shown !== p) {
      shown = p;
      chosen = new Map();
      levels = new Map();
      types = new Map();
      leftOpen = new Set();
      declined = new Set();
      dates = new Map();
    }
    const audiences = p.audiences ?? [];
    if (audiences.length > 0 && people.circleId !== state.circle.circleId) void loadPeople(state.circle.circleId);
    preview.heading.textContent = audiences.length > 0 ? 'Who will see this?' : 'Check this update';
    preview.hint.textContent = audiences.length > 0 ? AUDIENCE_HINT : '';
    preview.hint.hidden = audiences.length === 0;
    preview.facts.replaceChildren(...audienceRows({ rowTemplate: audienceTemplate, optionTemplate, audiences, entries: people.items, chosen, busy: state.busy, onChange: (fact, value) => void chosen.set(fact, value) }));
    const editions = p.editions ?? [];
    const offered = p.editionOptions ?? [];
    const starts = p.newEditions ?? [];
    editionsUi.hint.textContent = editions.length === 0 ? '' : EDITION_HINT;
    editionsUi.hint.hidden = editions.length === 0;
    editionsUi.list.hidden = editions.length === 0;
    editionsUi.list.replaceChildren(...levelRows({ rowTemplate: editionsUi.level, optionTemplate, editions, offered, chosen: levels, busy: state.busy, onChange: (fact, value) => void levels.set(fact, value) }));
    editionsUi.starts.hidden = starts.length === 0;
    editionsUi.starts.replaceChildren(
      ...newEditionRows({
        rowTemplate: editionsUi.start,
        newEditions: starts,
        canDecline: latestKnown(offered, starts) !== undefined,
        declined,
        dates,
        busy: state.busy,
        onStart: (label, yes) => {
          if (yes) declined.delete(label);
          else declined.add(label);
          if (active !== undefined) render(active.getState());
        },
        onDate: (label, value) => void dates.set(label, value),
      }),
    );
    const closes = p.closes ?? [];
    closesUi.list.hidden = closes.length === 0;
    closesUi.list.replaceChildren(...closingRows({ rowTemplate: closesUi.row, closes, leftOpen, busy: state.busy, onChange: (n, close) => setLeftOpen(leftOpen, n, close) }));
    const typed = p.types ?? [];
    typesUi.hint.textContent = typed.length === 0 ? '' : TYPE_HINT;
    typesUi.hint.hidden = typed.length === 0;
    typesUi.list.hidden = typed.length === 0;
    typesUi.list.replaceChildren(...typeRows({ rowTemplate: typesUi.row, optionTemplate, types: typed, chosen: types, busy: state.busy, onChange: (fact, value) => void types.set(fact, value) }));
    const lines = chatPreviewLines(p);
    preview.lines.replaceChildren(
      ...lines.map((line) => {
        const row = previewLineTemplate.content.firstElementChild.cloneNode(true);
        row.querySelector('[data-slot="text"]').textContent = line;
        return row;
      }),
    );
    preview.lines.hidden = lines.length === 0;
    preview.approve.disabled = state.busy;
    preview.discard.disabled = state.busy;
  }
  const setPreviewError = (message) => {
    preview.error.textContent = message;
    preview.error.hidden = message === '';
  };
  const showSource = async (id, index, factIndex) => {
    if (active === undefined) return;
    const result = await active.showSource(id, index, factIndex);
    if (result.ok) drawer.focusLast();
  };
  const applyVerb = async (name, id, line, factIndex) => {
    if (active === undefined) return;
    await active.applyVerb(name, id, line, factIndex); // its failures are in the thread
  };
  const cancelDelete = (typed) => {
    active?.cancelDelete();
    if (typed) text.focus();
  };
  const drawer = createThreadDrawer({ thread: $('circle-thread'), msgTemplate: $('msg-template'), lineTemplate: $('msg-line-template'), factTemplate: $('fact-template'), onShowSource: ledger === undefined ? undefined : showSource, verbTemplate: facts === undefined ? undefined : $('verb-button-template'), onVerb: facts === undefined ? undefined : applyVerb, onConfirm: () => void active?.confirmDelete(), onCancel: cancelDelete, onUndo: (id, line, factIndex) => void active?.undo(id, line, factIndex), optionTemplate: $('option-template'), onRetype: facts === undefined ? undefined : (id, line, factIndex, value) => void active?.setType(id, line, factIndex, value) });
  // only the circle's owner may remove a fact for everyone, and an owner or a manager change its type (the service decides in the end)
  const verbsFor = (state) => ({ items: state.verbs.items, doneCount: state.resolved.length, retyped: state.retyped, asking: state.asking, canRemove: () => activeRole === 'owner', canRetype: () => activeRole === 'owner' || activeRole === 'manager', outcomeOf: (id, line, factIndex) => active?.outcomeOf(id, line, factIndex) });

  const sessions = new Map(); // circle id -> { session, name, canCapture, role }
  let active;
  let activeRole;
  let unsubscribe;

  const setError = (message) => {
    error.textContent = message;
    error.hidden = message === '';
  };

  function sessionFor(circle) {
    const have = sessions.get(circle.circleId);
    // a renamed circle, or a changed right, starts a fresh thread: the words and the buttons must follow the service
    if (have && have.name === circle.circleName && have.canCapture === circle.canCapture && have.role === circle.role && have.individual === circle.individual) return have.session;
    const session = createChatSession({ notes, ledger, facts, onSignedOut, circle: { circleId: circle.circleId, circleName: circle.circleName, canCapture: circle.canCapture, individual: circle.individual } });
    sessions.set(circle.circleId, { session, name: circle.circleName, canCapture: circle.canCapture, role: circle.role, individual: circle.individual });
    return session;
  }

  function render(state) {
    modelNotice.textContent = chatModeNotice(state.mode);
    const canAdd = state.circle !== undefined && state.circle.canCapture;
    const individual = state.circle?.individual === true;
    visible.textContent = !individual ? CIRCLE_VISIBLE : canAdd ? CIRCLE_VISIBLE_ORGANISER : CIRCLE_VISIBLE_MEMBER;
    readOnly.textContent = canAdd ? '' : individual ? CIRCLE_ORGANISERS_ADD : CIRCLE_READ_ONLY;
    readOnly.hidden = canAdd;
    modeError.textContent = state.mode.status === 'error' && typeof state.mode.error === 'string' ? state.mode.error : '';
    modeError.hidden = modeError.textContent === '';
    retry.hidden = state.mode.status !== 'error';
    drawer.draw(state.messages, state.busy, verbsFor(state));
    renderPreview(state);
    // someone who may not add here can still type a command, such as /payments (R-031 D18); a note is refused in words
    text.disabled = state.pending !== null;
    send.disabled = !state.canAsk || state.pending !== null;
    pulse.disabled = !state.canAsk;
    comingUp.disabled = !state.canAsk;
    longRange.disabled = !state.canAsk;
    form.setAttribute('aria-busy', state.busy ? 'true' : 'false');
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (active === undefined) return;
    setError('');
    const result = await active.send(text.value);
    if (result.ok) {
      text.value = '';
      if (result.preview === true) preview.heading.focus();
      else if (result.asking !== true) text.focus(); // else the focus is on the question before a delete
    } else if (result.kind === 'invalid' || result.kind === 'mode-unknown' || result.kind === 'read-only') {
      setError(result.message);
      text.focus();
    }
  });
  preview.approve.addEventListener('click', async () => {
    if (active === undefined) return;
    setPreviewError('');
    const level = changedEditions(shown?.editions ?? [], levels, declined, dates, shown?.newEditions ?? [], latestKnown(shown?.editionOptions ?? [], shown?.newEditions ?? []));
    const result = await active.approvePending(changedAudiences(shown?.audiences ?? [], chosen), level.editions, level.newEditions, changedTypes(shown?.types ?? [], types), leaveOpenOf(leftOpen));
    if (result.ok) {
      text.focus();
      onRecorded?.();
    } else if (result.kind === 'changed') {
      setPreviewError(PREVIEW_CHANGED);
      preview.heading.focus(); // it is another preview now: it is read from the top
    } else if (active?.getState().pending !== null && result.kind !== 'busy' && result.kind !== 'dropped') {
      setPreviewError(result.message);
      preview.error.focus();
    }
  });
  preview.discard.addEventListener('click', async () => {
    if (active === undefined) return;
    await active.discardPending();
    text.focus();
  });
  pulse.addEventListener('click', async () => {
    if (active === undefined) return;
    setError('');
    await active.pulse(); // its failures are in the thread; the button is disabled until the model is known
  });
  for (const [name, button] of [['coming-up', comingUp], ['long-range', longRange]]) {
    button.addEventListener('click', async () => {
      if (active === undefined) return;
      setError('');
      await active.check(name);
    });
  }
  retry.addEventListener('click', () => void active?.loadMode());

  return Object.freeze({
    /** Shows this circle's thread (made on first use), asking which model answers if that is not yet known. */
    show(circle) {
      const session = sessionFor(circle);
      unsubscribe?.();
      active = session;
      activeRole = circle.role;
      drawer.clear();
      setError('');
      text.value = '';
      unsubscribe = session.subscribe(render);
      render(session.getState());
      if (session.getState().mode.status === 'unknown') void session.loadMode().then(() => (facts === undefined ? undefined : session.loadVerbs()));
      else if (facts !== undefined && session.getState().verbs.status === 'unknown') void session.loadVerbs();
    },
    /** Another screen: stop listening (the threads stay while signed in). */
    hide() {
      unsubscribe?.();
      unsubscribe = undefined;
      active = undefined;
      activeRole = undefined;
    },
    /** Sign-out: every thread and the model are forgotten; answers still on their way are dropped. */
    reset() {
      for (const { session } of sessions.values()) session.reset();
      sessions.clear();
      this.hide();
      drawer.clear();
      text.value = '';
      setError('');
    },
  });
}
