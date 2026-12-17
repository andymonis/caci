import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { addMember, call, seen, secrets, signIn, startCircleApp, type CircleApp } from './circle-routes.test-util.js';

// R-029 over HTTP (T-431): whether a circle repeats travels on the circle routes, and its editions have two of their own.

let app: CircleApp | undefined;
afterEach(async () => {
  await app?.api.close();
  app = undefined;
});
afterAll(() => {
  const all = seen.join('\n');
  for (const secret of secrets) expect(all.includes(secret), 'a password or a session token appeared in a response').toBe(false);
});

async function started() {
  app = await startCircleApp();
  const ann = await signIn(app, 'ann');
  const bob = await signIn(app, 'bob');
  const cat = await signIn(app, 'cat');
  return { a: app, ann, bob, cat };
}
const NO_CIRCLE = { code: 'NOT_FOUND', message: 'no such circle' };
const NO_EDITION = { code: 'NOT_FOUND', message: 'no such edition' };
const FORBIDDEN = { code: 'FORBIDDEN', message: 'your role in this circle does not allow that' };

async function made(a: CircleApp, token: string, body: Record<string, unknown>): Promise<string> {
  const r = await call(a.port, 'POST', '/api/circles', { token, body: { name: 'Hydra', ...body } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.circle.id as string;
}

describe('repeats and weekday on the circle routes', () => {
  it('a circle is made weekly, monthly or yearly, and the answer and GET say so', async () => {
    const { a, ann } = await started();
    const weekly = await call(a.port, 'POST', '/api/circles', { token: ann, body: { name: 'Yoga', repeats: 'weekly', weekday: 'tuesday' } });
    expect(weekly.status).toBe(201);
    expect(weekly.json.circle).toMatchObject({ repeats: 'weekly', weekday: 'tuesday' });
    const monthly = await made(a, ann, { repeats: 'monthly' });
    expect((await call(a.port, 'GET', `/api/circles/${monthly}`, { token: ann })).json.circle).toMatchObject({ repeats: 'monthly' });
    const yearly = await call(a.port, 'POST', '/api/circles', { token: ann, body: { name: 'Hydra', repeats: 'yearly', firstEdition: '2028', firstDate: '2028-06-10' } });
    expect(yearly.json.circle.repeats).toBe('yearly');
    expect(yearly.json.circle).not.toHaveProperty('weekday');
    const listed = await call(a.port, 'GET', `/api/circles/${yearly.json.circle.id}/editions`, { token: ann });
    expect(listed.status).toBe(200);
    expect(listed.json).toEqual({ items: [{ label: '2028', date: '2028-06-10' }] });
  });

  it('422 naming the field for a schedule that does not fit, and unknown fields by name', async () => {
    const { a, ann } = await started();
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ repeats: 'daily' }, 'repeats'],
      [{ repeats: 'weekly' }, 'weekday'],
      [{ repeats: 'weekly', weekday: 'funday' }, 'weekday'],
      [{ repeats: 'monthly', weekday: 'monday' }, 'weekday'],
      [{ repeats: 'yearly' }, 'firstEdition'],
      [{ repeats: 'yearly', firstEdition: '28' }, 'firstEdition'],
      [{ repeats: 'yearly', firstEdition: '2028', firstDate: '2029-01-01' }, 'firstDate'],
      [{ repeats: 'monthly', firstEdition: '2028-01' }, 'firstEdition'],
      [{ repeats: 'no', edition: '2028' }, 'edition'],
    ];
    for (const [body, field] of cases) {
      const r = await call(a.port, 'POST', '/api/circles', { token: ann, body: { name: 'x', ...body } });
      expect(r.status, JSON.stringify(body)).toBe(422);
      expect(r.json.error).toMatchObject({ code: 'INVALID_INPUT', field });
    }
    expect((await call(a.port, 'GET', '/api/circles', { token: ann })).json.items).toEqual([]); // nothing was made
  });

  it('only the owner changes it over PATCH; a manager is 403, and a yearly circle with an edition keeps its kind', async () => {
    const { a, ann, bob } = await started();
    const id = await made(a, ann, { repeats: 'weekly', weekday: 'monday' });
    await addMember(a, id, 'bob', 'manager');
    const byManager = await call(a.port, 'PATCH', `/api/circles/${id}`, { token: bob, body: { weekday: 'friday' } });
    expect(byManager.status).toBe(403);
    expect(byManager.json.error).toEqual(FORBIDDEN);
    const byOwner = await call(a.port, 'PATCH', `/api/circles/${id}`, { token: ann, body: { weekday: 'friday' } });
    expect(byOwner.status).toBe(200);
    expect(byOwner.json.circle).toMatchObject({ repeats: 'weekly', weekday: 'friday' });
    const yearly = await made(a, ann, { repeats: 'yearly', firstEdition: '2028' });
    const locked = await call(a.port, 'PATCH', `/api/circles/${yearly}`, { token: ann, body: { repeats: 'monthly' } });
    expect(locked.status).toBe(422);
    expect(locked.json.error.field).toBe('repeats');
  });
});

