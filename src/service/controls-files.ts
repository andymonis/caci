import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { err, ok, type Result } from '../graph_store/index.js';
import { parseVerbs, VERBS_FILE, type Verbs } from '../caci/index.js';
import { CAPABILITIES, CONTROL_FILES, createLlmConfig, EFFORTS, parseControls, type Capability, type Controls, type Effort } from '../llm/index.js';

// Reading the controls folder (R-012). The LLM component's controls model is pure and is given the text of the
// six files; reading them is the service's and the dev tools' job. Exactly the six names are read, each through a
// real directory and an ordinary file, and nothing else in the folder is ever opened.

const MAX_BYTES = 20_000;

/** The `controls/` folder beside the code, found the same way from source and from a build. */
export function defaultControlsDir(): string {
  return fileURLToPath(new URL('../../controls/', import.meta.url));
}

/**
 * Reads the six controls files from `dir` and checks them. Every problem is returned at once, each naming the
 * file; a missing folder is one problem. Never throws.
 */
export function loadControlsFolder(dir: string): Result<Controls, readonly string[]> {
  try {
    let top;
    try {
      top = lstatSync(dir);
    } catch {
      return err([`the controls folder ${dir} does not exist`]);
    }
    if (!top.isDirectory()) return err([`the controls folder ${dir} is not a folder`]);

    const problems: string[] = [];
    const files: Record<string, string> = {};
    for (const name of CONTROL_FILES) {
      const folder = name.split('/')[0] as string;
      let folderStat;
      try {
        folderStat = lstatSync(join(dir, folder));
      } catch {
        problems.push(`${name}: is missing (there is no folder "${folder}" in ${dir})`);
        continue;
      }
      if (!folderStat.isDirectory()) {
        problems.push(`${name}: "${folder}" in ${dir} is not an ordinary folder`);
        continue;
      }
      const path = join(dir, ...name.split('/'));
      let stat;
      try {
        stat = lstatSync(path);
      } catch {
        problems.push(`${name}: is missing in ${dir}`);
        continue;
      }
      if (!stat.isFile()) {
        problems.push(`${name}: is not an ordinary file`);
        continue;
      }
      if (stat.size > MAX_BYTES) {
        problems.push(`${name}: ${stat.size} bytes, over the limit of ${MAX_BYTES}`);
        continue;
      }
      try {
        files[name] = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
      } catch {
        problems.push(`${name}: is not valid UTF-8 text`);
      }
    }
    if (problems.length > 0) return err(problems);
    const parsed = parseControls(files);
    return parsed.ok ? ok(parsed.value) : err(parsed.error);
  } catch {
    return err([`the controls folder ${dir} could not be read`]);
  }
}

/** The longest check text: the same as the longest status request the API accepts (R-016 D21, R-018 D10). */
export const MAX_PULSE_CHARS = 500;

/** The three server-held check texts (R-018 D10): the file of each and the name the API and the pages use. */
export const CHECK_FILES = Object.freeze({ pulse: 'pulse.txt', 'coming-up': 'coming-up.txt', 'long-range': 'long-range.txt' } as const);
export type CheckName = keyof typeof CHECK_FILES;
export const CHECK_NAMES = Object.freeze(Object.keys(CHECK_FILES) as CheckName[]);

/**
 * Reads one check text from the controls folder (R-016 D21): the predefined request a check button sends. One ordinary
 * file, strict UTF-8, trimmed, one paragraph of plain text, 1 to 500 characters. Every problem names the file; never throws.
 */
function loadCheckText(dir: string, file: string): Result<string, readonly string[]> {
  const path = join(dir, file);
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return err([`${file}: is missing in ${dir}`]);
  }
  if (!stat.isFile()) return err([`${file}: is not an ordinary file`]);
  if (stat.size > 4 * MAX_PULSE_CHARS + 16) return err([`${file}: ${stat.size} bytes, too long (the text may be at most ${MAX_PULSE_CHARS} characters)`]);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)).trim();
  } catch {
    return err([`${file}: is not valid UTF-8 text`]);
  }
  if (text === '') return err([`${file}: is empty`]);
  if ([...text].length > MAX_PULSE_CHARS) return err([`${file}: ${[...text].length} characters, over the limit of ${MAX_PULSE_CHARS}`]);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/.test(text)) return err([`${file}: must be one paragraph of plain text (no line breaks or control characters)`]);
  return ok(text);
}

/** Reads `pulse.txt` (the week check): see `loadCheckText`. */
export function loadPulseText(dir: string): Result<string, readonly string[]> {
  return loadCheckText(dir, CHECK_FILES.pulse);
}

/** The three check texts, by name. */
export type CheckTexts = Readonly<Record<CheckName, string>>;

/**
 * Reads `pulse.txt`, `coming-up.txt` and `long-range.txt` (R-018 D10). Every problem of every file is reported, each naming
 * its file; one bad file gives no texts. Never throws.
 */
export function loadCheckTexts(dir: string): Result<CheckTexts, readonly string[]> {
  const texts: Partial<Record<CheckName, string>> = {};
  const problems: string[] = [];
  for (const name of CHECK_NAMES) {
    const r = loadCheckText(dir, CHECK_FILES[name]);
    if (r.ok) texts[name] = r.value;
    else problems.push(...r.error);
  }
  return problems.length > 0 ? err(problems) : ok(Object.freeze({ ...texts }) as CheckTexts);
}

