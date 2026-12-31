// Puts the capture screen on the page (R-007): which model files the note, the note box, the preview of a
// proposal, and approve or reject. Like the other page modules it only sets text, `hidden`, `disabled`,
// attributes, values and the focus; list rows come from `<template>` elements; the model's output and the
// person's note are only ever text.

import { closingRows, leaveOpenOf, maySettleLines, setLeftOpen } from './closing-view.js';
import { AUDIENCE_HINT, audienceRows, changedAudiences, PREVIEW_CHANGED } from './audience-view.js';
import { changedEditions, EDITION_HINT, latestKnown, levelRows, newEditionRows } from './edition-view.js';
import { changedTypes, TYPE_HINT, typeRows } from './type-view.js';
import { createCaptureSession } from './capture-session.js';
import { conflictChoiceText, conflictText, CONFLICTS_HINT, countText, expiresText, modeNotice, noteLines, opText, outcomeText, previewNotice, problemLines, readOnlyLine, replaceLines, factLines, dateLines, scopeLine, scopeNotice, withWait } from './capture-view.js';
import { createScopeSession, PERSONAL_LABEL } from './scope-session.js';

export function mountCapturePage(document, { client, entries, onWritten, onSignedOut }) {
  const $ = (id) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`the page has no element "${id}"`);
    return element;
  };
  const session = createCaptureSession({ client, onSignedOut, onWritten });
  const scopes = createScopeSession({ client, onSignedOut });

  const notice = $('capture-mode-notice');
  const retry = $('capture-mode-retry');
  const formSection = $('capture-form-section');
  const form = $('capture-form');
  const general = $('capture-error');
  const scopeSelect = $('capture-scope');
  const scopeNoticeEl = $('capture-scope-notice');
  const scopeReadOnly = $('capture-scope-readonly');
  const scopeError = $('capture-scope-error');
  const scopeOptionTemplate = $('capture-scope-option-template');
  const previewScope = $('capture-preview-scope');
  const previewScopeNotice = $('capture-preview-scope-notice');
  const note = $('capture-note');
  const count = $('capture-count');
  const noteError = $('capture-note-error');
  const submit = $('capture-submit');
  const preview = $('capture-preview');
  const previewHeading = $('capture-preview-heading');
  const previewNoticeEl = $('capture-preview-notice');
  const text = $('capture-text');
  const ops = $('capture-ops');
  const rationale = $('capture-rationale');
  const lines = $('capture-lines');
  const expires = $('capture-expires');
  const actionError = $('capture-action-error');
  const approve = $('capture-approve');
  const reject = $('capture-reject');
  const outcomeSection = $('capture-outcome');
  const outcomeHeading = $('capture-outcome-heading');
  const outcomeText_ = $('capture-outcome-text');
  const again = $('capture-again');
  const opTemplate = $('capture-op-template');
  const lineTemplate = $('capture-line-template');
  const conflictTemplate = $('capture-conflict-template');
  const conflictsHint = $('capture-conflicts-hint');
  const conflictsList = $('capture-conflicts');
  // R-027 D15: which conflicts of the shown proposal the person chose the note's value for; the default keeps the brain's
  const choice = { proposal: null, useNew: new Set(), audiences: new Map(), levels: new Map(), declined: new Set(), dates: new Map(), types: new Map(), leftOpen: new Set() };
  // R-031 D16: what kind of thing each fact is
  const typesHint = $('capture-types-hint');
  const typesList = $('capture-types');
  // R-031 D14: what approving closes, ticked
  const closesList = $('capture-closes');
  const closingTemplate = $('closing-row-template');
  const typeTemplate = $('type-row-template');
  // R-029 D5, D7: each fact's level, and an edition the note would start
  const editionsHint = $('capture-editions-hint');
  const editionsList = $('capture-editions');
  const newEditionsList = $('capture-new-editions');
  const levelTemplate = $('level-row-template');
  const newEditionTemplate = $('new-edition-template');
  // R-030 D13: who will see each fact, for a circle whose members see only their own entries
  const audiencesHint = $('capture-audiences-hint');
  const audiencesList = $('capture-audiences');
  const audienceTemplate = $('audience-row-template');
  let people = { circleId: null, items: [] }; // the entries on offer, of the circle of the shown proposal
  async function loadPeople(circleId) {
    people = { circleId, items: [] };
    const r = await entries?.list(circleId);
    if (r?.ok !== true || people.circleId !== circleId) return; // without them the choices are everyone, the organisers and what the fact has now
    people = { circleId, items: r.value.items };
    render(session.getState());
  }

  const rowOf = (template, value) => {
    const row = template.content.firstElementChild.cloneNode(true);
    const slot = row.querySelector('[data-slot="text"]');
    if (!slot) throw new Error('a row template has no slot "text"');
    slot.textContent = value;
    return row;
  };
  const setError = (target, message) => {
    target.textContent = message;
    target.hidden = message === '';
  };

  let optionKeys = '';
  /** The scope choice: only the places the person may capture into; rebuilt only when that list changes. */
  function renderScopes(state) {
    const s = scopes.getState();
    const offered = s.scopes.filter((x) => x.canCapture);
    const list = offered.length > 0 ? offered : [{ key: 'personal', label: PERSONAL_LABEL }];
    const signature = list.map((x) => `${x.key}\n${x.label}`).join('\n\n');
    if (signature !== optionKeys) {
      optionKeys = signature;
      scopeSelect.replaceChildren(
        ...list.map((x) => {
          const option = scopeOptionTemplate.content.firstElementChild.cloneNode(true);
          option.value = x.key;
          option.textContent = x.label;
          return option;
        }),
      );
    }
    scopeSelect.value = s.captureKey;
    scopeSelect.disabled = state.busy || state.proposal !== null || s.busy;
    scopeNoticeEl.textContent = scopeNotice(s.captureScope, state.mode.value, s.scopes.some((x) => x.key === s.captureKey && x.visibility === 'individual'));
    const readOnly = readOnlyLine(s.scopes);
    scopeReadOnly.textContent = readOnly;
    scopeReadOnly.hidden = readOnly === '';
    scopeError.textContent = s.status === 'error' ? `Could not list your circles (${s.error}). Notes go to your own notes.` : '';
    scopeError.hidden = s.status !== 'error';
  }

  function render(state) {
    renderScopes(state);
    const proposal = state.proposal;
    notice.textContent = modeNotice(state.mode);
    notice.hidden = false;
    retry.hidden = !(state.mode.status === 'error' || state.mode.status === 'unknown');
    formSection.hidden = state.phase !== 'form';
    submit.disabled = !state.canPropose;
    note.disabled = state.busy;
    form.setAttribute('aria-busy', state.busy ? 'true' : 'false');
    count.textContent = countText([...note.value].length);

    preview.hidden = proposal === null;
    if (proposal !== null) {
      previewScope.textContent = scopeLine(proposal.scope);
      previewScopeNotice.textContent = scopeNotice(proposal.scope, proposal.mode, Array.isArray(proposal.audiences));
      previewNoticeEl.textContent = previewNotice(proposal);
      text.textContent = proposal.text;
      ops.replaceChildren(...proposal.operations.map((op) => rowOf(opTemplate, opText(op))));
      rationale.textContent = typeof proposal.rationale === 'string' ? `Why: ${proposal.rationale}` : '';
      rationale.hidden = typeof proposal.rationale !== 'string';
      lines.replaceChildren(...[...factLines(proposal.summary), ...dateLines(proposal.summary), ...replaceLines(proposal.summary), ...maySettleLines(proposal), ...problemLines(proposal.summary), ...noteLines(proposal.summary)].map((line) => rowOf(lineTemplate, line)));
      expires.textContent = expiresText(proposal.expiresAt);
      approve.disabled = state.busy;
      reject.disabled = state.busy;
      if (choice.proposal !== proposal) {
        // another proposal, or this one with its preview made again: what was chosen for the last one is not carried over
        choice.proposal = proposal;
        choice.useNew = new Set();
        choice.audiences = new Map();
        choice.levels = new Map();
        choice.declined = new Set();
        choice.dates = new Map();
        choice.types = new Map();
        choice.leftOpen = new Set();
      }
      const audiences = Array.isArray(proposal.audiences) ? proposal.audiences : [];
      if (audiences.length > 0 && people.circleId !== proposal.scope?.circleId) void loadPeople(proposal.scope?.circleId);
      audiencesHint.hidden = audiences.length === 0;
      audiencesHint.textContent = audiences.length === 0 ? '' : AUDIENCE_HINT;
      audiencesList.hidden = audiences.length === 0;
      audiencesList.replaceChildren(...audienceRows({ rowTemplate: audienceTemplate, optionTemplate: scopeOptionTemplate, audiences, entries: people.items, chosen: choice.audiences, busy: state.busy, onChange: (fact, value) => void choice.audiences.set(fact, value) }));
      const editions = Array.isArray(proposal.editions) ? proposal.editions : [];
      const offered = proposal.editionOptions ?? [];
      const starts = proposal.newEditions ?? [];
      editionsHint.hidden = editions.length === 0;
      editionsHint.textContent = editions.length === 0 ? '' : EDITION_HINT;
      editionsList.hidden = editions.length === 0;
      editionsList.replaceChildren(...levelRows({ rowTemplate: levelTemplate, optionTemplate: scopeOptionTemplate, editions, offered, chosen: choice.levels, busy: state.busy, onChange: (fact, value) => void choice.levels.set(fact, value) }));
      newEditionsList.hidden = starts.length === 0;
      newEditionsList.replaceChildren(
        ...newEditionRows({
          rowTemplate: newEditionTemplate,
          newEditions: starts,
          canDecline: latestKnown(offered, starts) !== undefined,
          declined: choice.declined,
          dates: choice.dates,
          busy: state.busy,
          onStart: (label, yes) => {
            if (yes) choice.declined.delete(label);
            else choice.declined.add(label);
            render(session.getState());
          },
          onDate: (label, value) => void choice.dates.set(label, value),
        }),
      );
      const closes = proposal.closes ?? [];
      closesList.hidden = closes.length === 0;
      closesList.replaceChildren(...closingRows({ rowTemplate: closingTemplate, closes, leftOpen: choice.leftOpen, busy: state.busy, onChange: (n, close) => setLeftOpen(choice.leftOpen, n, close) }));
      const types = Array.isArray(proposal.types) ? proposal.types : [];
      typesHint.hidden = types.length === 0;
      typesHint.textContent = types.length === 0 ? '' : TYPE_HINT;
      typesList.hidden = types.length === 0;
      typesList.replaceChildren(...typeRows({ rowTemplate: typeTemplate, optionTemplate: scopeOptionTemplate, types, chosen: choice.types, busy: state.busy, onChange: (fact, value) => void choice.types.set(fact, value) }));
      const conflicts = Array.isArray(proposal.conflicts) ? proposal.conflicts : [];
      conflictsHint.hidden = conflicts.length === 0;
      conflictsHint.textContent = conflicts.length === 0 ? '' : CONFLICTS_HINT;
      conflictsList.hidden = conflicts.length === 0;
      conflictsList.replaceChildren(...conflicts.map((c) => {
        const row = conflictTemplate.content.firstElementChild.cloneNode(true);
        row.querySelector('[data-slot="text"]').textContent = `${c.conflict}. ${conflictText(c)}`;
        const button = row.querySelector('[data-slot="choice"]');
        const useNew = choice.useNew.has(c.conflict);
        button.textContent = conflictChoiceText(useNew);
        button.setAttribute('aria-pressed', useNew ? 'true' : 'false');
        button.disabled = state.busy;
        button.addEventListener('click', () => {
          if (choice.useNew.has(c.conflict)) choice.useNew.delete(c.conflict);
          else choice.useNew.add(c.conflict);
          render(session.getState());
        });
        return row;
      }));
    } else {
      ops.replaceChildren();
      lines.replaceChildren();
      conflictsList.replaceChildren();
      conflictsList.hidden = true;
      conflictsHint.hidden = true;
      audiencesList.replaceChildren();
      audiencesList.hidden = true;
      audiencesHint.hidden = true;
      editionsList.replaceChildren();
      editionsList.hidden = true;
      editionsHint.hidden = true;
      newEditionsList.replaceChildren();
      newEditionsList.hidden = true;
      typesList.replaceChildren();
      closesList.replaceChildren();
      closesList.hidden = true;
      typesList.hidden = true;
      typesHint.hidden = true;
      people = { circleId: null, items: [] };
    }

    outcomeSection.hidden = !(state.phase === 'done' && state.outcome !== null);
    outcomeText_.textContent = state.outcome === null ? '' : outcomeText(state.outcome);
  }

  const quiet = (r) => r.kind === 'busy' || r.kind === 'signed-out' || r.kind === 'dropped';

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setError(general, '');
    setError(noteError, '');
    note.removeAttribute('aria-invalid');
    const r = await session.propose(note.value, scopes.getState().captureScope);
    if (r.ok) {
      previewHeading.focus();
      return;
    }
    if (quiet(r)) return;
    if (r.errors && r.errors.text !== undefined) {
      setError(noteError, r.errors.text);
      note.setAttribute('aria-invalid', 'true');
      note.focus();
      return;
    }
    // the note stays in the box so it can be sent again; a circle that is no longer there is dropped from the choice
    if (r.kind === 'not-found') void scopes.load();
    setError(general, withWait(r.message, r.retryAfterSeconds));
    general.focus();
  });
  note.addEventListener('input', () => {
    count.textContent = countText([...note.value].length);
  });
  retry.addEventListener('click', () => void session.loadMode());

  approve.addEventListener('click', async () => {
    setError(actionError, '');
    const p = choice.proposal;
    const levels = changedEditions(p?.editions ?? [], choice.levels, choice.declined, choice.dates, p?.newEditions ?? [], latestKnown(p?.editionOptions ?? [], p?.newEditions ?? []));
    const r = await session.approve([...choice.useNew].sort((a, b) => a - b).map((n) => ({ conflict: n, use: 'new' })), changedAudiences(p?.audiences ?? [], choice.audiences), levels.editions, levels.newEditions, changedTypes(p?.types ?? [], choice.types), leaveOpenOf(choice.leftOpen));
    if (r.ok) {
      note.value = '';
      outcomeHeading.focus();
      return;
    }
    if (quiet(r)) return;
    if (session.getState().proposal === null) {
      outcomeHeading.focus(); // gone or expired: the outcome says so
      return;
    }
    if (r.kind === 'changed') {
      setError(actionError, PREVIEW_CHANGED);
      previewHeading.focus(); // the preview is another one now: it is read from the top
      return;
    }
    setError(actionError, withWait(r.message, r.retryAfterSeconds));
    actionError.focus();
  });
  reject.addEventListener('click', async () => {
    setError(actionError, '');
    const r = await session.reject();
    if (r.ok || session.getState().proposal === null) {
      if (r.ok || !quiet(r)) outcomeHeading.focus();
      return;
    }
    if (quiet(r)) return;
    setError(actionError, withWait(r.message, r.retryAfterSeconds));
    actionError.focus();
  });
  again.addEventListener('click', () => {
    if (session.startAgain()) note.focus();
  });

  scopeSelect.addEventListener('change', () => {
    if (!scopes.chooseCapture(scopeSelect.value)) scopeSelect.value = scopes.getState().captureKey;
  });
  scopes.subscribe(() => render(session.getState()));
  session.subscribe(render);
  render(session.getState());

  return Object.freeze({
    session,
    /** The capture screen has been shown: find out which model files notes. */
    show() {
      void session.loadMode();
      void scopes.load();
    },
    /** Signed out, or off this screen: forget the proposal and the typed note. */
    reset() {
      note.value = '';
      setError(general, '');
      setError(noteError, '');
      setError(actionError, '');
      note.removeAttribute('aria-invalid');
      session.reset();
      scopes.reset();
    },
  });
}
