import { DbError, openDb } from '../../sqlite/db.js';
import { prepareUsersDatabase } from '../../users/sqlite/index.js';
import { compareNotes, MAX_NOTES_PER_ENTRY, tooManyNotes, type EntryNote, type EntryNoteStore } from '../entry-notes.js';
import { circlesError } from '../errors.js';
import { err, ok } from '../result.js';
import type { SqliteEntryStoreOptions } from './entry-store.js';

/** A store of comments in the user database, which must be closed when you are done with it. */
export interface SqliteEntryNoteStore extends EntryNoteStore {
  close(): void;
}

interface Row {
  id: string;
  circle_id: string;
  handle: string;
  text: string;
  user_id: string | null;
  at: number;
}
const noteOf = (r: Row): EntryNote => ({ id: r.id, circleId: r.circle_id, handle: r.handle, text: r.text, ...(r.user_id === null ? {} : { userId: r.user_id }), at: Number(r.at) });

/** The SQLite store of comments: no awaiting inside a method, and the cap is checked in the transaction that adds. */
export function createSqliteEntryNoteStore(options: SqliteEntryStoreOptions = {}): SqliteEntryNoteStore {
  const db = openDb(options);
  try {
    prepareUsersDatabase(db);
  } catch (cause) {
    db.close();
    throw cause;
  }
  const of = (circleId: string, handle: string): EntryNote[] => db.all<Row>('SELECT id, circle_id, handle, text, user_id, at FROM circle_entry_notes WHERE circle_id = ? AND handle = ?', circleId, handle).map(noteOf).sort(compareNotes);
  return {
    add: async (note) => {
      try {
        db.begin();
        try {
          const taken = db.get('SELECT 1 AS x FROM circle_entry_notes WHERE id = ?', note.id) !== undefined;
          if (taken || of(note.circleId, note.handle).length >= MAX_NOTES_PER_ENTRY) {
            db.rollback();
            return err(taken ? circlesError('CONFLICT', 'that comment exists') : tooManyNotes());
          }
          db.run('INSERT INTO circle_entry_notes (id, circle_id, handle, text, user_id, at) VALUES (?, ?, ?, ?, ?, ?)', note.id, note.circleId, note.handle, note.text, note.userId ?? null, note.at);
          db.commit();
        } catch (cause) {
          if (db.inTransaction) db.rollback();
          throw cause;
        }
        return ok({ ...note });
      } catch (cause) {
        return err(circlesError('STORAGE_ERROR', cause instanceof DbError ? cause.message : 'the comment could not be kept'));
      }
    },
    list: async (circleId, handle) => of(circleId, handle),
    remove: async (circleId, handle, id) => db.run('DELETE FROM circle_entry_notes WHERE circle_id = ? AND handle = ? AND id = ?', circleId, handle, id) > 0,
    clearUser: async (userId) => db.run('UPDATE circle_entry_notes SET user_id = NULL WHERE user_id = ?', userId),
    removeForCircle: async (circleId) => db.run('DELETE FROM circle_entry_notes WHERE circle_id = ?', circleId),
    close: () => db.close(),
  };
}
