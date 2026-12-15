import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createController } from '../app/index.js';
import { createCaciController } from '../caci/index.js';
import { createCirclePeople, createEntryController, createMemoryEntryNoteStore, createMemoryEntryStore } from '../circles/index.js';
import { createGraph } from '../graph_store/index.js';
import { createDemoModelClient, createLlm } from '../llm/index.js';
import { SHIPPED_CONTROLS } from '../llm/testing/shipped-controls.test-util.js';
import { createScopeResolver } from '../scopes/index.js';
import { createCaptureRoutes } from './capture-routes.js';
import { addMember, call, COOKIE, secrets, signIn, startCircleApp, type CircleApp } from './circle-routes.test-util.js';
import { createEntryRoutes } from './index.js';

let app: CircleApp | undefined;
const all: string[] = [];
afterEach(async () => {
  await app?.api.close();
  app = undefined;
});
afterAll(() => {
  const text = all.join('\n');
  expect(all.length).toBeGreaterThan(40);
  for (const secret of secrets) expect(text.includes(secret), 'a password or session token appeared in a response').toBe(false);
  for (const leak of ['scrypt$', 'passwordHash', 'user-u', 'circle-c', 'prop-']) expect(text, leak).not.toContain(leak);
});

/** ann owns an individual circle that bob manages; cat and dan are members and eve observes; root, the administrator, is in none. */
async function started() {
  app = await startCircleApp({
    more: ({ users, store, graphs, now, directory }) => {
      const entries = createMemoryEntryStore();
      const capture = createController({ adapter: graphs, llm: createLlm({ controls: SHIPPED_CONTROLS, client: createDemoModelClient() }), now: () => now.value });
      const caci = createCaciController({ users, capture, graphAdapter: graphs, scopes: createScopeResolver({ users, store, entries }), people: createCirclePeople({ circles: store, entries, directory }), entries, clock: () => now.value, directory });
      return [...createCaptureRoutes({ caci }), ...createEntryRoutes({ caci, entries: createEntryController({ users, directory, circles: store, entries, notes: createMemoryEntryNoteStore(), clock: () => now.value }) })];
    },
  });
  const a = app;
  const t: Record<string, string> = {};
  for (const name of ['root', 'ann', 'bob', 'cat', 'dan', 'eve']) t[name] = await signIn(a, name);
  const ask = async (who: string | undefined, method: string, path: string, body?: unknown) => {
    const r = await call(a.port, method, path, { ...(who === undefined ? {} : { token: t[who] }), ...(body === undefined ? {} : { body }) });
    if (!path.startsWith('/api/capture')) all.push(r.text);
    return r;
  };
  const made = await ask('ann', 'POST', '/api/circles', { name: 'Ride', visibility: 'individual' });
  const id = made.json.circle.id as string;
  await createGraph(a.graphs, `circle-${id}`);
  for (const [name, role] of [['bob', 'manager'], ['cat', 'member'], ['dan', 'member'], ['eve', 'observer']] as const) await addMember(a, id, name, role);
  const base = `/api/circles/${id}/entries`;
  const entry = async (name: string, person?: string) => {
    const handle = (await ask('ann', 'POST', base, { name })).json.entry.handle as string;
    if (person !== undefined) expect((await ask('ann', 'PUT', `${base}/${handle}/person`, { userId: a.ids[person] })).status).toBe(200);
    return handle;
  };
  const file = async (text: string, approval?: unknown) => {
    const p = await ask('ann', 'POST', '/api/capture/propose', { text, scope: { kind: 'circle', circleId: id } });
    expect(p.status, p.text).toBe(201);
    return { proposal: p.json.proposal, done: await ask('ann', 'POST', `/api/capture/proposals/${p.json.proposal.id}/approve`, approval) };
  };
  return { a, t, id, base, ask, entry, file };
}

describe('visibility on the circle routes (R-030 IV-02)', () => {
  it('is given on creating, shown, changed one way by the owner, and refused otherwise', async () => {
    const { id, ask } = await started();
    expect((await ask('cat', 'GET', `/api/circles/${id}`)).json.circle).toMatchObject({ visibility: 'individual', memberCount: 3 });
    expect((await ask('ann', 'POST', '/api/circles', { name: 'x', visibility: 'public' })).json.error).toMatchObject({ code: 'INVALID_INPUT', field: 'visibility' });
    const shared = (await ask('ann', 'POST', '/api/circles', { name: 'Family', visibility: 'shared' })).json.circle;
    expect((await ask('ann', 'PATCH', `/api/circles/${shared.id}`, { visibility: 'individual' })).json.circle.visibility).toBe('individual');
    expect((await ask('ann', 'PATCH', `/api/circles/${shared.id}`, { visibility: 'shared' })).status).toBe(422);
    expect((await ask('bob', 'PATCH', `/api/circles/${id}`, { visibility: 'individual' })).status).toBe(403);
  });
});

