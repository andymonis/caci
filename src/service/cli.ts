import { readAnthropicKey } from '../llm/index.js';
import type { JobModel } from './controls-files.js';
import type { ReconcileReport, ScopesResult } from '../scopes/index.js';
import { parseServiceConfig, type ConfigError } from './config.js';
import { startService, type RunningService } from './service.js';

export interface ServeIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

export type ServeResult = { readonly code: 0; readonly service: RunningService } | { readonly code: 1 | 2 };

const describe = (errors: readonly ConfigError[]): string => errors.map((e) => `  ${e.variable}: ${e.message}`).join('\n');

/** What to tell the operator about a reconcile of circle graphs: nothing when nothing was done. */
export function describeReconcile(result: ScopesResult<ReconcileReport>): { out?: string; err: string[] } {
  if (!result.ok) return { err: ['Warning: could not check that every circle has its notes graph and no graph is left over; it will be tried again.\n'] };
  const { created, dropped, skipped } = result.value;
  return {
    ...(created.length > 0 || dropped.length > 0 ? { out: `Circle graphs brought in step: ${created.length} made, ${dropped.length} removed.\n` } : {}),
    err: skipped.length > 0 ? [`Warning: ${skipped.length} circle graphs belong to no circle but were not removed (more than the safety limit); look at the data before removing them.\n`] : [],
  };
}

const describeModel = (m: JobModel): string => (m.effort === undefined ? m.model : `${m.model} (effort ${m.effort})`);

/**
 * What `npm run serve` does, with the environment and the output passed in so it can be tested:
 * read the settings, start the service, say where it is. Exit code 2 means the settings are wrong,
 * 1 means it could not start; in both nothing is left running. Prints nothing secret.
 */
export async function serve(env: Readonly<Record<string, string | undefined>>, io: ServeIo): Promise<ServeResult> {
  const config = parseServiceConfig(env);
  if (!config.ok) {
    io.stderr(`The settings are not valid:\n${describe(config.error)}\n`);
    return { code: 2 };
  }
  try {
    // the key is read here, when the model starts, and goes to the client only: it is not in the settings and is never printed
    const key = config.value.llm === 'anthropic' ? readAnthropicKey(env) : undefined;
    if (key !== undefined && !key.ok) throw new Error(key.error.message);
    const service = await startService(config.value, {
      ...(key?.ok === true ? { apiKey: key.value } : {}),
      onWarning: (message) => io.stderr(`Warning: ${message}.\n`),
      onReconcile: (result) => {
        const said = describeReconcile(result);
        if (said.out !== undefined) io.stdout(said.out);
        for (const line of said.err) io.stderr(line);
      },
    });
    const shown = service.host.includes(':') ? `[${service.host}]` : service.host;
    io.stdout(`Listening on http://${shown}:${service.port}\n`);
    io.stdout(`Open http://${shown}:${service.port}/ in a browser to register and sign in (the back office is at /admin).\n`);
    io.stdout(`Data is kept in ${service.dataDir} (graphs.db and users.db, not encrypted).\n`);
    io.stdout(`Model instructions and limits: ${service.controlsDir} (six text files).\n`);
    io.stdout(
      config.value.llm === 'anthropic'
        ? "Model: Anthropic (the real model). Every account's notes, and the names of their categories, are sent to Anthropic, and nothing is anonymised.\n" +
            `Models (controls/models.json): ${describeModel(service.models.categorise)} files the notes, ${describeModel(service.models.status)} answers.\n`
        : 'Model: the free demo model. Nothing leaves this machine.\n',
    );
    io.stdout(config.value.allowRegistration ? 'Registration is open: the first account made becomes the admin, so register yourself first.\n' : 'Registration is closed.\n');
    if (!config.value.cookieSecure) io.stdout('Session cookies are not marked Secure: use this on this machine only, or behind HTTPS.\n');
    return { code: 0, service };
  } catch (cause) {
    io.stderr(`Could not start: ${cause instanceof Error ? cause.message : String(cause)}\n`);
    return { code: 1 };
  }
}
