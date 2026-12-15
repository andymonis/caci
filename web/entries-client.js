// The web app's way of talking to the entry routes (R-030): the people taking part in a circle whose members see only their own entries,
// the account linked to each, what the brain says about one, and the comments on it. Plain browser JavaScript.
//
// - Same rules as the other clients: the same address by path only, JSON, the cookie left to the browser, and it never throws:
//   `{ ok: true, value }` or `{ ok: false, error: { kind, message, ... } }`.
// - Every id is checked against the exact shape the service makes before it is put in a path; a bad one is a "not found" and sends nothing.
// - Every answer is cut down to the fields the app uses, and one that is not shaped right is a server problem.

import { cleanMessage, createRequester, fail, SERVER } from './api-client.js';

const shapes = Object.freeze({ circle: /^c[a-z0-9]{16}$/, entry: /^[a-z]{1,12}_[a-z0-9]{6}$/, note: /^n[a-z0-9]{16}$/, user: /^u[a-z0-9]{16}$/ });
const NOT_FOUND = Object.freeze({ circle: 'No such circle, or you are not in it.', entry: 'That entry is not there.', note: 'That comment is not there any more.', user: 'That person is no longer in this circle.' });
export const NOTE_MAX = 1000;
export const NAME_MAX = 80;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v) => Number.isSafeInteger(v) && v >= 0;
const optionalText = (v) => v === undefined || typeof v === 'string';
export const isEntryHandle = (v) => typeof v === 'string' && shapes.entry.test(v);

function entryOf(raw) {
  if (!isObject(raw) || !isEntryHandle(raw.handle) || typeof raw.name !== 'string' || !whole(raw.createdAt)) return undefined;
  const p = raw.person;
  if (p !== undefined && (!isObject(p) || typeof p.userId !== 'string' || !shapes.user.test(p.userId) || !optionalText(p.username) || !optionalText(p.displayName))) return undefined;
  return Object.freeze({
    handle: raw.handle,
    name: raw.name,
    ...(p === undefined ? {} : { person: Object.freeze({ userId: p.userId, ...(p.username === undefined ? {} : { username: p.username }), ...(p.displayName === undefined ? {} : { displayName: p.displayName }) }) }),
  });
}
function noteOf(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string' || !shapes.note.test(raw.id) || typeof raw.text !== 'string' || !whole(raw.at) || typeof raw.mine !== 'boolean') return undefined;
  if (raw.by !== undefined && (!isObject(raw.by) || typeof raw.by.displayName !== 'string' || typeof raw.by.username !== 'string')) return undefined;
  return Object.freeze({ id: raw.id, text: raw.text, at: raw.at, mine: raw.mine, ...(raw.by === undefined ? {} : { by: Object.freeze({ username: raw.by.username, displayName: raw.by.displayName }) }) });
}
/** What the brain says, as the line to show: the summary, else the title. */
function factOf(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string' || !isObject(raw.data)) return undefined;
  const { summary, title } = raw.data;
  return Object.freeze({ id: raw.id, text: typeof summary === 'string' && summary !== '' ? summary : typeof title === 'string' ? title : '' });
}
const listOf = (one) => (json) => {
  if (!isObject(json) || !Array.isArray(json.items)) return undefined;
  const items = json.items.map(one);
  return items.includes(undefined) ? undefined : Object.freeze({ items: Object.freeze(items) });
};
const entryAnswer = (json) => (isObject(json) ? entryOf(json.entry) : undefined);
const noteAnswer = (json) => (isObject(json) ? noteOf(json.note) : undefined);

function errorFor(status, json) {
  const error = isObject(json) && isObject(json.error) ? json.error : {};
  if (status === 401) return { kind: 'signed-out', message: 'Your session has ended. Sign in again.' };
  if (status === 403) return { kind: 'forbidden', message: cleanMessage(error.message, 'Your role in this circle does not allow that.') };
  if (status === 404) {
    const what = error.message === 'no such circle' ? 'circle' : error.message === 'no such member' ? 'user' : error.message === 'no such comment' ? 'note' : 'entry';
    return { kind: 'not-found', what, message: NOT_FOUND[what] };
  }
  if (status === 409) return { kind: 'conflict', message: cleanMessage(error.message, 'That name is taken.') };
  if (status === 422) return { kind: 'invalid', message: cleanMessage(error.message, 'Please check what you typed.') };
  if (status === 429) return { kind: 'limit', message: cleanMessage(error.message, 'A limit has been reached.') };
  return { kind: 'server', message: SERVER };
}

export function createEntriesClient({ fetchFn }) {
  const send = createRequester(fetchFn);
  /** `ids` are `[kind, value]` pairs; a bad one is a not-found and nothing is sent. */
  async function call(method, ids, path, parse, body) {
    for (const [kind, value] of ids) if (typeof value !== 'string' || !shapes[kind].test(value)) return fail({ kind: 'not-found', what: kind, message: NOT_FOUND[kind] });
    return send(method, path(ids.map(([, value]) => value)), body, parse, errorFor);
  }
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const done = () => true;

  return Object.freeze({
    /** Every entry for an organiser, with who is linked; your own otherwise. */
    list: (circle) => call('GET', [['circle', circle]], ([c]) => `/api/circles/${c}/entries`, listOf(entryOf)),
    create(circle, name) {
      if (text(name) === '' || [...text(name)].length > NAME_MAX) return Promise.resolve(fail({ kind: 'invalid', message: `Enter a name of at most ${NAME_MAX} characters.` }));
      return call('POST', [['circle', circle]], ([c]) => `/api/circles/${c}/entries`, entryAnswer, { name: text(name) });
    },
    link: (circle, handle, userId) => call('PUT', [['circle', circle], ['entry', handle], ['user', userId]], ([c, h]) => `/api/circles/${c}/entries/${h}/person`, entryAnswer, { userId }),
    unlink: (circle, handle) => call('DELETE', [['circle', circle], ['entry', handle]], ([c, h]) => `/api/circles/${c}/entries/${h}/person`, entryAnswer),
    facts: (circle, handle) => call('GET', [['circle', circle], ['entry', handle]], ([c, h]) => `/api/circles/${c}/entries/${h}/facts`, listOf(factOf)),
    notes: (circle, handle) => call('GET', [['circle', circle], ['entry', handle]], ([c, h]) => `/api/circles/${c}/entries/${h}/notes`, listOf(noteOf)),
    addNote(circle, handle, words) {
      if (text(words) === '') return Promise.resolve(fail({ kind: 'invalid', message: 'Write a comment first.' }));
      if ([...text(words)].length > NOTE_MAX) return Promise.resolve(fail({ kind: 'invalid', message: 'A comment is at most 1,000 characters.' }));
      return call('POST', [['circle', circle], ['entry', handle]], ([c, h]) => `/api/circles/${c}/entries/${h}/notes`, noteAnswer, { text: text(words) });
    },
    deleteNote: (circle, handle, note) => call('DELETE', [['circle', circle], ['entry', handle], ['note', note]], ([c, h, n]) => `/api/circles/${c}/entries/${h}/notes/${n}`, done),
  });
}
