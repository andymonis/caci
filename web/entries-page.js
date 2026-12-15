// The people taking part, on a circle's screen in the everyday app, where members see only their own entries (R-030). A member sees
// "My entry": what the organisers have filed about them, and their comments, with a box to add one. An organiser sees every entry, links
// each to a person, and reads the comments; there is no box to answer one, because a comment is not a conversation. Like the other pages
// it only sets text, `hidden`, `disabled`, values, a few ARIA attributes and the focus; rows come from `<template>` elements; everything
// anyone wrote is text. One request at a time, and an answer for a circle that is no longer shown is dropped.

import { formatTime } from './capture-view.js';

export const MINE_NOTE = 'What the organisers have noted about you, and your comments to them. Nobody else in the circle sees this. A comment is not added to the circle\'s notes, and nobody is notified: the organisers see it when they look here.';
export const ALL_NOTE = 'Link an entry to a person and they will see what is noted about it, now and from before. Check the name first: only you decide who is who.';
export const NO_ENTRY = 'The organisers have not linked you to an entry yet. You still see what is for everyone.';
export const NO_ENTRIES = 'There are no entries yet. Add one below, or make one when you approve an update that names someone.';
export const NO_FACTS = 'Nothing is noted yet.';
export const NO_COMMENTS = 'No comments.';

const nameOfPerson = (p) => (p.displayName ? (p.username ? `${p.displayName} (${p.username})` : p.displayName) : (p.username ?? 'someone who has left'));

