import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../../sqlite/db.js';
import { prepareSchema } from '../../sqlite/prepare.js';
import { USERS_APPLICATION_ID, USERS_SCHEMA_VERSION } from '../../users/sqlite/index.js';
import { USERS_MIGRATIONS } from '../../users/sqlite/schema.js';
import { runEditionStoreConformance } from '../testing/index.js';
import { createSqliteCircleStore, createSqliteEditionStore, createSqliteEntryStore, type SqliteEditionStore } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
const loader = join(here, '..', '..', 'sqlite', 'ts-loader.mjs');
const dirs: string[] = [];
const open: Array<{ close(): void }> = [];
const file = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'caci-editions-'));
  dirs.push(dir);
  return join(dir, 'users.db');
};
const keep = <T extends { close(): void }>(store: T): T => (open.push(store), store);
afterEach(() => {
  for (const s of open.splice(0)) s.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

runEditionStoreConformance(() => createSqliteEditionStore(), { describe, it }, { dispose: (store) => (store as SqliteEditionStore).close() });

const LIMITS = { maxCirclesPerUser: 20, maxMembersPerCircle: 50, maxOpenInvitationsPerCircle: 50 };
const C1 = 'c0000000000000001';
const C2 = 'c0000000000000002';
const OWNER = 'u0000000000000009';

/** A version 16 file (B5) holding an individual circle with one entry. */
const version16 = (): string => {
  const path = file();
  const db = openDb({ path });
  prepareSchema(db, { applicationId: USERS_APPLICATION_ID, migrations: USERS_MIGRATIONS.slice(0, 16), foreignCode: 'NOT_A_USERS_DATABASE' });
  db.run("INSERT INTO circles (id, name, description, visibility, created_at, updated_at) VALUES (?, 'Hydra Ride', 'Riders', 'individual', 5, 6)", C1);
  db.run("INSERT INTO circle_members (circle_id, user_id, role, joined_at) VALUES (?, ?, 'owner', 5)", C1, OWNER);
  db.run("INSERT INTO circle_entries (circle_id, handle, name, name_key, created_at) VALUES (?, 'entry_aaaaaa', 'Rider1', 'rider1', 7)", C1);
  expect(db.pragma('user_version')).toBe(16);
  db.close();
  return path;
};

describe('editions in the user database', () => {
  it('go when their circle is deleted, by whatever store deletes it, and another circle keeps its own', async () => {
    const path = file();
    const editions = keep(createSqliteEditionStore({ path }));
    const circles = keep(createSqliteCircleStore({ path }));
    for (const id of [C1, C2]) await circles.createCircle({ id, name: id, visibility: 'shared', repeats: 'yearly', createdAt: 1 }, OWNER, LIMITS);
    for (const c of [C1, C2]) expect((await editions.create({ circleId: c, label: '2028', date: '2028-06-04', createdAt: 1 })).ok).toBe(true);
    await circles.deleteCircle(C1);
    expect(await editions.list(C1)).toEqual([]);
    expect(await editions.list(C2)).toEqual([{ circleId: C2, label: '2028', date: '2028-06-04', createdAt: 1 }]);
  });

  it('are kept across close and reopen, and two connections see each other\'s work', async () => {
    const path = file();
    const a = keep(createSqliteEditionStore({ path }));
    const b = keep(createSqliteEditionStore({ path }));
    await a.create({ circleId: C1, label: '2027', createdAt: 1 });
    expect(await b.create({ circleId: C1, label: '2027', createdAt: 2 })).toMatchObject({ ok: false, error: { code: 'CONFLICT', field: 'label' } });
    await b.setDate(C1, '2027', '2027-06-06');
    expect((await a.latest(C1))?.date).toBe('2027-06-06');
    a.close();
    expect(await keep(createSqliteEditionStore({ path })).list(C1)).toEqual([{ circleId: C1, label: '2027', date: '2027-06-06', createdAt: 1 }]);
  });

  it('a version 16 file is upgraded: its circle does not repeat and is otherwise unchanged, and its entries stay (R-029 ED-01)', async () => {
    const path = version16();
    const circles = keep(createSqliteCircleStore({ path }));
    expect(await circles.getCircle(C1)).toEqual({ id: C1, name: 'Hydra Ride', description: 'Riders', visibility: 'individual', repeats: 'no', createdAt: 5, updatedAt: 6 });
    expect((await keep(createSqliteEntryStore({ path })).list(C1)).map((e) => e.name)).toEqual(['Rider1']);
    expect((await circles.updateCircle(C1, { repeats: 'weekly', weekday: 'thursday', updatedAt: 9 })).ok).toBe(true);
    const editions = keep(createSqliteEditionStore({ path }));
    expect((await editions.create({ circleId: C1, label: '2027-01-07', createdAt: 9 })).ok).toBe(true);
    const db = openDb({ path });
    expect(db.pragma('user_version')).toBe(USERS_SCHEMA_VERSION);
    expect(USERS_SCHEMA_VERSION).toBe(18);
    db.close();
  });

  it('the tables refuse what the stores never write', async () => {
    const path = file();
    keep(createSqliteCircleStore({ path }));
    const db = openDb({ path });
    db.run("INSERT INTO circles (id, name, visibility, repeats, weekday, created_at, updated_at) VALUES (?, 'W', 'shared', 'weekly', 'thursday', 1, 1)", C1);
    db.run("INSERT INTO circles (id, name, visibility, created_at, updated_at) VALUES (?, 'N', 'shared', 1, 1)", C2);
    expect(() => db.run("UPDATE circles SET repeats = 'daily' WHERE id = ?", C2)).toThrow(/CHECK/);
    expect(() => db.run("UPDATE circles SET weekday = 'monday' WHERE id = ?", C2)).toThrow(/CHECK/);
    expect(() => db.run("UPDATE circles SET weekday = NULL WHERE id = ?", C1)).toThrow(/CHECK/);
    expect(() => db.run("UPDATE circles SET weekday = 'Thursday' WHERE id = ?", C1)).toThrow(/CHECK/);
    expect(() => db.run("UPDATE circles SET repeats = 'yearly' WHERE id = ?", C1)).toThrow(/CHECK/);
    expect(() => db.run('UPDATE circles SET repeats = NULL WHERE id = ?', C2)).toThrow(/NOT NULL/);
    for (const label of ['28', '2028-6', 'June 2028', '2028-06-04T00']) expect(() => db.run('INSERT INTO circle_editions (circle_id, label, created_at) VALUES (?, ?, 1)', C1, label), label).toThrow(/CHECK/);
    expect(() => db.run("INSERT INTO circle_editions (circle_id, label, date, created_at) VALUES (?, '2028', '4 June', 1)", C1)).toThrow(/CHECK/);
    db.run("INSERT INTO circle_editions (circle_id, label, created_at) VALUES (?, '2028', 1)", C1);
    expect(() => db.run("INSERT INTO circle_editions (circle_id, label, created_at) VALUES (?, '2028', 2)", C1)).toThrow(/UNIQUE|PRIMARY/);
    db.close();
  });

  it('a process killed during the upgrade leaves the version 16 file as it was, and the next opening upgrades it', async () => {
    const path = version16();
    const child = spawn(process.execPath, ['--import', loader, join(here, 'kill-child.mjs'), path, 'migrate-hang'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const said = await new Promise<string>((resolve, reject) => {
      let out = '';
      child.stdout.on('data', (c) => {
        out += String(c);
        if (out.includes('\n')) resolve(out.trim());
      });
      child.on('error', reject);
      child.on('close', () => reject(new Error('the child ended before it was ready')));
    });
    expect(said).toBe(`ready ${USERS_SCHEMA_VERSION}`); // it really had upgraded the file inside its transaction
    child.kill('SIGKILL');
    await new Promise((r) => child.on('close', r));
    const db = openDb({ path });
    expect(db.pragma('user_version')).toBe(16);
    expect(db.all<{ name: string }>('PRAGMA table_info(circles)').map((c) => c.name)).not.toContain('repeats');
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE name = 'circle_editions'")?.n).toBe(0);
    db.close();
    expect((await keep(createSqliteCircleStore({ path })).getCircle(C1))?.repeats).toBe('no');
  }, 30_000);
});