describe('the editions routes', () => {
  it('an owner or manager sets and clears a date; the answer is the edition', async () => {
    const { a, ann, bob } = await started();
    const id = await made(a, ann, { repeats: 'yearly', firstEdition: '2028' });
    await addMember(a, id, 'bob', 'manager');
    const set = await call(a.port, 'PATCH', `/api/circles/${id}/editions/2028`, { token: bob, body: { date: '2028-06-10' } });
    expect(set.status).toBe(200);
    expect(set.json).toEqual({ edition: { label: '2028', date: '2028-06-10' } });
    const cleared = await call(a.port, 'PATCH', `/api/circles/${id}/editions/2028`, { token: ann, body: { date: null } });
    expect(cleared.json).toEqual({ edition: { label: '2028' } });
    expect((await call(a.port, 'GET', `/api/circles/${id}/editions`, { token: ann })).json).toEqual({ items: [{ label: '2028' }] });
  });

  it('422 for a date outside the year or not a day, and for any other field, by name', async () => {
    const { a, ann } = await started();
    const id = await made(a, ann, { repeats: 'yearly', firstEdition: '2028' });
    for (const [body, field] of [[{ date: '2029-06-10' }, 'date'], [{ date: '2028-02-30' }, 'date'], [{ date: 5 }, 'date'], [{ date: '2028-06-10', label: '2029' }, 'label'], [{}, 'date']] as const) {
      const r = await call(a.port, 'PATCH', `/api/circles/${id}/editions/2028`, { token: ann, body });
      expect(r.status, JSON.stringify(body)).toBe(422);
      expect(r.json.error).toMatchObject({ code: 'INVALID_INPUT', field });
    }
    const listed = await call(a.port, 'GET', `/api/circles/${id}/editions?label=2028`, { token: ann });
    expect(listed.status).toBe(422);
    expect(listed.json.error.field).toBe('label');
  });

  it('members and observers cannot set a date (403), and in an individual circle cannot list them either', async () => {
    const { a, ann, bob, cat } = await started();
    const id = await made(a, ann, { repeats: 'yearly', firstEdition: '2028' });
    await addMember(a, id, 'bob', 'member');
    await addMember(a, id, 'cat', 'observer');
    for (const token of [bob, cat]) {
      const set = await call(a.port, 'PATCH', `/api/circles/${id}/editions/2028`, { token, body: { date: '2028-06-10' } });
      expect(set.status).toBe(403);
      expect(set.json.error).toEqual(FORBIDDEN);
      expect((await call(a.port, 'GET', `/api/circles/${id}/editions`, { token })).status).toBe(403);
    }
    const shared = await made(a, ann, { repeats: 'yearly', firstEdition: '2028', visibility: 'shared' });
    await addMember(a, shared, 'bob', 'member');
    expect((await call(a.port, 'GET', `/api/circles/${shared}/editions`, { token: bob })).json).toEqual({ items: [{ label: '2028' }] });
  });

  it('a stranger, a made-up circle and a made-up edition all get the same answer as for no circle', async () => {
    const { a, ann, bob } = await started();
    const id = await made(a, ann, { repeats: 'yearly', firstEdition: '2028', firstDate: '2028-06-10' });
    const answers = [
      await call(a.port, 'PATCH', `/api/circles/${id}/editions/2028`, { token: bob, body: { date: '2028-07-01' } }),
      await call(a.port, 'PATCH', `/api/circles/${id}/editions/2031`, { token: bob, body: { date: '2031-07-01' } }),
      await call(a.port, 'PATCH', `/api/circles/cnonexistent000000/editions/2028`, { token: bob, body: { date: '2028-07-01' } }),
      await call(a.port, 'PATCH', `/api/circles/cnonexistent000000/editions/2028`, { token: ann, body: { date: '2028-07-01' } }),
      await call(a.port, 'GET', `/api/circles/${id}/editions`, { token: bob }),
      await call(a.port, 'GET', `/api/circles/cnonexistent000000/editions`, { token: ann }),
    ];
    for (const r of answers) {
      expect(r.status).toBe(404);
      expect(r.json).toEqual({ error: NO_CIRCLE });
    }
    // to the owner, a made-up edition of their own circle is one answer whatever the label
    const madeUp = await call(a.port, 'PATCH', `/api/circles/${id}/editions/2031`, { token: ann, body: { date: '2031-07-01' } });
    const odd = await call(a.port, 'PATCH', `/api/circles/${id}/editions/2028-01`, { token: ann, body: { date: '2028-07-01' } });
    for (const r of [madeUp, odd]) {
      expect(r.status).toBe(404);
      expect(r.json).toEqual({ error: NO_EDITION });
    }
    expect((await call(a.port, 'GET', `/api/circles/${id}/editions`, { token: ann })).json).toEqual({ items: [{ label: '2028', date: '2028-06-10' }] }); // nothing changed
  });

  it('a circle that does not repeat lists no editions, and wrong methods are 405 with Allow', async () => {
    const { a, ann } = await started();
    const id = await made(a, ann, {});
    expect((await call(a.port, 'GET', `/api/circles/${id}/editions`, { token: ann })).json).toEqual({ items: [] });
    const post = await call(a.port, 'POST', `/api/circles/${id}/editions`, { token: ann, body: {} });
    expect(post.status).toBe(405);
    expect(post.headers.allow).toBe('GET');
    const del = await call(a.port, 'DELETE', `/api/circles/${id}/editions/2028`, { token: ann });
    expect(del.status).toBe(405);
    expect(del.headers.allow).toBe('PATCH');
  });
});
