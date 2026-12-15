import { DbError, openDb } from '../../sqlite/db.js';
import { prepareUsersDatabase } from '../../users/sqlite/index.js';
import { compareEntries, entryNameKey, handleTaken, MAX_ENTRIES_PER_CIRCLE, nameTaken, noEntry, tooManyEntries, type Entry, type EntryStore } from '../entries.js';
import { circlesError, type CirclesError } from '../errors.js';
import { err, ok, type Result } from '../result.js';

export interface SqliteEntryStoreOptions {
  /** The user database's file (entries live beside the circles), or `:memory:` (the default). */
  readonly path?: string;
  /** How long to wait for another process's lock before failing. Default 5,000 ms. */
  readonly busyTimeoutMs?: number;
}

/** An entry store in the user database, which must be closed when you are done with it. */
export interface SqliteEntryStore extends EntryStore {
  close(): void;
}

interface Row {
  circle_id: string;
  handle: string;
  name: string;
  user_id: string | null;
  created_at: number;
}
const entryOf = (r: Row): Entry => ({ circleId: r.circle_id, handle: r.handle, name: r.name, ...(r.user_id === null ? {} : { userId: r.user_id }), createdAt: Number(r.created_at) });
const COLUMNS = 'circle_id, handle, name, user_id, created_at';

/**
 * The SQLite entry store. Every method does its work without awaiting and a write runs in one `BEGIN IMMEDIATE` transaction, so the name,
 * the handle and the cap are checked and kept at once, in this process and between processes. The table says the same again.
 */
export function createSqliteEntryStore(options: SqliteEntryStoreOptions = {}): SqliteEntryStore {
  const db = openDb(options);
  try {
    prepareUsersDatabase(db);
  } catch (cause) {
    db.close();
    throw cause;
  }
  const one = (circleId: string, handle: string): Row | undefined => db.get<Row>(`SELECT ${COLUMNS} FROM circle_entries WHERE circle_id = ? AND handle = ?`, circleId, handle);
  const named = (circleId: string, name: string): Row | undefined => db.get<Row>(`SELECT ${COLUMNS} FROM circle_entries WHERE circle_id = ? AND name_key = ?`, circleId, entryNameKey(name));

  function writing<T>(body: () => Result<T, CirclesError>): Result<T, CirclesError> {
    try {
      db.begin();
      try {
        const result = body();
        if (result.ok) db.commit();
        else db.rollback();
        return result;
      } catch (cause) {
        if (db.inTransaction) db.rollback();
        throw cause;
      }
    } catch (cause) {
      return err(circlesError('STORAGE_ERROR', cause instanceof DbError ? cause.message : 'the entry store could not complete the request'));
    }
  }

  return {
    create: async (entry) =>
      writing(() => {
        if (one(entry.circleId, entry.handle) !== undefined) return err(handleTaken());
        if (named(entry.circleId, entry.name) !== undefined) return err(nameTaken());
        if ((db.get<{ n: number }>('SELECT count(*) AS n FROM circle_entries WHERE circle_id = ?', entry.circleId)?.n ?? 0) >= MAX_ENTRIES_PER_CIRCLE) return err(tooManyEntries());
        db.run(`INSERT INTO circle_entries (${COLUMNS}, name_key) VALUES (?, ?, ?, ?, ?, ?)`, entry.circleId, entry.handle, entry.name, entry.userId ?? null, entry.createdAt, entryNameKey(entry.name));
        return ok(entryOf(one(entry.circleId, entry.handle) as Row));
      }),
    get: async (circleId, handle) => {
      const row = one(circleId, handle);
      return row === undefined ? undefined : entryOf(row);
    },
    findByName: async (circleId, name) => {
      const row = named(circleId, name);
      return row === undefined ? undefined : entryOf(row);
    },
    // sorted here: SQLite orders text by its bytes, and the order is the one of the memory store
    list: async (circleId) => db.all<Row>(`SELECT ${COLUMNS} FROM circle_entries WHERE circle_id = ?`, circleId).map(entryOf).sort(compareEntries),
    rename: async (circleId, handle, name) =>
      writing(() => {
        if (one(circleId, handle) === undefined) return err(noEntry());
        const holder = named(circleId, name);
        if (holder !== undefined && holder.handle !== handle) return err(nameTaken());
        db.run('UPDATE circle_entries SET name = ?, name_key = ? WHERE circle_id = ? AND handle = ?', name, entryNameKey(name), circleId, handle);
        return ok(entryOf(one(circleId, handle) as Row));
      }),
    link: async (circleId, handle, userId) =>
      writing(() => {
        db.run('UPDATE circle_entries SET user_id = ? WHERE circle_id = ? AND handle = ?', userId, circleId, handle);
        const row = one(circleId, handle);
        return row === undefined ? err(noEntry()) : ok(entryOf(row));
      }),
    handlesOf: async (circleId, userId) => db.all<{ handle: string }>('SELECT handle FROM circle_entries WHERE user_id = ? AND circle_id = ? ORDER BY handle', userId, circleId).map((r) => r.handle),
    clearUser: async (userId) => db.run('UPDATE circle_entries SET user_id = NULL WHERE user_id = ?', userId),
    removeForCircle: async (circleId) => db.run('DELETE FROM circle_entries WHERE circle_id = ?', circleId),
    close: () => db.close(),
  };
}
