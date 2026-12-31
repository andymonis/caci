import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSqliteAdapter } from '../graph_store/adapters/sqlite/index.js';
import { write } from '../graph_store/index.js';
import { createSqliteLedgerStore } from '../ledger/sqlite/index.js';
import { exportBrain, type BrainExport } from './brain-export.js';
import { scenarioDraft } from './scenario-draft.js';
import { baseConfig } from './service.test-util.js';
import { startService, type RunningService } from './service.js';

vi.setConfig({ testTimeout: 60_000 }); // each test starts a service and takes snapshots, which is slow when the whole gate runs at once

// R-017 D11, D12: exporting one brain from the data folder, against the real service on real SQLite files over real HTTP.

const PW = 'correct horse 7 staple';
const dirs: string[] = [];
const running: RunningService[] = [];
afterEach(async () => {
  for (const s of running.splice(0)) await s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Person {
  call(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any
  id: string;
}
async function world() {
  const dir = mkdtempSync(join(tmpdir(), 'caci-export-test-'));
  dirs.push(dir);
  const service = await startService(baseConfig(dir));
  running.push(service);
  const mk = async (name: string): Promise<Person> => {
    let cookie: string | undefined;
    const call: Person['call'] = async (method, path, body) => {
      const res = await fetch(`http://127.0.0.1:${service.port}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie === undefined ? {} : { cookie }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const set = res.headers.get('set-cookie');
      if (set !== null) cookie = /Max-Age=0/.test(set) ? undefined : set.split(';')[0];
      const t = await res.text();
      return { status: res.status, json: t === '' ? undefined : JSON.parse(t) };
    };
    const r = await call('POST', '/api/register', { username: name, displayName: `Display ${name}`, password: PW, email: `${name}@example.test` });
    await call('POST', '/api/login', { username: name, password: PW });
    return { call, id: r.json.user.id as string };
  };
  const p = { root: await mk('root'), ann: await mk('ann'), bob: await mk('bob'), cat: await mk('cat') };
  const circle = (await p.ann.call('POST', '/api/circles', { name: 'Club', visibility: 'shared' })).json.circle.id as string;
  for (const [who, role] of [[p.bob, 'member'], [p.cat, 'observer']] as const) {
    await p.ann.call('POST', `/api/circles/${circle}/invitations`, { username: who === p.bob ? 'bob' : 'cat', role });
    const inv = (await who.call('GET', '/api/invitations')).json.items[0].id as string;
    await who.call('POST', `/api/invitations/${inv}/accept`);
  }
  const send = async (who: Person, text: string, circleId?: string) => {
    const made = await who.call('POST', '/api/capture/propose', { text, ...(circleId === undefined ? {} : { scope: { kind: 'circle', circleId } }) });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    expect((await who.call('POST', `/api/capture/proposals/${made.json.proposal.id}/approve`)).status).toBe(200);
  };
  return { dir, service, p, circle, send };
}
const doc = async (dir: string, target: Parameters<typeof exportBrain>[0]['target']): Promise<BrainExport> => {
  const r = await exportBrain({ dataDir: dir, target, now: () => 1_700_000_000_000 });
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r.value;
};
const hashes = (dir: string): Record<string, string> => Object.fromEntries(readdirSync(dir).sort().map((f) => [f, `${statSync(join(dir, f)).size}:${createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')}`]));
/** Runs `body` with a temporary folder of its own, so that what it leaves there is not mixed with other tests running at the same time. */
async function inOwnTemp(body: (left: () => string[]) => Promise<void>): Promise<void> {
  const own = mkdtempSync(join(tmpdir(), 'caci-export-test-'));
  const before = process.env.TMPDIR;
  process.env.TMPDIR = own;
  try {
    expect(tmpdir()).toBe(own);
    await body(() => readdirSync(own));
  } finally {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    rmSync(own, { recursive: true, force: true });
  }
}

describe('exporting a person\'s own brain', () => {
  it('holds the facts, categories, links and the change log with the words typed and who entered them', async () => {
    const w = await world();
    await w.send(w.p.ann, 'Mum takes 2 x Tablet A a day for her blood pressure.');
    await w.send(w.p.ann, 'Mum now takes tablet day blood morning.'); // replaces the first
    const d = await doc(w.dir, { kind: 'user', username: 'ann' });
    expect(d).toMatchObject({ format: 'caci-brain-export', version: 1, exportedAt: 1_700_000_000_000, brain: { kind: 'personal', name: 'ann' } });
    // the export holds everything, the replaced fact too, as an earlier version (R-027 D10)
    expect(d.counts).toMatchObject({ facts: 2, inputs: 2 });
    expect(d.facts).toHaveLength(2);
    const now = d.facts.find((f) => (f as { title?: string }).title?.includes('Mum now takes'));
    expect(now).toMatchObject({ categories: [{ id: expect.any(String), weight: expect.any(Number) }] });
    expect(d.facts.filter((f) => f.superseded !== undefined)).toEqual([expect.objectContaining({ title: expect.stringContaining('2 x Tablet A'), superseded: { by: now?.id, at: expect.any(Number) } })]);
    expect(d.categories.length).toBeGreaterThan(0);
    expect(d.counts.links).toBe(d.facts.reduce((n, f) => n + f.categories.length, 0));
    expect(d.ledger.filter((e) => e.kind === 'input').map((e) => e.text)).toEqual(['Mum now takes tablet day blood morning.', 'Mum takes 2 x Tablet A a day for her blood pressure.']);
    expect(d.ledger.some((e) => e.action === 'superseded' && e.kind === 'item' && (e.summary ?? '').includes('2 x Tablet A'))).toBe(true);
    expect(d.ledger.every((e) => e.by === 'ann')).toBe(true);
    expect(d.ledger.filter((e) => e.kind === 'input').every((e) => !('subject' in e))).toBe(true);
  });

  it('is found by username in any case and never holds a password, hash, session, email or user id', async () => {
    const w = await world();
    await w.send(w.p.ann, 'Dentist appointment on Friday morning');
    const d = await doc(w.dir, { kind: 'user', username: 'ANN' });
    const json = JSON.stringify(d);
    for (const leak of [PW, 'scrypt$', 'passwordHash', 'password_hash', '@example.test', w.p.ann.id, w.p.bob.id, 'user-u', 'circle-c', 'caci_session', 'sessions']) expect(json, leak).not.toContain(leak);
    expect(Object.keys(d).sort()).toEqual(['brain', 'categories', 'counts', 'exportedAt', 'facts', 'format', 'ledger', 'version']);
  });

  it('another person\'s brain with the same words never mixes in', async () => {
    const w = await world();
    await w.send(w.p.ann, 'Dentist appointment on Friday morning ANN-ONLY');
    await w.send(w.p.bob, 'Dentist appointment on Friday morning BOB-ONLY');
    const a = JSON.stringify(await doc(w.dir, { kind: 'user', username: 'ann' }));
    const b = JSON.stringify(await doc(w.dir, { kind: 'user', username: 'bob' }));
    expect(a).toContain('ANN-ONLY');
    expect(a).not.toContain('BOB-ONLY');
    expect(b).toContain('BOB-ONLY');
    expect(b).not.toContain('ANN-ONLY');
  });
});

describe('exporting a circle\'s brain', () => {
  it('holds the circle\'s facts with their authors as usernames and the words each member typed, and nothing personal', async () => {
    const w = await world();
    await w.send(w.p.ann, 'Dentist appointment on Friday morning PERSONAL-ANN');
    await w.send(w.p.bob, 'Bin collection moved to Thursday CIRCLE-BOB', w.circle);
    await w.send(w.p.ann, 'Club meets on Monday evening CIRCLE-ANN', w.circle);
    const d = await doc(w.dir, { kind: 'circle', circleId: w.circle });
    expect(d.brain).toEqual({ kind: 'circle', name: 'Club', circleId: w.circle, visibility: 'shared' });
    for (const none of ['people', 'comments']) expect(d.counts).not.toHaveProperty(none);
    expect(d).not.toHaveProperty('people');
    expect(d.facts.map((f) => f.author).sort()).toEqual(['ann', 'bob']);
    expect(d.facts.every((f) => typeof f.at === 'number')).toBe(true);
    expect(d.ledger.filter((e) => e.kind === 'input').map((e) => [e.by, e.text]).sort()).toEqual([['ann', 'Club meets on Monday evening CIRCLE-ANN'], ['bob', 'Bin collection moved to Thursday CIRCLE-BOB']]);
    expect(JSON.stringify(d)).not.toContain('PERSONAL-ANN');
    expect(JSON.stringify(await doc(w.dir, { kind: 'user', username: 'ann' }))).not.toContain('CIRCLE-');
  });

  it('after an account is deleted the circle keeps what the person added, without a name, and their own brain is no longer found', async () => {
    const w = await world();
    await w.send(w.p.bob, 'Bin collection moved to Thursday CIRCLE-BOB', w.circle);
    await w.send(w.p.bob, 'Dentist appointment BOB-PERSONAL');
    expect((await w.p.bob.call('DELETE', '/api/me', { password: PW })).status).toBe(204);
    const d = await doc(w.dir, { kind: 'circle', circleId: w.circle });
    expect(d.facts).toHaveLength(1);
    expect(d.facts[0]?.author).toBeUndefined();
    expect(d.ledger.every((e) => e.by === undefined)).toBe(true);
    const gone = await exportBrain({ dataDir: w.dir, target: { kind: 'user', username: 'bob' } });
    expect(gone).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('of a circle whose members see only their own entries says who each fact is for, and holds the people taking part with their comments (R-030)', async () => {
    const w = await world();
    const ride = (await w.p.ann.call('POST', '/api/circles', { name: 'Ride' })).json.circle.id as string; // individual, as it is when not said
    await w.p.ann.call('POST', `/api/circles/${ride}/invitations`, { username: 'bob', role: 'member' });
    await w.p.bob.call('POST', `/api/invitations/${(await w.p.bob.call('GET', '/api/invitations')).json.items[0].id as string}/accept`);
    const entry = async (name: string): Promise<string> => (await w.p.ann.call('POST', `/api/circles/${ride}/entries`, { name })).json.entry.handle as string;
    const [one, two] = [await entry('Rider1'), await entry('Rider2')];
    expect((await w.p.ann.call('PUT', `/api/circles/${ride}/entries/${one}/person`, { userId: w.p.bob.id })).status).toBe(200);
    expect((await w.p.bob.call('POST', `/api/circles/${ride}/entries/${one}/notes`, { text: 'COMMENT-BOB I have paid' })).status).toBe(201);
    await w.send(w.p.ann, 'Rider1 has paid for the ride', ride);

    const r = await exportBrain({ dataDir: w.dir, target: { kind: 'circle', circleId: ride } });
    if (!r.ok) throw new Error(r.message);
    const d = r.value;
    expect(d.brain).toMatchObject({ name: 'Ride', visibility: 'individual' });
    expect(d.people).toEqual([
      { handle: one, name: 'Rider1', username: 'bob', createdAt: expect.any(Number), comments: [{ at: expect.any(Number), text: 'COMMENT-BOB I have paid', by: 'bob' }] },
      { handle: two, name: 'Rider2', createdAt: expect.any(Number), comments: [] },
    ]);
    expect(d.counts).toMatchObject({ people: 2, comments: 1 });
    expect(d.facts.length).toBeGreaterThan(0);
    expect(d.facts.every((f) => ['everyone', 'entry', 'organisers'].includes(f.audience ?? ''))).toBe(true);
    expect(d.facts.filter((f) => f.audience === 'entry').map((f) => f.entry)).toContain(one);
    // ids of accounts are in no part of it, and the comment is in no other document: not another circle's, the writer's own, or a scenario made from this one
    for (const id of [w.p.ann.id, w.p.bob.id]) expect(JSON.stringify(d)).not.toContain(id);
    for (const other of [await doc(w.dir, { kind: 'circle', circleId: w.circle }), await doc(w.dir, { kind: 'user', username: 'bob' }), scenarioDraft(d)]) expect(JSON.stringify(other)).not.toContain('COMMENT-BOB');

    // the writer's account goes: the entry and the comment stay, with nobody's name (IV-07)
    expect((await w.p.bob.call('DELETE', '/api/me', { password: PW })).status).toBe(204);
    const after = await doc(w.dir, { kind: 'circle', circleId: ride });
    expect(after.people?.[0]).toEqual({ handle: one, name: 'Rider1', createdAt: expect.any(Number), comments: [{ at: expect.any(Number), text: 'COMMENT-BOB I have paid' }] });
  });

  it('says what kind of thing each fact is, and which are still open (R-031 TY-10)', async () => {
    const w = await world();
    for (const text of ['Toilets need to be resolved.', 'Please pay the £40 water bill.', 'Omar has paid his subs.', 'Parking is on grass.']) await w.send(w.p.ann, text);
    const d = await doc(w.dir, { kind: 'user', username: 'ann' });
    const said = Object.fromEntries(d.facts.map((f) => [f.summary, [f.type, f.open]]));
    expect(said).toEqual({ 'Toilets need to be resolved.': ['task', true], 'Please pay the £40 water bill.': ['payment', true], 'Omar has paid his subs.': ['payment', undefined], 'Parking is on grass.': ['note', undefined] });
  });

  it('says which facts were closed, and when (R-031 TY-10)', async () => {
    const w = await world();
    await w.send(w.p.ann, 'Toilets need to be resolved.');
    const id = (await doc(w.dir, { kind: 'user', username: 'ann' })).facts[0]?.id;
    expect((await w.p.ann.call('POST', '/api/facts/resolve', { id, verb: 'done' })).status).toBe(200);
    const d = await doc(w.dir, { kind: 'user', username: 'ann' });
    expect(d.facts[0]).toMatchObject({ type: 'task', closed: { at: expect.any(Number) } });
    expect(d.facts[0]).not.toHaveProperty('open');
    expect(d.ledger[0]).toMatchObject({ action: 'closed', subject: id });
  });

  it('of a circle that repeats holds how, its editions with their dates, and each fact\'s level (R-029)', async () => {
    const w = await world();
    const made = await w.p.ann.call('POST', '/api/circles', { name: 'Hydra', visibility: 'shared', repeats: 'yearly', firstEdition: '2027', firstDate: '2027-06-06' });
    expect(made.status).toBe(201);
    const hydra = made.json.circle.id as string;
    await w.send(w.p.ann, 'Rider1 has entered the Hydra Ride.', hydra);
    await w.send(w.p.ann, 'The start is usually at 9am from Riverside Park.', hydra);
    const d = await doc(w.dir, { kind: 'circle', circleId: hydra });
    expect(d.brain).toMatchObject({ name: 'Hydra', repeats: 'yearly' });
    expect(d.editions).toEqual([{ label: '2027', date: '2027-06-06' }]);
    const entered = d.facts.find((f) => f.summary?.includes('Rider1'));
    const start = d.facts.find((f) => f.summary?.includes('9am'));
    expect(entered).toMatchObject({ edition: '2027' });
    expect(start).toMatchObject({ standing: true });
    expect(start).not.toHaveProperty('edition');
    // a brain that does not repeat says nothing of it
    const plain = await doc(w.dir, { kind: 'circle', circleId: w.circle });
    expect(plain.brain).not.toHaveProperty('repeats');
    expect(plain).not.toHaveProperty('editions');
    expect(plain.facts.every((f) => f.edition === undefined && f.standing === undefined)).toBe(true);
  });

  it('a deleted circle is no longer found, and its words are in no later export', async () => {
    const w = await world();
    await w.send(w.p.bob, 'Bin collection moved to Thursday CIRCLE-WORDS', w.circle);
    expect((await w.p.ann.call('DELETE', `/api/circles/${w.circle}`)).status).toBe(204);
    expect(await exportBrain({ dataDir: w.dir, target: { kind: 'circle', circleId: w.circle } })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(JSON.stringify(await doc(w.dir, { kind: 'user', username: 'bob' }))).not.toContain('CIRCLE-WORDS');
  });
});

describe('what it refuses and what it leaves alone', () => {
  it('a missing user or circle is a clear refusal that creates nothing', async () => {
    const w = await world();
    const before = hashes(w.dir);
    expect(await exportBrain({ dataDir: w.dir, target: { kind: 'user', username: 'nobody' } })).toEqual({ ok: false, code: 'NOT_FOUND', message: 'there is no such user' });
    expect(await exportBrain({ dataDir: w.dir, target: { kind: 'circle', circleId: 'c0000000000000999' } })).toEqual({ ok: false, code: 'NOT_FOUND', message: 'there is no such circle' });
    expect(await exportBrain({ dataDir: w.dir, target: { kind: 'user', username: '../etc/passwd' } })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(Object.keys(hashes(w.dir))).toEqual(Object.keys(before)); // no new file beside the databases
  });

  it('a data folder with no databases is refused and nothing is created', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'caci-export-test-'));
    dirs.push(empty);
    const r = await exportBrain({ dataDir: empty, target: { kind: 'user', username: 'ann' } });
    expect(r).toMatchObject({ ok: false, code: 'MISSING_DATABASE' });
    expect(readdirSync(empty)).toEqual([]);
    expect(await exportBrain({ dataDir: join(empty, 'nowhere'), target: { kind: 'user', username: 'ann' } })).toMatchObject({ ok: false, code: 'MISSING_DATABASE' });
  });

  it('the live files are never changed, and no temporary folder is left, whether it works or refuses', async () => {
    const w = await world();
    await w.send(w.p.ann, 'Dentist appointment on Friday morning');
    await w.service.close();
    running.splice(0);
    const files = hashes(w.dir);
    await inOwnTemp(async (left) => {
      await doc(w.dir, { kind: 'user', username: 'ann' });
      await exportBrain({ dataDir: w.dir, target: { kind: 'user', username: 'nobody' } });
      await exportBrain({ dataDir: w.dir, target: { kind: 'circle', circleId: w.circle } });
      expect(left()).toEqual([]);
    });
    expect(hashes(w.dir)).toEqual(files);
  });

  it('works while the service is running and holds only what had happened by then', async () => {
    const w = await world();
    await w.send(w.p.ann, 'Dentist appointment on Friday morning BEFORE');
    const before = await doc(w.dir, { kind: 'user', username: 'ann' });
    await w.send(w.p.ann, 'Garden fence needs painting AFTER');
    const after = await doc(w.dir, { kind: 'user', username: 'ann' });
    expect(JSON.stringify(before)).not.toContain('AFTER');
    expect(before.counts.facts).toBe(1);
    expect(after.counts.facts).toBe(2);
    expect((await w.p.ann.call('GET', '/api/me')).status).toBe(200); // the service is still fine
  });
});

describe('big and odd brains', () => {
  it('more than a page of facts and entries all come out, in a stable order, with odd ids and text kept exactly', async () => {
    const w = await world();
    await w.service.close();
    running.splice(0);
    const graphs = createSqliteAdapter({ path: join(w.dir, 'graphs.db') });
    const ledger = createSqliteLedgerStore({ path: join(w.dir, 'users.db') });
    const lone = `x${String.fromCharCode(0xd800)}y`;
    const userGraph = `user-${w.p.ann.id}`;
    for (let start = 0; start < 450; start += 150) {
      const ops: unknown[] = [];
      for (let i = start; i < start + 150; i++) ops.push({ op: 'upsertNode', partition: 'item', id: `item ${i} / ${i % 2 === 0 ? 'a?b&c#d' : '😀'}`, data: { title: `Fact ${i}`, summary: i === 7 ? lone : `s${i}`, key: `k${i}` } });
      if (start === 0) ops.push({ op: 'upsertNode', partition: 'category', id: 'cat <b>', data: { name: 'Name 😀' } }, { op: 'link', item: 'item 0 / a?b&c#d', category: 'cat <b>', weight: 0.5 });
      const r = await write(graphs, { version: 1, kind: 'mutation', graphId: userGraph, ops } as never);
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    await graphs.close();
    const entries = Array.from({ length: 250 }, (_, i) => ({ id: `lbig${String(i).padStart(12, '0')}`, at: 1000 + i, scope: { kind: 'personal' as const, userId: w.p.ann.id }, actor: w.p.ann.id, action: 'added' as const, kind: 'input' as const, subject: `prop-${i}`, text: i === 3 ? `typed ${lone}` : `words ${i}`, proposalId: `prop-${i}` }));
    expect((await ledger.append(entries)).ok).toBe(true);
    ledger.close();
    const d = await doc(w.dir, { kind: 'user', username: 'ann' });
    expect(d.counts).toMatchObject({ facts: 450, categories: 1, links: 1, entries: 250, inputs: 250 });
    expect(d.facts.find((f) => f.id === 'item 0 / a?b&c#d')?.categories).toEqual([{ id: 'cat <b>', weight: 0.5 }]);
    expect(d.facts.find((f) => f.title === 'Fact 7')?.summary).toBe(lone);
    expect(d.categories).toEqual([{ id: 'cat <b>', name: 'Name 😀' }]);
    expect(d.ledger.map((e) => e.at)).toEqual([...d.ledger.map((e) => e.at)].sort((a, b) => b - a)); // newest first
    expect(d.ledger.find((e) => e.text === `typed ${lone}`)).toBeDefined();
    expect(new Set(d.facts.map((f) => f.id)).size).toBe(450);
  }, 60_000);
});

describe('the two copies of isCurrentFact (R-027 D10)', () => {
  it('sharing\'s copy agrees with the application\'s', async () => {
    const app = await import('../app/index.js');
    const sharing = await import('../sharing/index.js');
    for (const data of [undefined, {}, { state: 'superseded' }, { state: 'current' }, { state: null }, { title: 'x', state: 'superseded' }]) {
      expect(sharing.isCurrentFact(data as never), JSON.stringify(data)).toBe(app.isCurrentFact(data as never));
    }
  });
});
