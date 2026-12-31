import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as api from '../api/index.js';
import type { Route } from '../api/index.js';
import { openDb } from '../sqlite/db.js';
import { baseConfig } from './service.test-util.js';
import { startService, type RunningService } from './service.js';

// R-030 IV-AC-01, 03 and 07 on the real service: SQLite files, HTTP and MCP. One rider's name, account, category, facts and comment all
// hold a marker word. Every way there is to read anything is tried as another rider, an observer, a manager and the owner. The list of
// ways is taken from the code (the route factories and the tools the service offers), so a new one with no case here fails the test.

const PW = 'correct horse battery staple';
const MARK = 'zzquince';
const NOW = Date.UTC(2028, 4, 29, 12);
const folder = mkdtempSync(join(tmpdir(), 'caci-individual-e2e-'));
let service: RunningService | undefined;
let w: World;

interface Reply {
  readonly status: number;
  readonly text: string;
  readonly json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
type Who = 'bob' | 'mo' | 'eve' | 'ann' | 'quin';
interface World {
  readonly ask: (who: Who | 'root', method: string, path: string, body?: unknown) => Promise<Reply>;
  readonly tool: (who: Who, name: string, args: object) => Promise<string>;
  readonly tools: (who: Who) => Promise<string[]>;
  readonly id: string;
  readonly users: Readonly<Record<string, string>>;
  readonly mine: string;
  readonly theirs: string;
  /** Facts of the circle by what they are about, as the owner sees them. */
  readonly fact: { readonly all: string; readonly mine: string; readonly theirs: string };
  readonly theirCategory: string;
  readonly proposal: string;
}

/** ann owns the ride and mo manages it; bob is Rider1 and quin is the rider with the marker; eve observes; root, the administrator, is outside. */
beforeAll(async () => {
  service = await startService({ ...baseConfig(folder), agentAccess: true, joinLinks: true }, { clock: () => NOW });
  const { port } = service;
  const cookies: Record<string, string> = {};
  const ask: World['ask'] = async (who, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookies[who] === undefined ? {} : { cookie: cookies[who] as string }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const set = res.headers.get('set-cookie');
    if (set !== null) cookies[who] = set.split(';')[0] as string;
    const text = await res.text();
    return { status: res.status, text, json: text.startsWith('{') ? JSON.parse(text) : undefined };
  };
  const good = async (p: Promise<Reply>, status = 200): Promise<any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await p;
    if (r.status !== status) throw new Error(`expected ${status}, got ${r.status}: ${r.text}`);
    return r.json;
  };
  const users: Record<string, string> = {};
  for (const [who, username, displayName] of [['root', 'root', 'Root'], ['ann', 'ann', 'Ann Owner'], ['mo', 'mo-manager', 'Mo Manager'], ['bob', 'bob', 'Bob'], ['quin', MARK, `${MARK} Person`], ['eve', 'eve', 'Eve']] as const) {
    await good(ask(who, 'POST', '/api/register', { username, displayName, password: PW }), 201);
    users[who] = (await good(ask(who, 'POST', '/api/login', { username, password: PW }))).user.id;
  }
  const id = (await good(ask('ann', 'POST', '/api/circles', { name: 'Ride', visibility: 'individual' }), 201)).circle.id as string;
  for (const [who, username, role] of [['mo', 'mo-manager', 'manager'], ['bob', 'bob', 'member'], ['quin', MARK, 'member'], ['eve', 'eve', 'observer']] as const) {
    await good(ask('ann', 'POST', `/api/circles/${id}/invitations`, { username, role }), 202);
    const inv = (await good(ask(who, 'GET', '/api/invitations'))).items[0].id as string;
    await good(ask(who, 'POST', `/api/invitations/${inv}/accept`));
  }
  await good(ask('ann', 'POST', `/api/circles/${id}/invitations`, { username: `${MARK}-guest`, role: 'member' }), 202); // one still open
  await good(ask('ann', 'POST', `/api/circles/${id}/join-links`, { label: `${MARK} link`, role: 'member' }), 201);
  const entries = `/api/circles/${id}/entries`;
  const entry = async (name: string, who: string): Promise<string> => {
    const { handle } = (await good(ask('ann', 'POST', entries, { name }), 201)).entry;
    await good(ask('ann', 'PUT', `${entries}/${handle}/person`, { userId: users[who] }));
    return handle as string;
  };
  const mine = await entry('Rider1', 'bob');
  const theirs = await entry(`Rider2${MARK}`, 'quin');
  const scope = { kind: 'circle', circleId: id };
  const file = async (text: string): Promise<void> => {
    const p = (await good(ask('ann', 'POST', '/api/capture/propose', { text, scope }), 201)).proposal;
    await good(ask('ann', 'POST', `/api/capture/proposals/${p.id}/approve`));
  };
  await file('Helmets are needed on 4 June 2028.');
  await file('Rider1 has entered for 4 June 2028.');
  await file(`Rider2${MARK} has entered for 4 June 2028.`);
  await file(`Rider2${MARK} has paid.`);
  await good(ask('quin', 'POST', `${entries}/${theirs}/notes`, { text: `A comment ${MARK}` }), 201);
  await good(ask('bob', 'POST', `${entries}/${mine}/notes`, { text: 'My own comment' }), 201);
  const proposal = (await good(ask('ann', 'POST', '/api/capture/propose', { text: `Rider2${MARK} has withdrawn.`, scope }), 201)).proposal.id as string;

  const listed = (await good(ask('ann', 'GET', `/api/brain/categories?scope=circle:${id}`))).items as Array<{ id: string }>;
  const facts: Array<{ id: string; data: { summary: string; audience: string } }> = [];
  for (const c of listed) facts.push(...(await good(ask('ann', 'GET', `/api/brain/category?scope=circle:${id}&id=${encodeURIComponent(c.id)}`))).items);
  const find = (start: string): string => (facts.find((f) => f.data.summary.startsWith(start)) as { id: string }).id;
  const theirCategory = (listed.find((c) => c.id.includes(MARK)) as { id: string }).id;

  const bearer: Record<string, string> = {};
  for (const who of ['bob', 'mo', 'eve', 'ann'] as const) bearer[who] = (await good(ask(who, 'POST', '/api/me/agent-tokens', { name: 'test', scopes: ['personal', `circle:${id}`], checks: true, resolve: true }), 201)).token;
  const rpc = async (who: Who, method: string, params?: object): Promise<string> => (await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer[who] as string}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params === undefined ? {} : { params }) }) })).text();
  w = {
    ask, id, users, mine, theirs, proposal, theirCategory,
    fact: { all: find('Helmets'), mine: find('Rider1'), theirs: find(`Rider2${MARK} has paid`) },
    tool: (who, name, args) => rpc(who, 'tools/call', { name, arguments: args }),
    tools: async (who) => (JSON.parse(await rpc(who, 'tools/list')) as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name),
  };
}, 60_000);
afterAll(async () => {
  await service?.close();
  rmSync(folder, { recursive: true, force: true });
});