export function mountEntries(document, { entries, circles, onSignedOut }) {
  const $ = (id) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`the page has no element "${id}"`);
    return element;
  };
  const section = $('entries-section');
  const heading = $('entries-heading');
  const note = $('entries-note');
  const error = $('entries-error');
  const notice = $('entries-notice');
  const empty = $('entries-empty');
  const list = $('entries-list');
  const form = $('entry-form');
  const nameInput = $('entry-name');
  const submit = $('entry-submit');
  const templates = { row: $('entry-row-template'), fact: $('entry-fact-template'), comment: $('entry-comment-template'), option: $('option-template') };

  let epoch = 0;
  let circle; // { circleId, organiser }
  let items = [];
  let people = []; // the circle's members, for an organiser to choose from
  let busy = false;
  let confirming = null; // the comment whose deletion has been asked about
  const open = new Map(); // handle -> { facts, notes } as last read, or null while reading
  const drafts = new Map(); // handle -> what is typed in its comment box

  const clone = (template) => template.content.firstElementChild.cloneNode(true);
  const slot = (row, name) => {
    const found = row.querySelector(`[data-slot="${name}"]`);
    if (!found) throw new Error(`a row template has no slot "${name}"`);
    return found;
  };
  const say = (target, text) => {
    target.textContent = text;
    target.hidden = text === '';
  };

  /** Runs one request and draws what it changed. `work` returns an error to show, or nothing. */
  async function run(work, quiet = false) {
    if (busy || circle === undefined) return false;
    busy = true;
    const mine = epoch;
    say(error, '');
    say(notice, '');
    render();
    const problem = await work(circle.circleId, () => mine === epoch);
    if (mine !== epoch) return false;
    busy = false;
    if (problem?.kind === 'signed-out') onSignedOut?.();
    say(error, problem === undefined ? '' : problem.message);
    render();
    if (problem !== undefined && !quiet) error.focus(); // only for something the person did: reading in the background never takes the focus
    return problem === undefined;
  }

  async function readDetail(id, handle, still) {
    const [facts, notes] = [await entries.facts(id, handle), await entries.notes(id, handle)];
    if (!still()) return undefined;
    const bad = [facts, notes].find((r) => !r.ok);
    if (bad !== undefined) {
      open.delete(handle);
      return bad.error;
    }
    open.set(handle, { facts: facts.value.items, notes: notes.value.items });
    return undefined;
  }
  async function readList(id, still) {
    const r = await entries.list(id);
    if (!still()) return undefined;
    if (!r.ok) return r.error;
    items = r.value.items;
    for (const handle of [...open.keys()]) if (!items.some((e) => e.handle === handle)) open.delete(handle);
    return undefined;
  }
  async function readPeople(id, still) {
    const all = [];
    let cursor;
    do {
      const r = await circles.listMembers(id, { limit: 100, ...(cursor === undefined ? {} : { cursor }) });
      if (!still()) return undefined;
      if (!r.ok) return r.error;
      all.push(...r.value.items);
      cursor = r.value.nextCursor ?? undefined;
    } while (cursor !== undefined);
    people = all;
    return undefined;
  }
  const load = () =>
    run(async (id, still) => {
      const problem = await readList(id, still);
      if (problem !== undefined || !still()) return problem;
      if (circle.organiser) return readPeople(id, still);
      for (const e of items) {
        const p = await readDetail(id, e.handle, still);
        if (p !== undefined || !still()) return p;
      }
      return undefined;
    }, true);

  function commentRow(entry, c) {
    const row = clone(templates.comment);
    slot(row, 'text').textContent = c.text;
    const who = c.mine ? 'You' : c.by === undefined ? 'Someone who has left' : c.by.displayName || c.by.username;
    slot(row, 'meta').textContent = `${who}, ${formatTime(c.at)}`;
    const button = slot(row, 'delete');
    const asked = confirming === c.id;
    button.textContent = asked ? 'Yes, delete it' : 'Delete';
    button.disabled = busy;
    button.setAttribute('aria-label', `${asked ? 'Yes, delete' : 'Delete'} the comment: ${[...c.text].slice(0, 60).join('')}`);
    button.addEventListener('click', async () => {
      if (!asked) {
        confirming = c.id;
        render();
        rowFor(entry.handle, c.id)?.focus();
        return;
      }
      confirming = null;
      await run(async (id, still) => {
        const r = await entries.deleteNote(id, entry.handle, c.id);
        if (!still()) return undefined;
        if (!r.ok && r.error.what !== 'note') return r.error; // one that is gone already is what was wanted
        return readDetail(id, entry.handle, still);
      });
    });
    row.setAttribute('data-comment', c.id);
    return row;
  }
  /** The delete button of one comment as it is drawn now. */
  const rowFor = (handle, comment) => {
    const row = [...list.children].find((r) => r.getAttribute('data-entry') === handle);
    const found = row === undefined ? undefined : [...slot(row, 'comments').children].find((r) => r.getAttribute('data-comment') === comment);
    return found === undefined ? undefined : slot(found, 'delete');
  };

  function entryRow(entry) {
    const row = clone(templates.row);
    row.setAttribute('data-entry', entry.handle);
    const { organiser } = circle;
    slot(row, 'name').textContent = entry.name;
    slot(row, 'person').textContent = !organiser ? '' : entry.person === undefined ? 'Not linked to anyone' : `Linked to ${nameOfPerson(entry.person)}`;

    const linkRow = slot(row, 'linkRow');
    linkRow.hidden = !organiser;
    const select = slot(row, 'link');
    const linked = entry.person?.userId ?? '';
    const choices = [{ value: '', label: 'Nobody' }, ...people.map((p) => ({ value: p.userId, label: nameOfPerson(p) }))];
    if (linked !== '' && !people.some((p) => p.userId === linked)) choices.push({ value: linked, label: `${nameOfPerson(entry.person)}, no longer in the circle` });
    select.replaceChildren(
      ...choices.map((c) => {
        const option = clone(templates.option);
        option.value = c.value;
        option.textContent = c.label;
        return option;
      }),
    );
    select.value = linked;
    select.disabled = busy;
    select.setAttribute('aria-label', `Who ${entry.name} is`);
    const save = slot(row, 'save');
    save.disabled = busy;
    save.setAttribute('aria-label', `Save who ${entry.name} is`);
    save.addEventListener('click', async () => {
      const to = select.value;
      if (to === linked) return;
      const done = await run(async (id, still) => {
        const r = to === '' ? await entries.unlink(id, entry.handle) : await entries.link(id, entry.handle, to);
        if (!still()) return undefined;
        return r.ok ? readList(id, still) : r.error;
      });
      if (done) {
        say(notice, to === '' ? `${entry.name} is linked to nobody now.` : `${entry.name} is linked to ${nameOfPerson(people.find((p) => p.userId === to) ?? {})}.`);
        notice.focus();
      }
    });

    const detail = open.get(entry.handle);
    const toggle = slot(row, 'open');
    toggle.hidden = !organiser;
    toggle.disabled = busy;
    toggle.textContent = detail === undefined ? 'Show notes and comments' : 'Hide notes and comments';
    toggle.setAttribute('aria-expanded', detail === undefined ? 'false' : 'true');
    toggle.setAttribute('aria-label', `${toggle.textContent} for ${entry.name}`);
    toggle.addEventListener('click', async () => {
      if (open.has(entry.handle)) {
        open.delete(entry.handle);
        render();
      } else await run((id, still) => readDetail(id, entry.handle, still));
      const now = [...list.children].find((r) => r.getAttribute('data-entry') === entry.handle);
      if (now !== undefined && error.hidden) slot(now, 'open').focus();
    });

    slot(row, 'detail').hidden = detail === undefined;
    if (detail !== undefined) {
      slot(row, 'facts').replaceChildren(
        ...detail.facts.map((f) => {
          const line = clone(templates.fact);
          slot(line, 'text').textContent = f.text;
          return line;
        }),
      );
      say(slot(row, 'factsEmpty'), detail.facts.length === 0 ? NO_FACTS : '');
      slot(row, 'comments').replaceChildren(...detail.notes.map((c) => commentRow(entry, c)));
      say(slot(row, 'commentsEmpty'), detail.notes.length === 0 ? NO_COMMENTS : '');
    }
    // only the person it is about may write: an organiser has no box (D18)
    slot(row, 'write').hidden = organiser;
    const box = slot(row, 'text');
    box.value = drafts.get(entry.handle) ?? '';
    box.disabled = busy;
    box.setAttribute('aria-label', `A comment to the organisers about ${entry.name}`);
    box.addEventListener('input', () => void drafts.set(entry.handle, box.value));
    const add = slot(row, 'add');
    add.disabled = busy;
    add.addEventListener('click', async () => {
      drafts.set(entry.handle, box.value);
      const done = await run(async (id, still) => {
        const r = await entries.addNote(id, entry.handle, box.value);
        if (!still()) return undefined;
        if (!r.ok) return r.error;
        drafts.delete(entry.handle);
        return readDetail(id, entry.handle, still);
      });
      if (done) {
        render();
        say(notice, 'Your comment is there for the organisers to read.');
        notice.focus();
      }
    });
    return row;
  }

  function render() {
    section.hidden = circle === undefined;
    if (circle === undefined) {
      list.replaceChildren();
      return;
    }
    heading.textContent = circle.organiser ? 'People taking part' : items.length > 1 ? 'My entries' : 'My entry';
    note.textContent = circle.organiser ? ALL_NOTE : MINE_NOTE;
    list.replaceChildren(...items.map(entryRow));
    list.hidden = items.length === 0;
    say(empty, !busy && items.length === 0 && error.hidden ? (circle.organiser ? NO_ENTRIES : NO_ENTRY) : '');
    form.hidden = !circle.organiser;
    submit.disabled = busy;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = nameInput.value;
    const done = await run(async (id, still) => {
      const r = await entries.create(id, name);
      if (!still()) return undefined;
      return r.ok ? readList(id, still) : r.error;
    });
    if (done) {
      nameInput.value = '';
      nameInput.focus();
    }
  });

  function forget() {
    epoch += 1;
    busy = false;
    circle = undefined;
    items = [];
    people = [];
    confirming = null;
    open.clear();
    drafts.clear();
    nameInput.value = '';
    say(error, '');
    say(notice, '');
    render();
  }

  return Object.freeze({
    /** A circle's screen is shown: its entries are read when its members see only their own, unless the person is only watching. */
    show(c) {
      forget();
      if (c.individual !== true || c.role === 'observer') return;
      circle = { circleId: c.circleId, organiser: c.role === 'owner' || c.role === 'manager' };
      void load();
    },
    /** An update was recorded: what is shown about people may be old. */
    refresh: () => void (circle !== undefined && !busy && load()),
    hide: forget,
    reset: forget,
  });
}
