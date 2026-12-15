import { newUserId } from '../users/index.js';
import { circlesError, type CirclesError } from './errors.js';
import { err, ok, type Result } from './result.js';

// Entries (R-030 D7): a person taking part in a circle's event. What a brain holds about them points to the entry's handle, never to an
// account or a name, so an entry can be there before its person has an account, and who they are is kept in one place.

export interface Entry {
  readonly circleId: string;
  /** `entry_7k2m9x`: random, the same for as long as the circle lives, and never given to another entry in it. */
  readonly handle: string;
  /** The name organisers use in their notes. One of a kind in the circle, ignoring case. */
  readonly name: string;
  /** The account linked to it by an organiser (D14), whose person is shown what is about this entry. */
  readonly userId?: string;
  /** Milliseconds since 1970. */
  readonly createdAt: number;
}

export const ENTRY_NAME_MAX = 80;
export const MAX_ENTRIES_PER_CIRCLE = 500;
export const DEFAULT_HANDLE_WORD = 'entry';
export const HANDLE_WORD_PATTERN = /^[a-z]{1,12}$/;
export const ENTRY_HANDLE_PATTERN = /^[a-z]{1,12}_[a-z0-9]{6}$/;

export const isEntryHandle = (value: unknown): value is string => typeof value === 'string' && ENTRY_HANDLE_PATTERN.test(value);
/** A new handle: the word, then six random characters from the platform's secure source. */
export const newEntryHandle = (word: string = DEFAULT_HANDLE_WORD, random?: (length: number) => Uint8Array): string => `${word}_${newUserId(random).slice(1, 7)}`;

/** Words that say who a fact is for, so they can never be somebody's name. */
const RESERVED: readonly string[] = Object.freeze(['everyone', 'organisers', 'organizers', 'entry']);

/** What makes two names the same one: case, width and the spaces between words do not. */
export const entryNameKey = (name: string): string => name.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();

/** 1 to 80 characters once trimmed, on one line, with a letter or digit in it, and not one of the words that say who a fact is for. */
export function parseEntryName(raw: unknown, field = 'name'): Result<string, CirclesError> {
  const bad = (message: string): Result<never, CirclesError> => err(circlesError('INVALID_INPUT', message, { field }));
  if (typeof raw !== 'string') return bad(`${field} must be text`);
  const name = raw.trim().replace(/ {2,}/g, ' ');
  if (name === '' || [...name].length > ENTRY_NAME_MAX) return bad(`${field} must be 1 to ${ENTRY_NAME_MAX} characters`);
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u{feff}]/u.test(name)) return bad(`${field} must not contain control characters`);
  if (!/[\p{L}\p{N}]/u.test(name)) return bad(`${field} must have a letter or a digit in it`);
  if (RESERVED.includes(entryNameKey(name))) return bad(`${field} cannot be a word that says who a fact is for: ${RESERVED.slice(0, 2).join(', ')}`);
  return ok(name);
}

/** By name as people read it, then by handle: the one order every listing uses. */
export const compareEntries = (a: Entry, b: Entry): number => {
  const [x, y] = [entryNameKey(a.name), entryNameKey(b.name)];
  return x < y ? -1 : x > y ? 1 : a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0;
};

/**
 * Where entries live. Like the other stores it keeps records and enforces what only a store can enforce at once (a name and a handle are
 * one of a kind in a circle, and the cap); who may do what is the controller's. Every method returns copies. There is no way to remove
 * one entry, because facts may point to it: entries go with their circle.
 */