describe('the entry routes', () => {
  it('make, list, rename, link and unlink, for organisers; a member gets their own only', async () => {
    const { a, base, ask } = await started();
    const made = await ask('ann', 'POST', base, { name: 'Rider1', word: 'rider' });
    expect(made.status).toBe(201);
    const { handle } = made.json.entry;
    expect(handle).toMatch(/^rider_[a-z0-9]{6}$/);
    expect((await ask('bob', 'PUT', `${base}/${handle}/person`, { userId: a.ids.cat })).json.entry.person).toEqual({ userId: a.ids.cat, username: 'cat', displayName: 'Display cat' });
    expect((await ask('ann', 'PATCH', `${base}/${handle}`, { name: 'Cat' })).json.entry.name).toBe('Cat');
    expect((await ask('ann', 'GET', base)).json.items).toHaveLength(1);
    expect((await ask('cat', 'GET', base)).json).toEqual({ items: [{ handle, name: 'Cat', createdAt: expect.any(Number) }] });
    for (const who of ['dan', 'eve']) expect((await ask(who, 'GET', base)).json).toEqual({ items: [] });
    expect((await ask('ann', 'DELETE', `${base}/${handle}/person`)).json.entry).not.toHaveProperty('person');
    expect((await ask('cat', 'GET', base)).json).toEqual({ items: [] });
    expect((await ask('cat', 'POST', base, { name: 'x' })).status).toBe(403);
    expect((await ask('ann', 'POST', base, { name: 'cat' })).json.error).toMatchObject({ code: 'CONFLICT', field: 'name' });
  });

  it('comments: the linked person writes, they and the organisers read, and one can be deleted', async () => {
    const { base, ask, entry } = await started();
    const handle = await entry('Rider1', 'cat');
    const said = await ask('cat', 'POST', `${base}/${handle}/notes`, { text: 'I have paid' });
    expect(said.status).toBe(201);
    expect((await ask('ann', 'GET', `${base}/${handle}/notes`)).json.items).toEqual([expect.objectContaining({ text: 'I have paid', mine: false, by: { username: 'cat', displayName: 'Display cat' } })]);
    expect((await ask('ann', 'POST', `${base}/${handle}/notes`, { text: 'Thanks' })).status).toBe(403);
    expect((await ask('cat', 'DELETE', `${base}/${handle}/notes/${said.json.note.id}`)).status).toBe(204);
    expect((await ask('cat', 'GET', `${base}/${handle}/notes`)).json).toEqual({ items: [] });
  });

  it('an entry\'s facts are the brain\'s about it: for the person and the organisers, and as nothing at all for anyone else', async () => {
    const { base, ask, entry, file } = await started();
    const one = await entry('Rider1', 'cat');
    const two = await entry('Rider2', 'dan');
    const { proposal, done } = await file('Rider1 and Rider2 have entered. The ride starts at 9am.');
    expect(proposal.audiences.map((x: { audience: string }) => x.audience)).toEqual(['entry', 'entry', 'everyone']);
    expect(done.status).toBe(200);
    const texts = async (who: string, handle: string) => (await ask(who, 'GET', `${base}/${handle}/facts`)).json.items.map((i: { data: { summary: string } }) => i.data.summary);
    expect(await texts('cat', one)).toEqual(['Rider1 has entered.']);
    expect(await texts('bob', two)).toEqual(['Rider2 has entered.']);
    for (const [who, handle] of [['cat', two], ['dan', one], ['eve', one], ['cat', 'entry_zzzzzz'], ['ann', 'nonsense']] as const) expect((await ask(who, 'GET', `${base}/${handle}/facts`)).text, `${who} ${handle}`).toBe('{"items":[]}');
  });

  it('audience choices travel on the approval, a new entry is made, and a changed preview is a 409 that writes nothing', async () => {
    const { base, ask, file } = await started();
    const { done } = await file('Rider9 has paid.', { audiences: [{ fact: 1, audience: 'entry', name: 'Rider9' }] });
    expect(done.status, done.text).toBe(200);
    const handle = (await ask('ann', 'GET', base)).json.items[0].handle;
    expect((await ask('ann', 'GET', `${base}/${handle}/facts`)).json.items).toHaveLength(1);
    expect((await file('Parking with cat costs 5 pounds.', { audiences: [{ fact: 1, audience: 'everyone' }] })).done.status).toBe(200);
    const changed = await file('Parking with cat now costs 6 pounds.', { audiences: [{ fact: 1, audience: 'everyone' }] });
    expect(changed.done.status).toBe(409);
    expect(changed.done.json.error.code).toBe('PREVIEW_CHANGED');
    expect((await ask('ann', 'GET', `/api/capture/proposals/${changed.proposal.id}`)).json.proposal.summary.removed).toHaveLength(1);
    expect((await ask('ann', 'POST', `/api/capture/proposals/${changed.proposal.id}/approve`)).status).toBe(200);
    expect((await file('x y z', { audiences: [{ fact: 4, audience: 'everyone' }] })).done.json.error).toMatchObject({ code: 'INVALID_INPUT', field: 'audiences' });
    expect((await ask('cat', 'POST', '/api/capture/propose', { text: 'x', scope: { kind: 'circle', circleId: base.split('/')[3] } })).status).toBe(403);
  });

  it('a stranger, the administrator and a made-up circle get one answer from every route; so do a hidden entry and a made-up one', async () => {
    const { a, base, ask, entry } = await started();
    const handle = await entry('Rider1', 'cat');
    const routes = (at: string, h: string) => [['GET', at], ['POST', at, { name: 'x' }], ['PATCH', `${at}/${h}`, { name: 'x' }], ['PUT', `${at}/${h}/person`, { userId: a.ids.cat }], ['DELETE', `${at}/${h}/person`], ['GET', `${at}/${h}/facts`], ['GET', `${at}/${h}/notes`], ['POST', `${at}/${h}/notes`, { text: 'x' }], ['DELETE', `${at}/${h}/notes/n0000000000000001`]] as const;
    expect(routes(base, handle)).toHaveLength(createEntryRoutes({ entries: {} as never, caci: {} as never }).length);
    const answers = new Set<string>();
    for (const [who, at] of [['root', base], ['ann', '/api/circles/c0000000000000999/entries'], ['ann', '/api/circles/nonsense/entries']] as const) for (const [method, path, body] of routes(at, handle)) {
      const r = await ask(who, method, path, body);
      answers.add(`${r.status} ${r.text}`);
    }
    expect([...answers]).toEqual(['404 {"error":{"code":"NOT_FOUND","message":"no such circle"}}']);
    const hidden = routes(base, handle);
    for (const [i, [method, path, body]] of routes(base, 'entry_zzzzzz').entries()) {
      const [real, madeUp] = [await ask('dan', method, (hidden[i] as readonly [string, string])[1], body), await ask('dan', method, path, body)];
      expect(`${real.status} ${real.text}`, `${method} ${path}`).toBe(`${madeUp.status} ${madeUp.text}`);
    }
    for (const [method, path, body] of routes(base, handle)) {
      expect((await ask(undefined, method, path, body)).status).toBe(401);
      const stale = await call(a.port, method, path, { token: 'x'.repeat(43), ...(body === undefined ? {} : { body }) });
      expect([stale.status, String(stale.cookie).includes(`${COOKIE}=;`)], path).toEqual([401, true]);
      expect((await ask('ann', method, `${path}?token=1`, body)).status, path).toBe(422);
    }
  });

  it('refuses an unknown field by name', async () => {
    const { base, ask, entry } = await started();
    const handle = await entry('Rider1', 'cat');
    for (const [who, method, path, body] of [['ann', 'POST', base, { name: 'x', role: 'owner' }], ['ann', 'PATCH', `${base}/${handle}`, { name: 'x', handle: 'y' }], ['ann', 'PUT', `${base}/${handle}/person`, { userId: 'u', role: 'x' }], ['cat', 'POST', `${base}/${handle}/notes`, { text: 'x', to: 'y' }]] as const) expect((await ask(who, method, path, body)).json.error, path).toMatchObject({ code: 'INVALID_INPUT', field: expect.stringMatching(/role|handle|to/) });
  });
});
