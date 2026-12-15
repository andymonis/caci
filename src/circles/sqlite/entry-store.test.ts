import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../../sqlite/db.js';
import { prepareSchema } from '../../sqlite/prepare.js';
import { createSqliteUserStore, USERS_APPLICATION_ID, USERS_SCHEMA_VERSION } from '../../users/sqlite/index.js';
import { USERS_MIGRATIONS } from '../../users/sqlite/schema.js';
import { runEntryNoteStoreConformance, runEntryStoreConformance } from '../testing/index.js';
import { createSqliteCircleStore, createSqliteEntryNoteStore, createSqliteEntryStore, type SqliteEntryNoteStore, type SqliteEntryStore } from './index.js';

const dirs: string[] = [];
const open: Array<{ close(): void }> = [];
const file = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'caci-entries-'));
  dirs.push(dir);
  return join(dir, 'users.db');
};
const keep = <T extends { close(): void }>(store: T): T => (open.push(store), store);
afterEach(() => {
  for (const s of open.splice(0)) s.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

runEntryStoreConformance(() => createSqliteEntryStore(), { describe, it }, { dispose: (store) => (store as SqliteEntryStore).close() });

runEntryNoteStoreConformance(() => createSqliteEntryNoteStore(), { describe, it }, { dispose: (store) => (store as SqliteEntryNoteStore).close() });

const LIMITS = { maxCirclesPerUser: 20, maxMembersPerCircle: 50, maxOpenInvitationsPerCircle: 50 };
const C1 = 'c0000000000000001';
const C2 = 'c0000000000000002';
const U1 = 'u0000000000000001';
const entry = (circleId: string, handle: string, name: string, userId?: string) => ({ circleId, handle, name, ...(userId === undefined ? {} : { userId }), createdAt: 1 });

describe('entries in the user database', () => {
  it('go when their circle is deleted, and stay without a link when the account is deleted, by whatever store deletes it (IV-07)', async () => {
    const path = file();
    const entries = keep(createSqliteEntryStore({ path }));
    const circles = keep(createSqliteCircleStore({ path }));
    const users = keep(createSqliteUserStore({ path }));
    await users.create({ id: U1, username: 'ann', displayName: 'Ann', role: 'user', passwordHash: 'h', createdAt: 1 });
    for (const id of [C1, C2]) await circles.createCircle({ id, name: id, visibility: 'individual', createdAt: 1 }, 'u0000000000000009', LIMITS);
    const notes = keep(createSqliteEntryNoteStore({ path }));
    for (const [i, c] of [C1, C2].entries()) expect((await notes.add({ id: `n000000000000000${i}`, circleId: c, handle: 'entry_aaaaaa', text: 'hello', userId: U1, at: 1 })).ok).toBe(true);
    for (const c of [C1, C2]) expect((await entries.create(entry(c, 'entry_aaaaaa', 'Ann', U1))).ok).toBe(true);
    await circles.deleteCircle(C1);
    expect(await entries.list(C1)).toEqual([]);
    expect(await notes.list(C1, 'entry_aaaaaa')).toEqual([]);
    expect(await entries.handlesOf(C2, U1)).toEqual(['entry_aaaaaa']);
    await users.delete(U1);
    expect(await entries.list(C2)).toEqual([entry(C2, 'entry_aaaaaa', 'Ann')]);
    expect(await notes.list(C2, 'entry_aaaaaa')).toEqual([{ id: 'n0000000000000001', circleId: C2, handle: 'entry_aaaaaa', text: 'hello', at: 1 }]);
  });

  it('are kept across close and reopen, and two connections see each other\'s work', async () => {
    const path = file();
    const a = keep(createSqliteEntryStore({ path }));
    const b = keep(createSqliteEntryStore({ path }));
    await a.create(entry(C1, 'entry_aaaaaa', 'Ann'));
    expect(await b.create(entry(C1, 'entry_bbbbbb', 'ANN'))).toMatchObject({ ok: false, error: { code: 'CONFLICT', field: 'name' } });
    await b.link(C1, 'entry_aaaaaa', U1);
    expect(await a.handlesOf(C1, U1)).toEqual(['entry_aaaaaa']);
    a.close();
    expect((await keep(createSqliteEntryStore({ path })).list(C1)).map((e) => e.name)).toEqual(['Ann']);
  });

  it('are added to a version 14 file without touching its circles; the table refuses what the store never writes', async () => {
    const path = file();
    const old = openDb({ path });
    prepareSchema(old, { applicationId: USERS_APPLICATION_ID, migrations: USERS_MIGRATIONS.slice(0, 14), foreignCode: 'NOT_A_USERS_DATABASE' });
    old.run("INSERT INTO circles (id, name, visibility, created_at, updated_at) VALUES (?, 'Ride', 'individual', 1, 1)", C1);
    old.close();
    const entries = keep(createSqliteEntryStore({ path }));
    expect((await entries.create(entry(C1, 'entry_aaaaaa', 'Ann'))).ok).toBe(true);
    const db = openDb({ path });
    expect(db.pragma('user_version')).toBe(USERS_SCHEMA_VERSION);
    expect(db.get<{ visibility: string }>('SELECT visibility FROM circles')?.visibility).toBe('individual');
    expect(() => db.run("INSERT INTO circle_entries (circle_id, handle, name, name_key, created_at) VALUES (?, 'ann@example', 'x', 'x', 1)", C1)).toThrow(/CHECK/);
    expect(() => db.run("INSERT INTO circle_entries (circle_id, handle, name, name_key, created_at) VALUES (?, 'entry_cccccc', 'Other', 'ann', 1)", C1)).toThrow(/UNIQUE/);
    db.close();
  });
});