/** Every GET route the API can serve, from its own factories. */
function getRoutes(): string[] {
  const routes: string[] = [];
  for (const [name, make] of Object.entries(api)) {
    if (!/^create\w+Routes$/.test(name) || name === 'createWebRoutes' || name === 'createMcpRoutes') continue; // files, and MCP, which has its own test below
    const parts = new Proxy({}, { get: () => ({}) });
    for (const r of (make as (o: unknown) => readonly Route[])(parts)) if (r.method === 'GET') routes.push(r.path);
  }
  return routes.sort();
}

/** For each GET route: the addresses to try, and whether the owner and a manager find the marker there (so the test is not looking at nothing). */
const CASES: Readonly<Record<string, { readonly at: () => string[]; readonly organisersSee: boolean }>> = {
  '/api/me': { at: () => ['/api/me'], organisersSee: false },
  '/api/me/agent-tokens': { at: () => ['/api/me/agent-tokens'], organisersSee: false },
  '/api/capture/mode': { at: () => ['/api/capture/mode'], organisersSee: false },
  '/api/capture/proposals/:id': { at: () => [`/api/capture/proposals/${w.proposal}`], organisersSee: false },
  '/api/graph': { at: () => ['/api/graph'], organisersSee: false },
  '/api/graph/categories': { at: () => ['/api/graph/categories'], organisersSee: false },
  '/api/graph/category': { at: () => [`/api/graph/category?id=${w.theirCategory}`], organisersSee: false },
  '/api/graph/item': { at: () => [`/api/graph/item?id=${w.fact.theirs}`], organisersSee: false },
  '/api/brain': { at: () => ['/api/brain?scope=mine', `/api/brain?scope=circle:${w.id}`], organisersSee: false },
  '/api/brain/scopes': { at: () => ['/api/brain/scopes'], organisersSee: false },
  '/api/brain/categories': { at: () => [`/api/brain/categories?scope=circle:${w.id}`, '/api/brain/categories?scope=mine', `/api/brain/categories?scope=circle:${w.id}&limit=1`], organisersSee: true },
  '/api/brain/category': { at: () => [w.theirCategory, 'helmets'].flatMap((c) => [`/api/brain/category?scope=circle:${w.id}&id=${c}`, `/api/brain/category?scope=mine&source=circle:${w.id}&id=${c}`]), organisersSee: true },
  '/api/brain/item': { at: () => Object.values(w.fact).flatMap((f) => [`/api/brain/item?scope=circle:${w.id}&id=${f}`, `/api/brain/item?scope=mine&source=circle:${w.id}&id=${f}`]), organisersSee: true },
  '/api/ledger': { at: () => [`/api/ledger?scope=circle:${w.id}`, '/api/ledger'], organisersSee: true },
  '/api/ledger/source': { at: () => Object.values(w.fact).map((f) => `/api/ledger/source?scope=circle:${w.id}&id=${f}`), organisersSee: true },
  '/api/facts': { at: () => ['task', 'question', 'event', 'payment'].flatMap((type) => [`circle:${w.id}`, 'mine'].flatMap((scope) => [`/api/facts?type=${type}&scope=${scope}&all=true`, `/api/facts?type=${type}&scope=${scope}&limit=1`])), organisersSee: true },
  '/api/facts/verbs': { at: () => ['/api/facts/verbs'], organisersSee: false },
  '/api/facts/resolutions': { at: () => ['/api/facts/resolutions'], organisersSee: false },
  '/api/circles': { at: () => ['/api/circles'], organisersSee: false },
  '/api/circles/:id': { at: () => [`/api/circles/${w.id}`], organisersSee: false },
  '/api/circles/:id/members': { at: () => [`/api/circles/${w.id}/members`, `/api/circles/${w.id}/members?limit=1`], organisersSee: true },
  '/api/circles/:id/editions': { at: () => [`/api/circles/${w.id}/editions`], organisersSee: false },
  '/api/circles/:id/invitations': { at: () => [`/api/circles/${w.id}/invitations`], organisersSee: true },
  '/api/circles/:id/entries': { at: () => [`/api/circles/${w.id}/entries`], organisersSee: true },
  '/api/circles/:id/entries/:handle/facts': { at: () => [w.mine, w.theirs].map((h) => `/api/circles/${w.id}/entries/${h}/facts`), organisersSee: true },
  '/api/circles/:id/entries/:handle/notes': { at: () => [w.mine, w.theirs].map((h) => `/api/circles/${w.id}/entries/${h}/notes`), organisersSee: true },
  '/api/circles/:id/grants': { at: () => [`/api/circles/${w.id}/grants`], organisersSee: false },
  '/api/circles/:id/shared': { at: () => [`/api/circles/${w.id}/shared`], organisersSee: false },
  '/api/circles/:id/shared/:userId/categories': { at: () => [`/api/circles/${w.id}/shared/${w.users.quin as string}/categories`], organisersSee: false },
  '/api/circles/:id/shared/:userId/category': { at: () => [`/api/circles/${w.id}/shared/${w.users.quin as string}/category?id=x`], organisersSee: false },
  '/api/circles/:id/shared/:userId/item': { at: () => [`/api/circles/${w.id}/shared/${w.users.quin as string}/item?id=x`], organisersSee: false },
  '/api/circles/:id/join-links': { at: () => [`/api/circles/${w.id}/join-links`], organisersSee: true },
  '/api/circles/:id/join-requests': { at: () => [`/api/circles/${w.id}/join-requests`], organisersSee: false },
  '/api/invitations': { at: () => ['/api/invitations'], organisersSee: false },
  '/api/join-requests': { at: () => ['/api/join-requests'], organisersSee: false },
  '/api/users': { at: () => ['/api/users'], organisersSee: false }, // accounts, for the administrator only
  '/api/users/:id': { at: () => [`/api/users/${w.users.quin as string}`], organisersSee: false },
};
/** What another rider must never find in anything they are sent: the marker, the entry's handle and the person's id. */
const secretsIn = (text: string): string[] => [MARK, w.theirs, w.users.quin as string].filter((s) => text.toLowerCase().includes(s.toLowerCase()));

