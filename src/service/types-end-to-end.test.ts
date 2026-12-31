import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDemoModelClient, type ModelClient } from '../llm/index.js';
import { baseConfig } from './service.test-util.js';
import { startService, type RunningService } from './service.js';

// The kinds of fact (R-031, Y1) as a team uses them, over the real service on real SQLite files and real HTTP. The free demo model files the
// notes, but each fact comes back in the full form the real one is held to: a type always, and a date or null.

const PW = 'correct horse 7 staple';
const NOW = Date.parse('2027-01-04T10:00:00Z');
let dir: string | undefined;
let service: RunningService | undefined;
afterEach(async () => {
  await service?.close();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  service = undefined;
  dir = undefined;
});

/** The demo model in the real one's form. `asked` counts the calls; `down` makes it unreachable. */
function model() {
  const demo = createDemoModelClient();
  const state = { asked: 0, down: false };
  const client: ModelClient = {
    async complete(request) {
      state.asked++;
      if (state.down) throw new Error('unreachable');
      const r = await demo.complete(request);
      if (!r.ok || r.value.output.kind !== 'json' || request.meta?.capability !== 'categorise') return r;
      const value = structuredClone(r.value.output.value) as { ops: Array<{ partition?: string; data?: Record<string, unknown> }> };
      for (const op of value.ops) if (op.partition === 'item') op.data = { type: 'note', when: null, ...op.data };
      return { ...r, value: { ...r.value, output: { kind: 'json', value: value as never } } };
    },
  };
  return { client, state };
}

describe('the kinds of fact, from the note to the lists', () => {
  it('a team files its issues, corrects a kind before and after filing, and finds each in its list with no model, after a restart too', async () => {
    dir = mkdtempSync(join(tmpdir(), 'caci-types-e2e-'));
    const { client, state } = model();
    const open = () => startService(baseConfig(dir as string), { llmClient: client, clock: () => NOW });
    service = await open();
    const person = () => {
      let cookie = '';
      return async (method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> => { // eslint-disable-line @typescript-eslint/no-explicit-any
        const r = await fetch(`http://127.0.0.1:${(service as RunningService).port}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie === '' ? {} : { cookie }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
        const text = await r.text();
        return { status: r.status, json: text === '' ? undefined : JSON.parse(text) };
      };
    };
    const [ann, bob, eve] = [person(), person(), person()];
    for (const [call, username] of [[ann, 'ann'], [bob, 'bob'], [eve, 'eve']] as const) {
      await call('POST', '/api/register', { username, displayName: username, password: PW });
      expect((await call('POST', '/api/login', { username, password: PW })).status).toBe(200);
    }
    const ride = (await ann('POST', '/api/circles', { name: 'Kestrel Ride', visibility: 'shared' })).json.circle.id as string;
    await ann('POST', `/api/circles/${ride}/invitations`, { username: 'bob', role: 'member' });
    expect((await bob('POST', `/api/invitations/${(await bob('GET', '/api/invitations')).json.items[0].id}/accept`)).status).toBe(200);

    const scope = { kind: 'circle', circleId: ride };
    const propose = async (text: string) => {
      const r = await ann('POST', '/api/capture/propose', { text, scope });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      return r.json.proposal as { id: string; types: Array<{ fact: number; summary: string; type: string }> };
    };
    const approve = async (id: string, body: unknown = {}) => expect((await ann('POST', `/api/capture/proposals/${id}/approve`, body)).status).toBe(200);
    const list = async (type: string, who = ann) => (await who('GET', `/api/facts?type=${type}&scope=circle:${ride}`)).json.items as Array<{ id: string; summary: string; date?: string }>;
    const words = async (type: string, who = ann) => (await list(type, who)).map((f) => f.summary);

    // TY-AC-01: each issue is an open task of its own; what the ride is, and where, are notes
    await approve((await propose('The Kestrel Ride is for charity. It starts at Mill Road.')).id);
    await approve((await propose('Insurance needs to be arranged. Toilets need to be resolved.')).id);
    // TY-AC-11: a half-formed thought is filed as a note, with nothing asked
    const thought = await propose('Maybe a night ride one year?');
    expect(thought.types.map((t) => t.type)).toEqual(['note']);
    await approve(thought.id);
    expect((await words('task')).sort()).toEqual(['Insurance needs to be arranged.', 'Toilets need to be resolved.']);

    // an amount and the day to pay it by are one row, dated and due (D34)
    await approve((await propose('Entry is £25, please pay by 31 January 2027.')).id);
    expect(await list('payment')).toMatchObject([{ summary: 'Entry is £25, please pay by 31 January 2027.', date: '31 Jan 2027 (due)' }]);

    // a wrong kind is put right before filing, and another after it (TY-AC-12)
    const wrong = await propose('Somebody could ask the parish about parking.');
    expect(wrong.types).toMatchObject([{ fact: 1, type: 'note' }]);
    await approve(wrong.id, { types: [{ fact: 1, type: 'task' }] });
    expect(await words('task', bob)).toContain('Somebody could ask the parish about parking.'); // for everyone in the circle
    const toilets = (await list('task')).find((f) => f.summary === 'Toilets need to be resolved.') as { id: string };
    const retype = { scope, id: toilets.id, type: 'question' };
    expect((await bob('POST', '/api/facts/type', retype)).status).toBe(403); // a member may not (TY-AC-08)
    const madeUp = await eve('POST', '/api/facts/type', { ...retype, scope: { kind: 'circle', circleId: 'c9999999999999999' } });
    expect(await eve('POST', '/api/facts/type', retype)).toEqual(madeUp);
    expect((await ann('POST', '/api/facts/type', retype)).status).toBe(200);
    expect(await words('question')).toEqual(['Toilets need to be resolved.']);
    expect(await words('task')).not.toContain('Toilets need to be resolved.');

    // the lists ask no model, and work when there is none (TY-08); nor does a restart change them
    const before = state.asked;
    state.down = true;
    await (service as RunningService).close();
    service = await open();
    expect((await words('task', bob)).sort()).toEqual(['Insurance needs to be arranged.', 'Somebody could ask the parish about parking.']);
    expect(await words('question', bob)).toEqual(['Toilets need to be resolved.']);
    expect(await words('event')).toEqual([]);
    expect(state.asked).toBe(before);
    expect((await ann('POST', '/api/capture/propose', { text: 'A note.', scope })).status).toBeGreaterThanOrEqual(500); // it really is down
  });
});
