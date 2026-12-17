import { DbError, openDb } from '../../sqlite/db.js';
import { prepareUsersDatabase } from '../../users/sqlite/index.js';
import { compareEditions, labelTaken, MAX_EDITIONS_PER_CIRCLE, noEdition, tooManyEditions, type Edition, type EditionStore } from '../editions.js';
import { circlesError, type CirclesError } from '../errors.js';
import { err, ok, type Result } from '../result.js';

export interface SqliteEditionStoreOptions {
  /** The user database's file (editions live beside the circles), or `:memory:` (the default). */
  readonly path?: string;
  /** How long to wait for another process's lock before failing. Default 5,000 ms. */
  readonly busyTimeoutMs?: number;
}

/** An edition store in the user database, which must be closed when you are done with it. */
export interface SqliteEditionStore extends EditionStore {
  close(): void;
}

interface Row {
  circle_id: string;
  label: string;
  date: string | null;
  created_at: number;
}
const editionOf = (r: Row): Edition => ({ circleId: r.circle_id, label: r.label, ...(r.date === null ? {} : { date: r.date }), createdAt: Number(r.created_at) });
const COLUMNS = 'circle_id, label, date, created_at';

/**
 * The SQLite edition store (R-029 D15). A write runs in one `BEGIN IMMEDIATE` transaction, so the label and the cap are checked and kept
 * at once, in this process and between processes. The table says the same again.
 */
export function createSqliteEditionStore(options: SqliteEditionStoreOptions = {}): SqliteEditionStore {
  const db = openDb(options);
  try {
    prepareUsersDatabase(db);
  } catch (cause) {
    db.close();
    throw cause;
  }
  const one = (circleId: string, label: string): Row | undefined => db.get<Row>(`SELECT ${COLUMNS} FROM circle_editions WHERE circle_id = ? AND label = ?`, circleId, label);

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
      return err(circlesError('STORAGE_ERROR', cause instanceof DbError ? cause.message : 'the edition store could not complete the request'));
    }
  }

  return {
    create: async (edition) =>
      writing(() => {
        if (one(edition.circleId, edition.label) !== undefined) return err(labelTaken());
        if ((db.get<{ n: number }>('SELECT count(*) AS n FROM circle_editions WHERE circle_id = ?', edition.circleId)?.n ?? 0) >= MAX_EDITIONS_PER_CIRCLE) return err(tooManyEditions());
        db.run(`INSERT INTO circle_editions (${COLUMNS}) VALUES (?, ?, ?, ?)`, edition.circleId, edition.label, edition.date ?? null, edition.createdAt);
        return ok(editionOf(one(edition.circleId, edition.label) as Row));
      }),
    get: async (circleId, label) => {
      const row = one(circleId, label);
      return row === undefined ? undefined : editionOf(row);
    },
    // sorted here too, so the order is the memory store's whatever SQLite does
    list: async (circleId) => db.all<Row>(`SELECT ${COLUMNS} FROM circle_editions WHERE circle_id = ?`, circleId).map(editionOf).sort(compareEditions),
    latest: async (circleId) => {
      const row = db.get<Row>(`SELECT ${COLUMNS} FROM circle_editions WHERE circle_id = ? ORDER BY label DESC LIMIT 1`, circleId);
      return row === undefined ? undefined : editionOf(row);
    },
    setDate: async (circleId, label, date) =>
      writing(() => {
        db.run('UPDATE circle_editions SET date = ? WHERE circle_id = ? AND label = ?', date, circleId, label);
        const row = one(circleId, label);
        return row === undefined ? err(noEdition()) : ok(editionOf(row));
      }),
    removeForCircle: async (circleId) => db.run('DELETE FROM circle_editions WHERE circle_id = ?', circleId),
    close: () => db.close(),
  };
}