describe('nothing of another rider reaches a rider or an observer, on any path (IV-AC-01)', () => {
  it('there is a case for every GET route there is', () => {
    expect(Object.keys(CASES).sort()).toEqual(getRoutes());
  });

  it('every GET route, as a rider and an observer, holds nothing of them; the owner and a manager find them where they should (IV-AC-03)', async () => {
    let asked = 0;
    for (const [route, { at, organisersSee }] of Object.entries(CASES)) {
      for (const who of ['bob', 'eve'] as const) {
        for (const path of at()) {
          const r = await w.ask(who, 'GET', path);
          expect(secretsIn(r.text), `${who} ${path}: ${r.status}`).toEqual([]);
          expect(r.status, `${who} ${path}`).toBeLessThan(500);
          asked++;
        }
      }
      for (const who of ['ann', 'mo'] as const) {
        const all = (await Promise.all(at().map((path) => w.ask(who, 'GET', path)))).map((r) => r.text).join('\n');
        if (organisersSee) expect(all.includes(MARK), `${who} ${route}`).toBe(true);
      }
    }
    expect(asked).toBeGreaterThan(70);
  });

  it('a question and every check hold nothing of them, and say nothing about how much was left out', async () => {
    const asks = [{ text: 'Which riders have paid?' }, { text: `Rider2 ${MARK} paid` }, { check: 'pulse' }, { check: 'coming-up' }, { check: 'long-range' }, { pulse: true }];
    const scope = { kind: 'circle', circleId: w.id };
    for (const ask of asks) for (const scoped of 'pulse' in ask ? [true] : [true, false]) {
      const sent = { ...ask, ...(scoped ? { scope } : {}) };
      const seen: Record<string, Reply> = {};
      for (const who of ['bob', 'eve', 'ann', 'mo'] as const) {
        seen[who] = await w.ask(who, 'POST', '/api/status', sent);
        expect(seen[who]?.status, `${who} ${JSON.stringify(sent)}: ${seen[who]?.text}`).toBe(200);
      }
      for (const who of ['bob', 'eve']) expect(secretsIn((seen[who] as Reply).text), `${who} ${JSON.stringify(sent)}`).toEqual([]);
      const counted = (who: string): number => { const s = (seen[who] as Reply).json.status; return s.entriesUsed + s.entriesLeftOut + (s.entriesOutsideWindow ?? 0); };
      expect([counted('bob'), counted('eve')], JSON.stringify(sent)).toEqual([2, 1]); // Rider1 and the helmets; the helmets
      for (const who of ['ann', 'mo']) expect(counted(who), who).toBe(4);
    }
    expect((await w.ask('ann', 'POST', '/api/status', { text: 'Which riders have paid?', scope })).text).toContain(MARK);
  });

  it('every tool an agent is offered holds nothing of them', async () => {
    const scope = `circle:${w.id}`;
    const CALLS: Readonly<Record<string, readonly object[]>> = {
      list_brains: [{}],
      search_facts: [{ scope, text: 'rider paid entered helmets' }, { scope, text: MARK }],
      get_fact: Object.values(w.fact).map((id) => ({ scope, id })),
      browse: [{ scope }, { scope, category: w.theirCategory }, { scope, category: 'helmets' }],
      changes: [{ scope, since: '2020-01-01' }],
      pulse: [{ check: 'pulse' }, { check: 'coming-up', scope }, { check: 'long-range' }],
      resolve_fact: [{ scope, id: w.fact.theirs, verb: 'clear' }],
      unresolve_fact: [{ scope, id: w.fact.all }],
      resolutions: [{}],
    };
    for (const who of ['bob', 'eve'] as const) {
      expect((await w.tools(who)).sort()).toEqual(Object.keys(CALLS).sort());
      for (const [name, calls] of Object.entries(CALLS)) for (const args of calls) expect(secretsIn(await w.tool(who, name, args)), `${who} ${name} ${JSON.stringify(args)}`).toEqual([]);
    }
    for (const name of ['search_facts', 'get_fact', 'browse', 'changes']) expect((await Promise.all((CALLS[name] as readonly object[]).map((a) => w.tool('mo', name, a)))).join(''), name).toContain(MARK);
  });

  it('a hidden fact, entry and category answer exactly as made-up ones', async () => {
    const same = async (who: Who, a: string, b: string): Promise<void> => {
      const [x, y] = [await w.ask(who, 'GET', a), await w.ask(who, 'GET', b)];
      expect(`${x.status} ${x.text}`, `${who} ${a}`).toBe(`${y.status} ${y.text}`);
    };
    for (const who of ['bob', 'eve'] as const) {
      await same(who, `/api/brain/item?scope=circle:${w.id}&id=${w.fact.theirs}`, `/api/brain/item?scope=circle:${w.id}&id=made-up`);
      await same(who, `/api/brain/category?scope=circle:${w.id}&id=${w.theirCategory}`, `/api/brain/category?scope=circle:${w.id}&id=made-up`);
      for (const part of ['facts', 'notes']) await same(who, `/api/circles/${w.id}/entries/${w.theirs}/${part}`, `/api/circles/${w.id}/entries/entry_zzzzzz/${part}`);
      const verb = async (id: string): Promise<string> => { const r = await w.ask(who, 'POST', '/api/facts/resolve', { scope: { kind: 'circle', circleId: w.id }, id, verb: 'clear' }); return `${r.status} ${r.text}`; };
      expect(await verb(w.fact.theirs)).toBe(await verb('made-up'));
      const type = async (id: string): Promise<string> => { const r = await w.ask(who, 'POST', '/api/facts/type', { scope: { kind: 'circle', circleId: w.id }, id, type: 'task' }); return `${r.status} ${r.text}`; };
      expect(await type(w.fact.theirs)).toBe(await type('made-up'));
      expect(await type(w.fact.all)).toMatch(/^403 /);
    }
  });

  it('a write that names another rider or their entry is refused exactly as one that names nobody, so it does not say who takes part', async () => {
    const people = `/api/circles/${w.id}`;
    const person = [w.users.quin as string, w.users.root as string, 'u0000000000000000'] as const; // in the circle, outside it, made up
    const entry = [w.theirs, 'entry_zzzzzz'] as const;
    const WRITES: ReadonlyArray<readonly [string, readonly string[], (x: string) => string, object?]> = [
      ['PATCH', person, (x) => `${people}/members/${x}`, { role: 'observer' }],
      ['DELETE', person, (x) => `${people}/members/${x}`],
      ['PUT', person, (x) => `${people}/grants/${x}`, { categories: ['x'] }],
      ['PUT', person, (x) => `${people}/grants/${x}`, { categories: [] }],
      ['DELETE', person, (x) => `${people}/grants/${x}`],
      ['PATCH', entry, (x) => `${people}/entries/${x}`, { name: `Rider2${MARK}` }],
      ['PUT', entry, (x) => `${people}/entries/${x}/person`, { userId: w.users.bob }],
      ['DELETE', entry, (x) => `${people}/entries/${x}/person`],
      ['POST', entry, (x) => `${people}/entries/${x}/notes`, { text: 'hello' }],
      ['DELETE', entry, (x) => `${people}/entries/${x}/notes/made-up`],
    ];
    for (const who of ['bob', 'eve'] as const) for (const [method, targets, path, body] of WRITES) {
      const answers = [];
      for (const target of targets) { const r = await w.ask(who, method, path(target), body); answers.push(`${r.status} ${r.text}`); }
      expect(new Set(answers).size, `${who} ${method} ${path('X')}: ${answers.join(' | ')}`).toBe(1);
      expect(secretsIn(answers.join()), `${who} ${method}`).toEqual([]);
      expect(answers[0], `${who} ${method} ${path('X')}`).toMatch(/^(204|40[34]) /);
    }
    // the entry is there, as an organiser is told, so the sameness above is not for want of anything to find
    const renamed = async (handle: string): Promise<number> => (await w.ask('mo', 'PATCH', `${people}/entries/${handle}`, { name: `Rider2${MARK}` })).status;
    expect([await renamed(w.theirs), await renamed('entry_zzzzzz')]).toEqual([200, 404]);
  });
});