export interface EntryStore {
  /** `CONFLICT` naming the field `name` or `handle` when the circle has it already; `LIMIT_REACHED` at 500 in the circle. */
  create(entry: Entry): Promise<Result<Entry, CirclesError>>;
  get(circleId: string, handle: string): Promise<Entry | undefined>;
  /** The entry with this name, ignoring case. */
  findByName(circleId: string, name: string): Promise<Entry | undefined>;
  /** Every entry of a circle (at most 500), by name. */
  list(circleId: string): Promise<readonly Entry[]>;
  /** `NOT_FOUND` for no such entry; `CONFLICT` when another entry of the circle has the name. */
  rename(circleId: string, handle: string, name: string): Promise<Result<Entry, CirclesError>>;
  /** Links the entry to an account, or with `null` to nobody. `NOT_FOUND` for no such entry. */
  link(circleId: string, handle: string, userId: string | null): Promise<Result<Entry, CirclesError>>;
  /** The handles of this person's entries in this circle, in order; empty for none. Asked on every request that reads the brain. */
  handlesOf(circleId: string, userId: string): Promise<readonly string[]>;
  /** The account is gone: its entries stay, linked to nobody. Says how many there were. */
  clearUser(userId: string): Promise<number>;
  /** The circle is gone, and its entries with it. Says how many there were. */
  removeForCircle(circleId: string): Promise<number>;
}

const copy = (e: Entry): Entry => ({ circleId: e.circleId, handle: e.handle, name: e.name, ...(e.userId === undefined ? {} : { userId: e.userId }), createdAt: e.createdAt });
export const nameTaken = (): CirclesError => circlesError('CONFLICT', 'another entry in this circle has that name', { field: 'name' });
export const handleTaken = (): CirclesError => circlesError('CONFLICT', 'another entry in this circle has that handle', { field: 'handle' });
export const tooManyEntries = (): CirclesError => circlesError('LIMIT_REACHED', `a circle may have at most ${MAX_ENTRIES_PER_CIRCLE} entries`);
export const noEntry = (): CirclesError => circlesError('NOT_FOUND', 'no such entry');

/** The reference store: everything in memory, nothing shared between two stores. */
export function createMemoryEntryStore(): EntryStore {
  const circles = new Map<string, Map<string, Entry>>();
  const of = (circleId: string): Entry[] => [...(circles.get(circleId)?.values() ?? [])].sort(compareEntries);
  const change = (circleId: string, handle: string, next: (e: Entry) => Entry): Result<Entry, CirclesError> => {
    const entry = circles.get(circleId)?.get(handle);
    if (entry === undefined) return err(noEntry());
    const changed = next(entry);
    circles.get(circleId)?.set(handle, changed);
    return ok(copy(changed));
  };
  return {
    create: async (entry) => {
      const held = circles.get(entry.circleId) ?? new Map<string, Entry>();
      if (held.has(entry.handle)) return err(handleTaken());
      if (of(entry.circleId).some((e) => entryNameKey(e.name) === entryNameKey(entry.name))) return err(nameTaken());
      if (held.size >= MAX_ENTRIES_PER_CIRCLE) return err(tooManyEntries());
      held.set(entry.handle, copy(entry));
      circles.set(entry.circleId, held);
      return ok(copy(entry));
    },
    get: async (circleId, handle) => {
      const entry = circles.get(circleId)?.get(handle);
      return entry === undefined ? undefined : copy(entry);
    },
    findByName: async (circleId, name) => {
      const entry = of(circleId).find((e) => entryNameKey(e.name) === entryNameKey(name));
      return entry === undefined ? undefined : copy(entry);
    },
    list: async (circleId) => of(circleId).map(copy),
    rename: async (circleId, handle, name) => {
      if (circles.get(circleId)?.has(handle) === true && of(circleId).some((e) => e.handle !== handle && entryNameKey(e.name) === entryNameKey(name))) return err(nameTaken());
      return change(circleId, handle, (e) => ({ ...e, name }));
    },
    link: async (circleId, handle, userId) => change(circleId, handle, (e) => ({ circleId: e.circleId, handle: e.handle, name: e.name, ...(userId === null ? {} : { userId }), createdAt: e.createdAt })),
    handlesOf: async (circleId, userId) => of(circleId).filter((e) => e.userId === userId).map((e) => e.handle).sort(),
    clearUser: async (userId) => {
      let n = 0;
      for (const held of circles.values()) {
        for (const [handle, { userId: linked, ...rest }] of [...held]) {
          if (linked !== userId) continue;
          held.set(handle, rest);
          n++;
        }
      }
      return n;
    },
    removeForCircle: async (circleId) => {
      const n = circles.get(circleId)?.size ?? 0;
      circles.delete(circleId);
      return n;
    },
  };
}
