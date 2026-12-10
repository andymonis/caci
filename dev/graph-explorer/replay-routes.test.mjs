import { afterEach, describe, expect, it } from 'vitest';
import * as library from '../../src/graph_store/index.ts';
import { createMemoryAdapter } from '../../src/graph_store/adapters/memory/index.ts';
import { createApp } from './app.mjs';

let app;
afterEach(() => app?.close());

const SCENARIOS = [{ id: 'meds', title: 'Meds', description: 'd', notes: 3, questions: 3 }];

async function start(replay) {
  app = createApp({ ...library, createMemoryAdapter }, replay === undefined ? {} : { replay });
  const port = await app.listen(0);
  return async (path, method = 'GET', body) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, json: await response.json() };
  };
}

describe('the replay routes', () => {
  it('do not exist when the replay is not switched on, and the rest works', async () => {
    const call = await start();
    expect((await call('/api/replay/status')).status).toBe(404);
    expect((await call('/api/graphs')).status).toBe(200);
  });

  it('list the scenarios and say the real model is off unless the server was started with it', async () => {
    const call = await start({ scenarios: SCENARIOS, realAvailable: false, run: async () => ({}) });
    expect((await call('/api/replay/status')).json).toEqual({ ok: true, value: { scenarios: SCENARIOS, network: { available: false } } });
  });

  it('run a scenario and return its trace, marked demo or real', async () => {
    const calls = [];
    const call = await start({ scenarios: SCENARIOS, realAvailable: true, run: async (args) => (calls.push(args), { scenario: args.scenario, replace: args.replace, events: [{ type: 'end', aborted: false }], aborted: false }) });
    const demo = await call('/api/replay/run', 'POST', { scenario: 'meds', replace: true });
    expect(demo.json).toMatchObject({ ok: true, value: { scenario: 'meds', replace: true, mode: 'demo' } });
    const real = await call('/api/replay/run', 'POST', { scenario: 'meds', replace: false, network: true });
    expect(real.json.value.mode).toBe('real');
    expect(calls).toEqual([{ scenario: 'meds', replace: true, network: false }, { scenario: 'meds', replace: false, network: true }]);
  });

  it('refuse the real model when it is off, unknown scenarios, unknown fields and wrong types', async () => {
    let ran = 0;
    const call = await start({ scenarios: SCENARIOS, realAvailable: false, run: async () => (ran++, {}) });
    expect((await call('/api/replay/run', 'POST', { scenario: 'meds', replace: true, network: true })).status).toBe(409);
    expect((await call('/api/replay/run', 'POST', { scenario: 'nope', replace: true })).status).toBe(400);
    expect((await call('/api/replay/run', 'POST', { scenario: 'meds', replace: 'yes' })).status).toBe(400);
    expect((await call('/api/replay/run', 'POST', { scenario: 'meds', replace: true, extra: 1 })).status).toBe(400);
    expect(ran).toBe(0);
  });

  it('run one replay at a time', async () => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const call = await start({ scenarios: SCENARIOS, realAvailable: false, run: async () => (await gate, { scenario: 'meds', replace: true, events: [], aborted: false }) });
    const first = call('/api/replay/run', 'POST', { scenario: 'meds', replace: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await call('/api/replay/run', 'POST', { scenario: 'meds', replace: true })).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect((await call('/api/replay/run', 'POST', { scenario: 'meds', replace: true })).status).toBe(200);
  });

  it('serve the replay script', async () => {
    const call = await start();
    expect((await call('/replay.js').catch(() => ({}))).status).toBeUndefined(); // the body is JavaScript, not JSON
    const port = app.server.address().port;
    const r = await fetch(`http://127.0.0.1:${port}/replay.js`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/javascript');
  });
});
