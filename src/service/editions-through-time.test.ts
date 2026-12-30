import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { baseConfig } from './service.test-util.js';
import { startService, type RunningService } from './service.js';

// Circles that repeat, taken through weeks, months and years on a clock the test moves (T-482, R-029 D7, D16): the real service, real
// SQLite files and real HTTP, with the free demo model. Nothing here waits.

const PW = 'correct horse 7 staple';
const ZONE = 'Europe/London';
let dir: string | undefined;
let service: RunningService | undefined;
afterEach(async () => {
  await service?.close();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  service = undefined;
  dir = undefined;
});

interface Filed { id: string; editions?: Array<{ edition?: string; standing?: true; assumed?: true }>; newEditions?: string[] }
interface Listed { summary: string; edition?: string }

async function start(from: string) {
  dir = mkdtempSync(join(tmpdir(), 'caci-through-time-'));
  const now = { value: Date.parse(from) };
  service = await startService({ ...baseConfig(dir), proposalsPerHour: 1000, statusPerHour: 1000 }, { clock: () => now.value });
  const { port } = service;
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown): Promise<any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie === '' ? {} : { cookie }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`);
    return text === '' ? undefined : JSON.parse(text);
  };
  const signIn = () => call('POST', '/api/login', { username: 'ann', password: PW });
  await call('POST', '/api/register', { username: 'ann', displayName: 'Ann', password: PW });
  await signIn();
  return {
    /** Moves the clock on, and signs in again, as a login ends after a week unused. */
    async goTo(when: string): Promise<void> {
      expect(Date.parse(when)).toBeGreaterThan(now.value);
      now.value = Date.parse(when);
      await signIn();
    },
    circle: async (body: Record<string, unknown>): Promise<string> => (await call('POST', '/api/circles', { visibility: 'shared', ...body })).circle.id,
    propose: async (circleId: string, text: string): Promise<Filed> => (await call('POST', '/api/capture/propose', { text, timeZone: ZONE, scope: { kind: 'circle', circleId } })).proposal,
    approve: (p: Filed, body: Record<string, unknown> = {}) => call('POST', `/api/capture/proposals/${p.id}/approve`, body),
    reject: (p: Filed) => call('POST', `/api/capture/proposals/${p.id}/reject`),
    editions: async (circleId: string): Promise<Array<{ label: string; date?: string }>> => (await call('GET', `/api/circles/${circleId}/editions`)).items,
    list: async (circleId: string, type: string, all = false): Promise<Listed[]> => (await call('GET', `/api/facts?type=${type}&scope=circle:${circleId}&time_zone=${ZONE}${all ? '&all=true' : ''}`)).items,
    check: async (circleId: string, check: string): Promise<string[]> => (await call('POST', '/api/status', { check, timeZone: ZONE, scope: { kind: 'circle', circleId } })).status.points.map((p: { text: string }) => p.text),
  };
}
type World = Awaited<ReturnType<typeof start>>;
/** The edition a note made now is given when it names none. */
async function editionNow(w: World, circleId: string): Promise<string | undefined> {
  const p = await w.propose(circleId, 'Rider1 has brought a mat.');
  await w.reject(p);
  expect(p.editions?.[0]?.assumed).toBe(true);
  return p.editions?.[0]?.edition;
}

describe('circles that repeat, as time passes', () => {
  it('a weekly circle moves on to the next class by itself, half way between two, and each payment stays with its own class', async () => {
    const w = await start('2027-01-04T10:00:00Z'); // a Monday
    const yoga = await w.circle({ name: 'Yoga', repeats: 'weekly', weekday: 'thursday' });
    const seen: Array<string | undefined> = [await editionNow(w, yoga)];
    await w.approve(await w.propose(yoga, 'Please pay £8 for the class.'));
    for (const day of ['2027-01-07', '2027-01-10', '2027-01-11', '2027-01-14']) {
      await w.goTo(`${day}T10:00:00Z`);
      seen.push(await editionNow(w, yoga));
    }
    expect(seen).toEqual(['2027-01-07', '2027-01-07', '2027-01-07', '2027-01-14', '2027-01-14']);
    await w.approve(await w.propose(yoga, 'Please pay £9 for the class.'));
    expect((await w.list(yoga, 'payment')).map((f) => [f.summary, f.edition]).sort()).toEqual([['Please pay £8 for the class.', '2027-01-07'], ['Please pay £9 for the class.', '2027-01-14']]);
    // across a new year too
    await w.goTo('2027-12-27T10:00:00Z');
    expect(await editionNow(w, yoga)).toBe('2027-12-30');
    await w.goTo('2028-01-03T10:00:00Z');
    expect(await editionNow(w, yoga)).toBe('2028-01-06');
  });

  it('a monthly circle moves on at midnight on the first, in the person\'s own zone', async () => {
    const w = await start('2027-05-31T12:00:00Z');
    const club = await w.circle({ name: 'Book club', repeats: 'monthly' });
    await w.approve(await w.propose(club, 'Please pay £5 for the book.'));
    expect(await editionNow(w, club)).toBe('2027-05');
    await w.goTo('2027-05-31T22:59:00Z'); // 23:59 in London
    expect(await editionNow(w, club)).toBe('2027-05');
    await w.goTo('2027-05-31T23:01:00Z'); // 00:01 on 1 June in London, still May in UTC
    expect(await editionNow(w, club)).toBe('2027-06');
    await w.approve(await w.propose(club, 'Please pay £6 for the book.'));
    expect((await w.list(club, 'payment')).map((f) => [f.summary, f.edition]).sort()).toEqual([['Please pay £5 for the book.', '2027-05'], ['Please pay £6 for the book.', '2027-06']]);
    await w.goTo('2028-01-01T00:30:00Z');
    expect(await editionNow(w, club)).toBe('2028-01');
  });

  it('a yearly circle keeps its edition for 14 days after its date, proposes the next on the 15th, and starts it only on approval', async () => {
    const w = await start('2027-03-01T10:00:00Z');
    const ride = await w.circle({ name: 'Hydra Ride', repeats: 'yearly', firstEdition: '2027', firstDate: '2027-06-06' });
    const only2027 = [{ label: '2027', date: '2027-06-06' }];
    await w.approve(await w.propose(ride, 'Please pay £25 to enter.'));
    await w.goTo('2027-06-20T22:59:00Z'); // the 14th day after, a minute before midnight in London
    const last = await w.propose(ride, 'Rider1 has brought a mat.');
    expect(last).toMatchObject({ editions: [{ edition: '2027', assumed: true }] });
    expect(last.newEditions ?? []).toEqual([]);
    await w.reject(last);

    await w.goTo('2027-06-20T23:01:00Z'); // the 15th day, two minutes later
    const refused = await w.propose(ride, 'Rider1 has brought a mat.');
    expect(refused).toMatchObject({ editions: [{ edition: '2028', assumed: true }], newEditions: ['2028'] });
    expect(await w.editions(ride)).toEqual(only2027); // proposing starts nothing
    await w.reject(refused);
    expect(await w.editions(ride)).toEqual(only2027); // nor does saying no, however long ago it was due
    await w.goTo('2027-11-01T10:00:00Z');
    expect(await w.editions(ride)).toEqual(only2027);
    const next = await w.propose(ride, 'Please pay £30 to enter.');
    expect(next.newEditions).toEqual(['2028']);
    await w.approve(next, { newEditions: [{ edition: '2028', date: '2028-06-04' }] });
    expect(await w.editions(ride)).toEqual([...only2027, { label: '2028', date: '2028-06-04' }]);

    // each year's request is its own: the new one did not replace the old
    expect((await w.list(ride, 'payment')).map((f) => [f.summary, f.edition]).sort()).toEqual([['Please pay £25 to enter.', '2027'], ['Please pay £30 to enter.', '2028']]);
    // and round again: 2028 is a leap year, so its date and the 14 days are counted on the calendar
    await w.goTo('2028-06-18T10:00:00Z');
    expect(await editionNow(w, ride)).toBe('2028');
    await w.goTo('2028-06-19T10:00:00Z');
    expect((await w.propose(ride, 'Rider1 has brought a mat.')).newEditions).toEqual(['2029']);
  });

  it('the lists and the checks follow the date: an event comes into the year, the month and the week, and is then over', async () => {
    const w = await start('2027-01-10T10:00:00Z');
    const ride = await w.circle({ name: 'Hydra Ride', repeats: 'yearly', firstEdition: '2027', firstDate: '2027-06-06' });
    await w.approve(await w.propose(ride, 'The ride is on 6 June 2027.'));
    /** Whether the event is in /events, the long range, coming up and the Pulse. */
    const where = async (): Promise<boolean[]> => {
      const has = (texts: string[]): boolean => texts.some((t) => t.includes('The ride is on'));
      return [has((await w.list(ride, 'event')).map((f) => f.summary)), has(await w.check(ride, 'long-range')), has(await w.check(ride, 'coming-up')), has(await w.check(ride, 'pulse'))];
    };
    expect(await where()).toEqual([true, true, false, false]);
    await w.goTo('2027-05-20T10:00:00Z');
    expect(await where()).toEqual([true, true, true, false]);
    await w.goTo('2027-06-02T10:00:00Z');
    expect(await where()).toEqual([true, true, true, true]);
    await w.goTo('2027-06-07T10:00:00Z');
    expect(await where()).toEqual([false, false, false, false]);
    expect((await w.list(ride, 'event', true)).map((f) => [f.summary, f.edition])).toEqual([['The ride is on 6 June 2027.', '2027']]); // it is kept
  });
});
