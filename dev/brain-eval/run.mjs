// `npm run brain-eval`: see README.md. The API key (if any) is read here from ANTHROPIC_API_KEY and never printed or saved.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalDevelopment } from '../shared/server-kit.mjs';
import { loadControlsOrThrow } from '../shared/controls.mjs';
import { main } from './cli.mjs';
import { loadBuiltPieces } from './built-pieces.mjs';
import { loadScenarios } from './scenario.mjs';

assertLocalDevelopment('The brain evaluation');

const { lib, controlsFiles } = await loadBuiltPieces();

const controller = new AbortController();
process.once('SIGINT', () => {
  process.stderr.write('\nStopping after the current call…\n');
  controller.abort();
});

process.exitCode = await main({
  argv: process.argv.slice(2),
  env: process.env,
  lib,
  defaultControls: loadControlsOrThrow(controlsFiles),
  defaultScenarios: fileURLToPath(new URL('./scenarios', import.meta.url)),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  signal: controller.signal,
  loadControls: async (dir) => {
    const result = controlsFiles.loadControlsFolder(resolve(dir));
    return result.ok ? { ok: true, value: result.value } : { ok: false, problems: result.error };
  },
  loadScenarios: async (dir) => loadScenarios(resolve(dir)),
  readJson: async (file) => JSON.parse(await readFile(resolve(file), 'utf8')),
  save: async (dir, name, json) => {
    await mkdir(dir, { recursive: true });
    const path = join(dir, name);
    await writeFile(path, `${JSON.stringify(json, null, 2)}\n`);
    return path;
  },
});
