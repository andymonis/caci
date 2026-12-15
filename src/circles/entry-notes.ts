import { newUserId } from '../users/index.js';
import { circlesError, type CirclesError } from './errors.js';
import { err, ok, type Result } from './result.js';

// Comments on an entry (R-030 D5, D18): what a person taking part wants the organisers to know, kept beside the circle and never in its
// brain. Nobody can answer one, nobody is told of one, and nothing here can reach a model or a graph.

export interface EntryNote {
  readonly id: string;
  readonly circleId: string;
  /** The entry it is about. */
  readonly handle: string;
  readonly text: string;
  /** Who wrote it; absent once their account is gone. */
  readonly userId?: string;
  /** Milliseconds since 1970. */
  readonly at: number;
}

export const ENTRY_NOTE_MAX = 1000;
export const MAX_NOTES_PER_ENTRY = 100;
export const ENTRY_NOTE_ID_PATTERN = /^n[a-z0-9]{16}$/;
export const isEntryNoteId = (value: unknown): value is string => typeof value === 'string' && ENTRY_NOTE_ID_PATTERN.test(value);
export const newEntryNoteId = (random?: (length: number) => Uint8Array): string => `n${newUserId(random).slice(1)}`;

/** 1 to 1,000 characters once trimmed; new lines and tabs are allowed, other control characters are not. */
export function parseEntryNote(raw: unknown): Result<string, CirclesError> {
  const bad = (message: string): Result<never, CirclesError> => err(circlesError('INVALID_INPUT', message, { field: 'text' }));
  if (typeof raw !== 'string') return bad('text must be text');
  const text = raw.trim();
  if (text === '' || [...text].length > ENTRY_NOTE_MAX) return bad(`text must be 1 to ${ENTRY_NOTE_MAX} characters`);
  if (/[\p{Cs}\u{feff}]/u.test(text) || /\p{Cc}/u.test(text.replace(/[\n\t]/g, ''))) return bad('text must not contain control characters');
  return ok(text);
}

/** Oldest first, then by id: the one order every listing uses. */
export const compareNotes = (a: EntryNote, b: EntryNote): number => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const tooManyNotes = (): CirclesError => circlesError('LIMIT_REACHED', `an entry may have at most ${MAX_NOTES_PER_ENTRY} comments: delete one first`);

/** Where comments live. A store only keeps them, with the cap; who may read or write one is the controller's. Every method returns copies. */
export interface EntryNoteStore {
  /** `CONFLICT` for an id that exists; `LIMIT_REACHED` at 100 on the entry. */
  add(note: EntryNote): Promise<Result<EntryNote, CirclesError>>;
  /** The comments on one entry (at most 100), oldest first. */
  list(circleId: string, handle: string): Promise<readonly EntryNote[]>;
  /** `false` when that entry has no such comment. */
  remove(circleId: string, handle: string, id: string): Promise<boolean>;
  /** The account is gone: its comments stay, with no writer. Says how many. */
  clearUser(userId: string): Promise<number>;
  /** The circle is gone, and its comments with it. Says how many. */
  removeForCircle(circleId: string): Promise<number>;
}

const copy = (n: EntryNote): EntryNote => ({ id: n.id, circleId: n.circleId, handle: n.handle, text: n.text, ...(n.userId === undefined ? {} : { userId: n.userId }), at: n.at });

/** The reference store: everything in memory, nothing shared between two stores. */
export function createMemoryEntryNoteStore(): EntryNoteStore {
  let notes: EntryNote[] = [];
  return {
    add: async (note) => {
      if (notes.some((n) => n.id === note.id)) return err(circlesError('CONFLICT', 'that comment exists'));
      if (notes.filter((n) => n.circleId === note.circleId && n.handle === note.handle).length >= MAX_NOTES_PER_ENTRY) return err(tooManyNotes());
      notes.push(copy(note));
      return ok(copy(note));
    },
    list: async (circleId, handle) => notes.filter((n) => n.circleId === circleId && n.handle === handle).sort(compareNotes).map(copy),
    remove: async (circleId, handle, id) => {
      const before = notes.length;
      notes = notes.filter((n) => !(n.circleId === circleId && n.handle === handle && n.id === id));
      return notes.length < before;
    },
    clearUser: async (userId) => {
      const theirs = notes.filter((n) => n.userId === userId).length;
      notes = notes.map((n) => (n.userId === userId ? { id: n.id, circleId: n.circleId, handle: n.handle, text: n.text, at: n.at } : n));
      return theirs;
    },
    removeForCircle: async (circleId) => {
      const before = notes.length;
      notes = notes.filter((n) => n.circleId !== circleId);
      return before - notes.length;
    },
  };
}
