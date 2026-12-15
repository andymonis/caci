import type { Authenticated, UserController, UserStore } from '../users/index.js';
import { DEFAULT_HANDLE_WORD, HANDLE_WORD_PATTERN, isEntryHandle, newEntryHandle, parseEntryName, type Entry, type EntryStore } from './entries.js';
import { isEntryNoteId, newEntryNoteId, parseEntryNote, type EntryNote, type EntryNoteStore } from './entry-notes.js';
import { circlesError, type CirclesError } from './errors.js';
import { err, ok, type Result } from './result.js';
import type { CircleStore } from './store.js';
import type { Circle, CircleRole } from './types.js';

/** An entry as an organiser sees it: with the person linked to it, when there is one and their account still exists. */
export interface EntryView {
  readonly handle: string;
  readonly name: string;
  readonly createdAt: number;
  /** Who is linked to it. Only ever given to an organiser; a member's own entries are known to be theirs. */
  readonly person?: { readonly userId: string; readonly username?: string; readonly displayName?: string };
}

/** A comment as someone who may read it sees it. */
export interface EntryNoteView {
  readonly id: string;
  readonly text: string;
  readonly at: number;
  /** Whether the person asking wrote it. */
  readonly mine: boolean;
  /** Who wrote it, for an organiser, while their account exists. */
  readonly by?: { readonly username: string; readonly displayName: string };
}

export interface EntryControllerInit {
  /** Only `resolve` is used: the session gives the person. */
  readonly users: Pick<UserController, 'resolve'>;
  /** Only `get` is used, to put names to the accounts linked. */
  readonly directory: Pick<UserStore, 'get'>;
  readonly circles: Pick<CircleStore, 'membershipOf' | 'getCircle'>;
  readonly entries: EntryStore;
  /** Where comments on entries are kept (D18). */
  readonly notes: EntryNoteStore;
  readonly clock?: () => number;
  readonly newHandle?: (word: string) => string;
}

/**
 * Entries for the people of an `individual` circle (R-030 D7, D14). Owners and managers make, rename, list and link them; a member is
 * given their own and no other. The caller comes from the session and their role from the store, on every call. Nothing here reads or
 * writes a brain.
 */
export interface EntryController {
  /** Every entry for an owner or manager, by name; for anyone else in the circle, the entries linked to them, with no person named. */
  list(token: unknown, circleId: unknown): Promise<Result<{ readonly items: readonly EntryView[] }, CirclesError>>;
  /** `{ name, word? }`: `word` is the first part of the handle (1 to 12 small letters, default `entry`). */
  create(token: unknown, circleId: unknown, input: unknown): Promise<Result<EntryView, CirclesError>>;
  /** `{ name }`. The handle and the link stay. */
  rename(token: unknown, circleId: unknown, handle: unknown, input: unknown): Promise<Result<EntryView, CirclesError>>;
  /** `{ userId }`: links the entry to a person in the circle (instead of whoever it was linked to), who from now on is shown what is about it. */
  link(token: unknown, circleId: unknown, handle: unknown, input: unknown): Promise<Result<EntryView, CirclesError>>;
  /** Links the entry to nobody: the person stops seeing what is about it at their next request. */
  unlink(token: unknown, circleId: unknown, handle: unknown): Promise<Result<EntryView, CirclesError>>;
  /**
   * The comments on an entry (D18), oldest first: all of them for an organiser, and for the person linked to it the ones they wrote (an
   * entry linked to someone else by mistake must not show one person's words to another). Nobody else is told the entry exists.
   */
  notes(token: unknown, circleId: unknown, handle: unknown): Promise<Result<{ readonly items: readonly EntryNoteView[] }, CirclesError>>;
  /** `{ text }`, 1 to 1,000 characters, by the person linked to the entry and nobody else: a comment has no answer, and nobody is told of it. */
  addNote(token: unknown, circleId: unknown, handle: unknown, input: unknown): Promise<Result<EntryNoteView, CirclesError>>;
  /** By whoever wrote it, while the entry is theirs, or an organiser. */
  deleteNote(token: unknown, circleId: unknown, handle: unknown, noteId: unknown): Promise<Result<true, CirclesError>>;
}

