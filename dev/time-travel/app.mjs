// Local development tool: the real CaCi service on a clock you can move, with a small page to move it (T-483). It is never published and
// never part of the service: the service only accepts a clock from the program that starts it, and this is such a program. Both servers
// listen on this machine only, and the model is always the free demo one.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalDevelopment as assertLocal, createLoopbackServer, HttpError } from '../shared/server-kit.mjs';
import { ClockError, createMovableClock, STEPS } from './clock.mjs';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), 'public');
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
};
/** Logins that outlast most jumps, and room to file and ask as much as a check needs. Everything else is as shipped, the retention included. */
const SETTINGS = Object.freeze({ CACI_BIND: '127.0.0.1', CACI_LLM: 'demo', CACI_JOIN_LINKS: 'true', CACI_SESSION_IDLE_DAYS: '365', CACI_SESSION_DAYS: '365', CACI_PROPOSALS_PER_HOUR: '10000', CACI_STATUS_PER_HOUR: '1000' });

/** Refuses to run anywhere that looks like a deployment. */
export const assertLocalDevelopment = (env = process.env) => assertLocal('The time tool', env);

/**
 * Starts both. `lib` is `{ startService, parseServiceConfig }`, from the build or (in tests) the sources; `folder` is an opened folder of
 * the tool's own. The settings come from here and from nowhere else, so nothing in the environment can point it at real data or a real model.
 */
export async function startTimeTool(lib, { folder, appPort = 0, controlPort = 0, system, onWarning = () => undefined }) {
  const clock = createMovableClock({ shift: folder.shift, ...(system === undefined ? {} : { system }) });
  const config = lib.parseServiceConfig({ ...SETTINGS, CACI_PORT: String(appPort), CACI_DATA_DIR: folder.dir });
  if (!config.ok) throw new Error(config.error.map((e) => `${e.variable}: ${e.message}`).join('; '));
  const service = await lib.startService(config.value, { clock: clock.now, onWarning });
  // `localhost`, not 127.0.0.1: a browser keeps cookies by name and not by port, so this login does not end the one in your own app
  const appUrl = `http://localhost:${service.port}/`;
  const state = () => ({ now: clock.now(), moved: clock.shift() > 0, appUrl });

  const control = createLoopbackServer({
    files: FILES,
    publicDir: PUBLIC_DIR,
    api: async (req, res, url, kit) => {
      if (url.pathname !== '/api/time') throw new HttpError(404, 'no such API route');
      if (req.method === 'GET') return kit.send(res, 200, state());
      if (req.method !== 'POST') throw new HttpError(405, 'use GET or POST');
      const body = await kit.readJson(req);
      const keys = typeof body === 'object' && body !== null && !Array.isArray(body) ? Object.keys(body) : [];
      if (keys.length !== 1 || !['step', 'date'].includes(keys[0])) throw new HttpError(400, `send { step } (${STEPS.join(', ')}) or { date }`);
      try {
        if (keys[0] === 'step') clock.step(body.step);
        else clock.toDate(body.date);
      } catch (error) {
        if (error instanceof ClockError) throw new HttpError(400, error.message);
        throw error;
      }
      folder.save(clock.shift());
      return kit.send(res, 200, state());
    },
  });
  let port;
  try {
    port = await control.listen(controlPort);
  } catch (error) {
    await service.close();
    throw error;
  }
  return Object.freeze({
    appUrl,
    controlUrl: `http://127.0.0.1:${port}/`,
    now: clock.now,
    async close() {
      await control.close();
      await service.close();
    },
  });
}