describe('what each person does see', () => {
  it('a rider sees their own entry, its facts and their comment, and what is for everyone', async () => {
    const texts = async (who: Who, handle: string): Promise<string> => (await w.ask(who, 'GET', `/api/circles/${w.id}/entries/${handle}/facts`)).text;
    expect(await texts('bob', w.mine)).toContain('Rider1 has entered');
    expect(await texts('quin', w.theirs)).toContain(`Rider2${MARK} has paid`);
    expect(await texts('quin', w.mine)).toBe('{"items":[]}');
    expect((await w.ask('bob', 'GET', `/api/circles/${w.id}/entries/${w.mine}/notes`)).json.items).toHaveLength(1);
    for (const who of ['bob', 'eve', 'quin'] as const) expect((await w.ask(who, 'GET', `/api/brain/item?scope=circle:${w.id}&id=${w.fact.all}`)).status).toBe(200);
  });

  it('the administrator, who is not in the circle, gets nothing of it', async () => {
    for (const { at } of Object.values(CASES)) for (const path of at().filter((p) => p.includes(w.id))) {
      const r = await w.ask('root', 'GET', path);
      expect([r.status, secretsIn(r.text)], path).toEqual([404, []]);
    }
  });

  it('taking a link away takes the facts away at the next request, and giving it back brings them', async () => {
    const entries = `/api/circles/${w.id}/entries`;
    const sees = async (): Promise<boolean> => (await w.ask('bob', 'GET', `/api/brain/item?scope=circle:${w.id}&id=${w.fact.mine}`)).status === 200;
    expect(await sees()).toBe(true);
    await w.ask('ann', 'DELETE', `${entries}/${w.mine}/person`);
    expect(await sees()).toBe(false);
    await w.ask('ann', 'PUT', `${entries}/${w.mine}/person`, { userId: w.users.bob });
    expect(await sees()).toBe(true);
  });
});