const HANDLE_ATTEMPTS = 5;
const STORAGE = 'the circle service could not complete the request';
const noCircle = (): CirclesError => circlesError('NOT_FOUND', 'no such circle');
const noEntry = (): CirclesError => circlesError('NOT_FOUND', 'no such entry');
const forbidden = (): CirclesError => circlesError('FORBIDDEN', 'your role in this circle does not allow that');
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function createEntryController(init: EntryControllerInit): EntryController {
  if (typeof init?.users?.resolve !== 'function' || typeof init.directory?.get !== 'function' || init.circles === undefined || init.entries === undefined || init.notes === undefined) {
    throw new TypeError('createEntryController needs a user controller (resolve), a directory (get), a circle store, an entry store and a store of comments');
  }
  const { users, directory, circles, entries, notes } = init;
  const clock = init.clock ?? Date.now;
  const makeHandle = init.newHandle ?? ((word: string) => newEntryHandle(word));
  const storage = (): CirclesError => circlesError('STORAGE_ERROR', STORAGE);

  /** Runs `body`; whatever it throws, and any storage failure, is the one fixed message. */
  async function guarded<T>(body: () => Promise<Result<T, CirclesError>>): Promise<Result<T, CirclesError>> {
    try {
      const result = await body();
      return result.ok || result.error.code !== 'STORAGE_ERROR' ? result : err(storage());
    } catch {
      return err(storage());
    }
  }

  /** The caller in the circle, or the one answer for "no such circle". */
  async function member(token: unknown, circleId: unknown): Promise<Result<{ userId: string; circle: Circle; role: CircleRole }, CirclesError>> {
    const who = await users.resolve(token);
    if (!who.ok) return err(who.error.code === 'UNAUTHENTICATED' ? circlesError('UNAUTHENTICATED', 'not signed in') : storage());
    if (typeof circleId !== 'string' || circleId === '') return err(noCircle());
    const userId = (who.value as Authenticated).user.id;
    const membership = await circles.membershipOf(circleId, userId);
    const circle = membership === undefined ? undefined : await circles.getCircle(circleId);
    return membership === undefined || circle === undefined ? err(noCircle()) : ok({ userId, circle, role: membership.role });
  }
  const organises = (role: CircleRole): boolean => role === 'owner' || role === 'manager';
  async function organiser(token: unknown, circleId: unknown): Promise<Result<{ circleId: string }, CirclesError>> {
    const m = await member(token, circleId);
    if (!m.ok) return m;
    return organises(m.value.role) ? ok({ circleId: m.value.circle.id }) : err(forbidden());
  }

  /** An entry the caller may read the comments of, and whether it is theirs. An entry that is neither theirs nor theirs to run is not there. */
  async function readable(token: unknown, circleId: unknown, handle: unknown): Promise<Result<{ userId: string; entry: Entry; organiser: boolean; own: boolean }, CirclesError>> {
    const m = await member(token, circleId);
    if (!m.ok) return m;
    const entry = isEntryHandle(handle) ? await entries.get(m.value.circle.id, handle) : undefined;
    const organiser = organises(m.value.role);
    const own = entry?.userId === m.value.userId && m.value.role !== 'observer';
    return entry === undefined || !(organiser || own) ? err(noEntry()) : ok({ userId: m.value.userId, entry, organiser, own });
  }
  async function noteView(note: EntryNote, userId: string, organiser: boolean): Promise<EntryNoteView> {
    const by = organiser && note.userId !== undefined ? await directory.get(note.userId) : undefined;
    return Object.freeze({ id: note.id, text: note.text, at: note.at, mine: note.userId === userId, ...(by === undefined ? {} : { by: Object.freeze({ username: by.username, displayName: by.displayName }) }) });
  }

  function fields(input: unknown, allowed: readonly string[]): Result<Record<string, unknown>, CirclesError> {
    if (!isObject(input)) return err(circlesError('INVALID_INPUT', 'a JSON object is required', { field: 'body' }));
    const stray = Object.keys(input).find((k) => !allowed.includes(k));
    if (stray !== undefined) return err(circlesError('INVALID_INPUT', `unknown field "${stray.slice(0, 40)}"`, { field: stray.slice(0, 40) }));
    return ok(input);
  }

  async function view(entry: Entry): Promise<EntryView> {
    const person = entry.userId === undefined ? undefined : await directory.get(entry.userId);
    return Object.freeze({
      handle: entry.handle,
      name: entry.name,
      createdAt: entry.createdAt,
      ...(entry.userId === undefined ? {} : { person: Object.freeze({ userId: entry.userId, ...(person === undefined ? {} : { username: person.username, displayName: person.displayName }) }) }),
    });
  }
  const changed = async (result: Result<Entry, CirclesError>): Promise<Result<EntryView, CirclesError>> => (result.ok ? ok(await view(result.value)) : result);

  return Object.freeze({
    list: (token: unknown, circleId: unknown) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        const all = await entries.list(m.value.circle.id);
        const items: EntryView[] = [];
        if (organises(m.value.role)) for (const e of all) items.push(await view(e));
        else if (m.value.role === 'member') for (const e of all) if (e.userId === m.value.userId) items.push(Object.freeze({ handle: e.handle, name: e.name, createdAt: e.createdAt }));
        return ok(Object.freeze({ items: Object.freeze(items) }));
      }),

    create: (token: unknown, circleId: unknown, input: unknown) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!organises(m.value.role)) return err(forbidden());
        const body = fields(input, ['name', 'word']);
        if (!body.ok) return body;
        const name = parseEntryName(body.value.name);
        if (!name.ok) return name;
        const word = body.value.word ?? DEFAULT_HANDLE_WORD;
        if (typeof word !== 'string' || !HANDLE_WORD_PATTERN.test(word)) return err(circlesError('INVALID_INPUT', 'word must be 1 to 12 small letters', { field: 'word' }));
        // in a shared circle an entry would hide nothing from anyone, and look as if it did
        if (m.value.circle.visibility === 'shared') return err(circlesError('INVALID_INPUT', 'entries are for a circle whose members see only their own: in this one every member sees everything', { field: 'circle' }));
        for (let attempt = 0; attempt < HANDLE_ATTEMPTS; attempt++) {
          const made = await entries.create({ circleId: m.value.circle.id, handle: makeHandle(word), name: name.value, createdAt: clock() });
          if (made.ok || made.error.code !== 'CONFLICT' || made.error.field !== 'handle') return changed(made);
        }
        return err(storage());
      }),

    rename: (token: unknown, circleId: unknown, handle: unknown, input: unknown) =>
      guarded(async () => {
        const m = await organiser(token, circleId);
        if (!m.ok) return m;
        const body = fields(input, ['name']);
        if (!body.ok) return body;
        const name = parseEntryName(body.value.name);
        if (!name.ok) return name;
        return isEntryHandle(handle) ? changed(await entries.rename(m.value.circleId, handle, name.value)) : err(noEntry());
      }),

    link: (token: unknown, circleId: unknown, handle: unknown, input: unknown) =>
      guarded(async () => {
        const m = await organiser(token, circleId);
        if (!m.ok) return m;
        const body = fields(input, ['userId']);
        if (!body.ok) return body;
        const { userId } = body.value;
        if (typeof userId !== 'string') return err(circlesError('INVALID_INPUT', 'userId must be the id of a person in the circle', { field: 'userId' }));
        if (!isEntryHandle(handle) || (await entries.get(m.value.circleId, handle)) === undefined) return err(noEntry());
        if ((await circles.membershipOf(m.value.circleId, userId)) === undefined) return err(circlesError('NOT_FOUND', 'no such member', { field: 'userId' }));
        return changed(await entries.link(m.value.circleId, handle, userId));
      }),

    unlink: (token: unknown, circleId: unknown, handle: unknown) =>
      guarded(async () => {
        const m = await organiser(token, circleId);
        if (!m.ok) return m;
        return isEntryHandle(handle) ? changed(await entries.link(m.value.circleId, handle, null)) : err(noEntry());
      }),

    notes: (token: unknown, circleId: unknown, handle: unknown) =>
      guarded(async () => {
        const r = await readable(token, circleId, handle);
        if (!r.ok) return r;
        const { userId, entry, organiser } = r.value;
        const items: EntryNoteView[] = [];
        for (const n of await notes.list(entry.circleId, entry.handle)) if (organiser || n.userId === userId) items.push(await noteView(n, userId, organiser));
        return ok(Object.freeze({ items: Object.freeze(items) }));
      }),

    addNote: (token: unknown, circleId: unknown, handle: unknown, input: unknown) =>
      guarded(async () => {
        const r = await readable(token, circleId, handle);
        if (!r.ok) return r;
        const { userId, entry, organiser, own } = r.value;
        if (!own) return err(circlesError('FORBIDDEN', 'only the person an entry is linked to can comment on it'));
        const body = fields(input, ['text']);
        if (!body.ok) return body;
        const text = parseEntryNote(body.value.text);
        if (!text.ok) return text;
        const added = await notes.add({ id: newEntryNoteId(), circleId: entry.circleId, handle: entry.handle, text: text.value, userId, at: clock() });
        return added.ok ? ok(await noteView(added.value, userId, organiser)) : added;
      }),

    deleteNote: (token: unknown, circleId: unknown, handle: unknown, noteId: unknown) =>
      guarded(async () => {
        const r = await readable(token, circleId, handle);
        if (!r.ok) return r;
        const { userId, entry, organiser } = r.value;
        const note = isEntryNoteId(noteId) ? (await notes.list(entry.circleId, entry.handle)).find((n) => n.id === noteId) : undefined;
        if (note === undefined || !(organiser || note.userId === userId)) return err(circlesError('NOT_FOUND', 'no such comment'));
        return (await notes.remove(entry.circleId, entry.handle, note.id)) ? ok(true as const) : err(circlesError('NOT_FOUND', 'no such comment'));
      }),
  });
}