/** The longest verbs file (R-025 D9): twenty short verbs fit in well under this. */
export const MAX_VERBS_BYTES = 8_000;

/**
 * Reads `controls/verbs.json` (R-025 D9): one ordinary file, strict UTF-8, at most 8,000 bytes, checked by `parseVerbs`.
 * Every problem names the file; never throws.
 */
export function loadVerbs(dir: string): Result<Verbs, readonly string[]> {
  const text = readJsonText(dir, VERBS_FILE, MAX_VERBS_BYTES);
  return text.ok ? parseVerbs(text.value) : text;
}

function readJsonText(dir: string, file: string, maxBytes: number): Result<string, readonly string[]> {
  const path = join(dir, file);
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return err([`${file}: is missing in ${dir}`]);
  }
  if (!stat.isFile()) return err([`${file}: is not an ordinary file`]);
  if (stat.size > maxBytes) return err([`${file}: ${stat.size} bytes, over the limit of ${maxBytes}`]);
  try {
    return ok(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)));
  } catch {
    return err([`${file}: is not valid UTF-8 text`]);
  }
}

/** Which model does each job, and how much it thinks (T-499, T-500). */
export const MODELS_FILE = 'models.json';
const MAX_MODELS_BYTES = 2_000;
/** Anthropic's model ids, the only provider there is: `claude-opus-5-6`, not "opus 5.6". Whether the id exists only a call can tell. */
const MODEL_ID = /^claude-[a-z0-9]+(-[a-z0-9]+)+$/;
/** These refuse a request that sets an effort. */
const NO_EFFORT = /^claude-(haiku|sonnet)-4-5(-|$)/;
const DEFAULT_EFFORT: Effort = 'medium';

/** The model of one job and its effort; none only for a model that takes none. */
export interface JobModel {
  readonly model: string;
  readonly effort?: Effort;
}
export type JobModels = Readonly<Record<Capability, JobModel>>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads `controls/models.json`: for each job, `categorise` (filing notes) and `status` (answers and checks), the exact model id
 * and optionally its `effort` (medium if left out). Used by the real model only. Every problem names the file; never throws.
 */
export function loadModels(dir: string): Result<JobModels, readonly string[]> {
  const text = readJsonText(dir, MODELS_FILE, MAX_MODELS_BYTES);
  if (!text.ok) return text;
  let given: unknown;
  try {
    given = JSON.parse(text.value);
  } catch {
    return err([`${MODELS_FILE}: is not valid JSON`]);
  }
  if (!isObject(given)) return err([`${MODELS_FILE}: must be an object with "${CAPABILITIES.join('" and "')}"`]);
  const jobs = new Map(Object.entries(given));
  const problems: string[] = [];
  const bad = (message: string): void => void problems.push(`${MODELS_FILE}: ${message}`);
  for (const key of jobs.keys()) if (!(CAPABILITIES as readonly string[]).includes(key)) bad(`unknown field ${JSON.stringify(key)} (known: ${CAPABILITIES.join(', ')})`);
  const routes: Partial<Record<Capability, JobModel>> = {};
  for (const job of CAPABILITIES) {
    const entry = jobs.get(job);
    if (!isObject(entry)) {
      bad(`"${job}" ${entry === undefined ? 'is missing' : 'must be an object'}, like { "model": "claude-opus-5-6", "effort": "medium" }`);
      continue;
    }
    const { model, effort, ...extra } = entry;
    for (const key of Object.keys(extra)) bad(`"${job}" has an unknown field ${JSON.stringify(key)} (known: model, effort)`);
    if (typeof model !== 'string' || model.length > 100 || !MODEL_ID.test(model)) {
      bad(`the "model" of "${job}" must be a model id as Anthropic writes it, for example "claude-opus-5-6"`);
      continue;
    }
    const known = EFFORTS.find((e) => e === effort);
    if (effort !== undefined && known === undefined) bad(`the "effort" of "${job}" must be one of ${EFFORTS.join(', ')}`);
    else if (effort !== undefined && NO_EFFORT.test(model)) bad(`"${job}": ${model} takes no "effort"; leave it out`);
    else routes[job] = Object.freeze(NO_EFFORT.test(model) ? { model } : { model, effort: known ?? DEFAULT_EFFORT });
  }
  if (problems.length > 0) return err(problems);
  const config = createLlmConfig({ capabilities: routes });
  return config.ok ? ok(Object.freeze({ ...routes }) as JobModels) : err([`${MODELS_FILE}: ${config.error.message}`]);
}

/**
 * The doctor's second controls check: the three check texts, the verbs file and the models file, every problem reported (R-025 D9, T-499).
 * On success it gives the check texts. Never throws.
 */
export function loadOtherControls(dir: string): Result<CheckTexts, readonly string[]> {
  const texts = loadCheckTexts(dir);
  const verbs = loadVerbs(dir);
  const models = loadModels(dir);
  if (texts.ok && verbs.ok && models.ok) return texts;
  return err([...(texts.ok ? [] : texts.error), ...(verbs.ok ? [] : verbs.error), ...(models.ok ? [] : models.error)]);
}