describe('a circle made before there was a setting (IV-AC-07)', () => {
  it('answers every question exactly as before its database was migrated, for a member and an observer', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caci-individual-old-'));
    const config = { ...baseConfig(dir), joinLinks: true };
    const cookies: Record<string, string> = {};
    let old = await startService(config, { clock: () => NOW });
    const ask = async (who: string, method: string, path: string, body?: unknown): Promise<Reply> => {
      const res = await fetch(`http://127.0.0.1:${old.port}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookies[who] === undefined ? {} : { cookie: cookies[who] as string }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const set = res.headers.get('set-cookie');
      if (set !== null) cookies[who] = set.split(';')[0] as string;
      const text = await res.text();
      return { status: res.status, text, json: text.startsWith('{') ? JSON.parse(text) : undefined };
    };
    try {
      for (const who of ['ann', 'bob', 'eve']) {
        await ask(who, 'POST', '/api/register', { username: who, displayName: who, password: PW });
        await ask(who, 'POST', '/api/login', { username: who, password: PW });
      }
      const id = (await ask('ann', 'POST', '/api/circles', { name: 'Family', visibility: 'shared' })).json.circle.id as string;
      for (const [who, role] of [['bob', 'member'], ['eve', 'observer']] as const) {
        await ask('ann', 'POST', `/api/circles/${id}/invitations`, { username: who, role });
        await ask(who, 'POST', `/api/invitations/${(await ask(who, 'GET', '/api/invitations')).json.items[0].id as string}/accept`);
      }
      for (const [who, text] of [['ann', 'Mum: dentist on 4 June 2028.'], ['bob', 'Gran has paid for the boiler.']] as const) {
        const made = await ask(who, 'POST', '/api/capture/propose', { text, scope: { kind: 'circle', circleId: id } });
        expect((await ask(who, 'POST', `/api/capture/proposals/${made.json.proposal.id as string}/approve`)).status).toBe(200);
      }
      const categories = ((await ask('bob', 'GET', `/api/brain/categories?scope=circle:${id}`)).json.items as Array<{ id: string }>).map((c) => c.id);
      expect(categories.length).toBeGreaterThan(0);
      const all = async (): Promise<string[]> => {
        const out: string[] = [];
        for (const who of ['bob', 'eve']) {
          for (const path of [`/api/circles/${id}`, `/api/circles/${id}/members`, '/api/brain/scopes', `/api/brain/categories?scope=circle:${id}`, ...categories.map((c) => `/api/brain/category?scope=circle:${id}&id=${encodeURIComponent(c)}`), `/api/ledger?scope=circle:${id}`]) out.push((await ask(who, 'GET', path)).text);
          for (const body of [{ text: 'Who has paid?' }, { check: 'pulse' }, { check: 'coming-up' }]) out.push(JSON.stringify((await ask(who, 'POST', '/api/status', { ...body, scope: { kind: 'circle', circleId: id } })).json.status));
        }
        return out;
      };
      const before = await all();
      expect(before.join('\n')).toContain('Gran has paid for the boiler');
      await old.close();
      // back to the file as version 13 left it: no visibility, no entries, no comments, and none of version 17's repeats and editions
      const db = openDb({ path: join(dir, 'users.db') });
      for (const sql of ['DROP TRIGGER circle_editions_end_with_circle', 'DROP TABLE circle_editions', 'ALTER TABLE circles DROP COLUMN weekday', 'ALTER TABLE circles DROP COLUMN repeats', ...['end_with_circle', 'clear_user'].flatMap((t) => [`DROP TRIGGER circle_entry_notes_${t}`, `DROP TRIGGER circle_entries_${t}`]), 'DROP TABLE circle_entry_notes', 'DROP TABLE circle_entries', 'ALTER TABLE circles DROP COLUMN visibility', 'PRAGMA user_version = 13']) db.exec(sql);
      db.close();
      old = await startService(config, { clock: () => NOW });
      expect(await all()).toEqual(before);
    } finally {
      await old.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
