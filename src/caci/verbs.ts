import { err, ok, type Result } from '../graph_store/index.js';

// The verb vocabulary (R-025 D9): what a person can say about a fact they have dealt with. The operator's file
// `controls/verbs.json` is read at start-up; this module checks its text and is pure. A verb names an effect;
// it never calls anything outside CaCi (D4). Every problem is returned at once, each naming the file.

/** What a verb does to the fact (R-025 D10): `clear` hides it for the person (or deletes it in their own brain); `remove` deletes it, owner only;
 * `close` finishes it for everyone (R-031 D4), for an owner or a manager, and can be undone. */
export type VerbEffect = 'clear' | 'close' | 'remove';

export interface Verb {
  readonly name: string;
  readonly effect: VerbEffect;
  /** One line, used in the thread when the verb is applied. */
  readonly help: string;
  /** What its button says (R-025 A7). A verb without one has no button and can still be typed. */
  readonly label?: string;
  /**
   * `payment`: its button is only on a payment that is still to be paid, and is the main one there (R-031 D17); in a circle that repeats,
   * only on a payment of one edition (D32). It can be typed on any fact. Absent: a button on every fact.
   */
  readonly for?: 'payment';
}

/** The checked vocabulary. */
export interface Verbs {
  readonly list: readonly Verb[];
  /** The verb of a name, or undefined. */
  get(name: string): Verb | undefined;
}

export const VERBS_FILE = 'verbs.json';
export const MAX_VERBS = 20;
export const MAX_VERB_HELP_CHARS = 80;
export const MAX_VERB_LABEL_CHARS = 30;
const NAME = /^[a-z0-9-]{1,20}$/;
/** The chat's quick commands (R-031 D18): plain lists, not verbs. A verb may not take one of these names (D20), as both are typed after a slash. */
export const QUICK_COMMANDS = Object.freeze(['tasks', 'questions', 'payments', 'events', 'help'] as const);
const EFFECTS = ['clear', 'close', 'remove'] as const;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Makes a vocabulary from already-checked verbs. */
function make(list: readonly Verb[]): Verbs {
  const frozen = Object.freeze(list.map((v) => Object.freeze({ ...v })));
  const byName = new Map(frozen.map((v) => [v.name, v]));
  return Object.freeze({ list: frozen, get: (name: string) => byName.get(name) });
}

/** Checks the text of `verbs.json`. Never throws; every problem names the file. */
export function parseVerbs(text: string): Result<Verbs, readonly string[]> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return err([`${VERBS_FILE}: is not valid JSON`]);
  }
  if (!isRecord(data)) return err([`${VERBS_FILE}: must be an object with a "verbs" list`]);
  const problems: string[] = [];
  for (const key of Object.keys(data)) if (key !== 'verbs') problems.push(`${VERBS_FILE}: unknown field "${key}"`);
  const raw = data.verbs;
  if (!Array.isArray(raw)) return err([...problems, `${VERBS_FILE}: "verbs" must be a list`]);
  if (raw.length === 0) problems.push(`${VERBS_FILE}: "verbs" must not be empty`);
  if (raw.length > MAX_VERBS) problems.push(`${VERBS_FILE}: ${raw.length} verbs, over the limit of ${MAX_VERBS}`);
  const seen = new Set<string>();
  const list: Verb[] = [];
  raw.slice(0, MAX_VERBS).forEach((entry, i) => {
    const at = `${VERBS_FILE}: verb ${i + 1}`;
    if (!isRecord(entry)) {
      problems.push(`${at} must be an object`);
      return;
    }
    for (const key of Object.keys(entry)) if (!['name', 'effect', 'help', 'label', 'for'].includes(key)) problems.push(`${at}: unknown field "${key}"`);
    const { name, effect, help, label, for: only } = entry;
    let good = true;
    if (typeof name !== 'string' || !NAME.test(name)) {
      problems.push(`${at}: "name" must be 1 to 20 characters of a-z, 0-9 and -`);
      good = false;
    } else if ((QUICK_COMMANDS as readonly string[]).includes(name)) {
      problems.push(`${at}: the name "${name}" is one of the quick commands (${QUICK_COMMANDS.map((c) => `/${c}`).join(', ')}); choose another`);
      good = false;
    } else if (seen.has(name)) {
      problems.push(`${at}: the name "${name}" is used twice`);
      good = false;
    } else seen.add(name);
    if (typeof effect !== 'string' || !(EFFECTS as readonly string[]).includes(effect)) {
      problems.push(`${at}: "effect" must be "clear", "close" or "remove"`);
      good = false;
    }
    if (typeof help !== 'string' || help.trim() === '' || [...help].length > MAX_VERB_HELP_CHARS || CONTROL.test(help)) {
      problems.push(`${at}: "help" must be one line of 1 to ${MAX_VERB_HELP_CHARS} characters`);
      good = false;
    }
    if (label !== undefined && (typeof label !== 'string' || label.trim() === '' || [...label].length > MAX_VERB_LABEL_CHARS || CONTROL.test(label))) {
      problems.push(`${at}: "label" must be one line of 1 to ${MAX_VERB_LABEL_CHARS} characters, or left out for no button`);
      good = false;
    }
    if (only !== undefined && (only !== 'payment' || effect !== 'clear')) {
      problems.push(`${at}: "for" may only be "payment", on a verb whose effect is "clear", or left out`);
      good = false;
    }
    if (good) list.push({ name: name as string, effect: effect as VerbEffect, help: (help as string).trim(), ...(label === undefined ? {} : { label: (label as string).trim() }), ...(only === undefined ? {} : { for: 'payment' as const }) });
  });
  return problems.length > 0 ? err(problems) : ok(make(list));
}

/** A vocabulary for tests and tools: the shipped four. */
export function defaultVerbs(): Verbs {
  return make([
    { name: 'clear', effect: 'clear', help: 'Clear this for me.', label: 'Not for me' },
    { name: 'paid', effect: 'clear', help: 'Mark this as paid.', label: "I've paid", for: 'payment' },
    { name: 'done', effect: 'close', help: 'Mark this as done for everyone.', label: 'Done' },
    { name: 'remove', effect: 'remove', help: 'Remove this fact for everyone.', label: 'Remove for everyone' },
  ]);
}
