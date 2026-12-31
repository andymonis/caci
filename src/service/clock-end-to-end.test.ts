import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDemoModelClient, type ModelRequest } from '../llm/index.js';
import { baseConfig } from './service.test-util.js';
import { startService, type RunningService } from './service.js';

// The whole service runs on one clock (T-481), so what happens over weeks and years can be tested without waiting for it.

const PW = 'correct horse 7 staple';
const YEAR = 366 * 86_400_000;
let dir: string | undefined;
let service: RunningService | undefined;
afterEach(async () => {
  await service?.close();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  service = undefined;
  dir = undefined;
});

/** The real service with one person signed in; `asked` is everything the model was sent. */
async function start(clock?: () => number) {
  dir = mkdtempSync(join(tmpdir(), 'caci-clock-'));
  const asked: ModelRequest[] = [];
  const demo = createDemoModelClient();
  service = await startService(baseConfig(dir), { llmClient: { complete: (r) => (asked.push(r), demo.complete(r)) }, ...(clock === undefined ? {} : { clock }) });
  const { port } = service;
  let cookie = '';
  const call = async (method: string, path: string, body: unknown): Promise<{ status: number; json: any }> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json', ...(cookie === '' ? {} : { cookie }) }, body: JSON.stringify(body) });
    cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const text = await r.text();
    return { status: r.status, json: text === '' ? undefined : JSON.parse(text) };
  };
  await call('POST', '/api/register', { username: 'ann', displayName: 'Ann', password: PW });
  await call('POST', '/api/login', { username: 'ann', password: PW });
  return { call, asked };
}
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const told = (r: ModelRequest | undefined): string => [r?.system ?? '', ...(r?.messages ?? []).map((m) => m.content)].join('\n');

describe('one clock for the whole service', () => {
  it('a clock a year ahead is "now" in what the model is asked: filing, a question and the three checks', async () => {
    const clock = (): number => Date.now() + YEAR;
    const { call, asked } = await start(clock);
    const year = dayOf(clock()).slice(0, 4);
    expect(year).not.toBe(dayOf(Date.now()).slice(0, 4));
    expect((await call('POST', '/api/capture/propose', { text: 'The boiler is serviced.' })).status).toBe(201);
    expect(told(asked.at(-1))).toContain(dayOf(clock()));
    for (const body of [{ text: 'What is on?' }, { check: 'pulse' }, { check: 'coming-up' }, { check: 'long-range' }]) {
      const before = asked.length;
      const r = await call('POST', '/api/status', body);
      expect(r.status, JSON.stringify(body)).toBe(200);
      expect(asked.length).toBeGreaterThan(before);
      const { meta } = asked.at(-1) as ModelRequest;
      expect(meta?.capability === 'status' && dayOf(meta.now), JSON.stringify(body)).toBe(dayOf(clock()));
      expect(told(asked.at(-1)), JSON.stringify(body)).toContain(year);
      expect(dayOf(r.json.status.generatedAt)).toBe(dayOf(clock()));
    }
  });

  it('with none given it is the system clock', async () => {
    const { call, asked } = await start();
    expect((await call('POST', '/api/status', { check: 'pulse' })).status).toBe(200);
    const { meta } = asked.at(-1) as ModelRequest;
    expect(Math.abs((meta?.capability === 'status' ? meta.now : 0) - Date.now())).toBeLessThan(60_000);
  });

  it('nothing outside the process can set it: no setting, route or command names a clock', () => {
    const src = new URL('../', import.meta.url);
    for (const folder of ['api', 'service']) {
      for (const file of readdirSync(new URL(`${folder}/`, src)).filter((f) => f.endsWith('.ts') && !/\.test(-util)?\.ts$/.test(f))) {
        const text = readFileSync(new URL(`${folder}/${file}`, src), 'utf8');
        expect(text, `${folder}/${file}`).not.toMatch(/['"`][^'"`\n]*(?:CACI_(?:CLOCK|NOW|TIME)|\/api\/(?:clock|time|now))/);
      }
    }
    expect(readFileSync(new URL('service/cli.ts', src), 'utf8')).not.toMatch(/\bclock\b/); // what `npm run serve` starts gives none
  });
});
