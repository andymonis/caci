import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseServiceConfig } from '../../src/service/config.ts';
import { startService } from '../../src/service/service.ts';
import { assertLocalDevelopment, startTimeTool } from './app.mjs';
import { ClockError, createMovableClock, stepFrom } from './clock.mjs';
import { MARK, openFolder } from './folder.mjs';

const dirs = [];
const running = [];
afterEach(async () => {
  for (const t of running.splice(0)) await t.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'caci-time-tool-'));
  dirs.push(d);
  return d;
};
/** A time on this machine's calendar, as the clock counts in its zone. */
const local = (y, m, d, h = 10, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe('the clock', () => {
  it('a day, a week, a month and a year on keep the time of day, and a day the month has not becomes its last', () => {
    expect(stepFrom(local(2027, 1, 4), 'day')).toBe(local(2027, 1, 5));
    expect(stepFrom(local(2027, 3, 25), 'week')).toBe(local(2027, 4, 1)); // over a clock change in many zones
    expect(stepFrom(local(2027, 1, 31), 'month')).toBe(local(2027, 2, 28));
    expect(stepFrom(local(2027, 12, 31), 'month')).toBe(local(2028, 1, 31));
    expect(stepFrom(local(2028, 2, 29), 'year')).toBe(local(2029, 2, 28));
    for (const odd of ['hour', '', undefined, 'constructor']) expect(() => stepFrom(0, odd)).toThrow(ClockError);
  });

  it('keeps running between moves, starts where it was left, and is the system\'s until it is moved', () => {
    let system = local(2027, 1, 4);
    const clock = createMovableClock({ system: () => system });
    expect([clock.now(), clock.shift()]).toEqual([system, 0]);
    clock.step('week');
    system += 5000;
    expect(clock.now()).toBe(local(2027, 1, 11) + 5000);
    expect(createMovableClock({ shift: clock.shift(), system: () => system }).now()).toBe(clock.now());
  });

  it('goes to a date at the time of day it is; never back, never to a date that is not one, never too far, and then nothing moves', () => {
    const clock = createMovableClock({ system: () => local(2027, 1, 4) });
    clock.toDate('2027-06-21');
    expect(clock.now()).toBe(local(2027, 6, 21));
    for (const [date, words] of [['2027-06-21', 'only goes forward'], ['2027-06-20', 'fresh folder'], ['2027-02-30', 'like 2027-06-21'], ['21/06/2027', 'like 2027-06-21'], [5, 'like 2027-06-21'], ['2100-01-01', 'no further than']]) expect(() => clock.toDate(date), String(date)).toThrow(words);
    expect(clock.now()).toBe(local(2027, 6, 21));
  });
});

describe('its folder', () => {
  it('is made once, marked as the tool\'s own, and keeps how far on the clock is', () => {
    const dir = join(temp(), 'mine');
    const first = openFolder(dir, '/nowhere/data');
    expect([first.shift, readdirSync(dir)]).toEqual([0, [MARK]]);
    first.save(1234.4);
    expect(openFolder(dir, '/nowhere/data').shift).toBe(1234);
    expect(readdirSync(dir)).toEqual([MARK]);
  });

  it('is never the app\'s own data, inside it, or any folder with something in it that the tool did not make', () => {
    const root = temp();
    const data = join(root, 'data');
    mkdirSync(data);
    writeFileSync(join(data, 'users.db'), 'real');
    for (const path of [data, `${data}/`, join(data, 'time'), join(root, 'other', '..', 'data')]) expect(openFolder(path, data).problem, path).toContain("the app's own data");
    expect(openFolder(data, '/nowhere/data').problem).toContain('was not made by this tool');
    expect(readdirSync(data)).toEqual(['users.db']);
    expect(existsSync(join(data, 'time'))).toBe(false);
  });

  it('with a mark that cannot be read it is refused, as its data may be from later', () => {
    const dir = temp();
    for (const text of ['{', '{}', '{"shift":-1}', '{"shift":"5"}']) {
      writeFileSync(join(dir, MARK), text);
      expect(openFolder(dir, '/nowhere/data').problem, text).toContain('cannot be read');
    }
  });
});

describe('the tool', () => {
  const lib = { startService, parseServiceConfig };
  async function start(path = temp()) {
    const folder = openFolder(path, '/nowhere/data');
    const tool = await startTimeTool(lib, { folder });
    running.push(tool);
    const post = async (body, headers = {}) => {
      const r = await fetch(`${tool.controlUrl}api/time`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
      return { status: r.status, json: await r.json() };
    };
    let cookie = '';
    const call = async (method, route, body) => {
      const r = await fetch(new URL(route, tool.appUrl), { method, headers: { 'content-type': 'application/json', cookie }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      const text = await r.text();
      return { status: r.status, json: text === '' ? undefined : JSON.parse(text) };
    };
    return { tool, post, call, path };
  }
  const PW = 'correct horse 7 staple';
  const status = async (call) => (await call('POST', '/api/status', { check: 'pulse' })).json.status;

  it('moves the real service\'s time from its page, stays signed in over months, and goes on from there at the next start', async () => {
    const { tool, post, call, path } = await start();
    await call('POST', '/api/register', { username: 'ann', displayName: 'Ann', password: PW });
    expect((await call('POST', '/api/login', { username: 'ann', password: PW })).status).toBe(200);
    expect(Math.abs((await status(call)).generatedAt - Date.now())).toBeLessThan(60_000);
    for (const step of ['day', 'week', 'month', 'month']) expect((await post({ step })).status).toBe(200);
    const moved = await status(call); // still signed in
    expect(moved.generatedAt - Date.now()).toBeGreaterThan(60 * 86_400_000);
    expect(Math.abs(moved.generatedAt - tool.now())).toBeLessThan(60_000);
    expect(moved.mode).toBe('demo');
    const at = tool.now();
    await running.pop().close();
    const again = await start(path);
    expect(again.tool.now() - at).toBeGreaterThanOrEqual(0);
    expect(again.tool.now() - at).toBeLessThan(60_000);
  }, 20_000);

  it('refuses to go back or anything it does not know, in words, and nothing moves', async () => {
    const { tool, post } = await start();
    const before = tool.now();
    const back = await post({ date: '2020-01-01' });
    expect([back.status, back.json.error]).toEqual([400, expect.stringContaining('start again with a fresh folder')]);
    for (const body of [{}, { step: 'hour' }, { step: 'day', date: '2030-01-01' }, { shift: 5 }, [], null, 'day']) expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    expect((await post({ step: 'day' }, { origin: 'http://evil.example' })).status).toBe(403);
    expect(tool.now() - before).toBeLessThan(60_000);
  });

  it('serves its page, which says what does not follow a move; the app itself has no such route', async () => {
    const { tool, call } = await start();
    const page = await (await fetch(tool.controlUrl)).text();
    for (const words of ['only goes forward', 'daily clean-ups', 'fresh folder', 'signs you out']) expect(page).toContain(words);
    expect((await fetch(`${tool.controlUrl}app.js`)).status).toBe(200);
    expect((await call('POST', '/api/time', { step: 'day' })).status).toBe(404);
  });

  it('takes nothing from the environment but its ports and folder, and refuses to run in production', () => {
    expect(readFileSync(new URL('app.mjs', import.meta.url), 'utf8').match(/process\.env/g)).toHaveLength(1); // only the check for production
    expect(() => assertLocalDevelopment({ NODE_ENV: 'production' })).toThrow('must not run');
    expect(() => assertLocalDevelopment({})).not.toThrow();
  });
});
