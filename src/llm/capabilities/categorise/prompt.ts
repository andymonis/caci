import { err, mutationJsonSchema, ok, type JsonObject, type Result } from '../../../graph_store/index.js';
import type { CategoriseControls } from '../../controls/controls.js';
import type { CategoriseSettings } from '../../controls/settings.js';
import { renderTemplate } from '../../controls/template.js';
import { llmError, type LlmError } from '../../errors.js';
import type { ModelMessage } from '../../model-client.js';
import { escapeForBlock } from '../../text-blocks.js';
import { isDay, weekdayOf } from '../../fact-dates.js';
import { editionContextProblem, editionLine, occurrencePattern, type EditionContext } from '../../fact-editions.js';
import { FACT_TYPES, isFactType, type FactType } from '../../fact-types.js';
import type { PromptParts } from '../../trace.js';
import { CATEGORISE_OPS, type AllowedOp } from './context.js';
import { FOR_MAX_CHARS, MAX_CLOSES } from './guard.js';

/** What the controller hands over for one note. The note's item id is minted by the controller, never chosen by the model. */
export interface PromptInput {
  /** The user's note, exactly as captured. */
  readonly text: string;
  /** The block built by `buildContext`: which categories exist and which operations are allowed. */
  readonly context: string;
  /** The id the note's item must use. */
  readonly itemId: string;
  /**
   * Notes already filed that this note might replace (R-014), as the controller found them. The model sees them numbered from 1 in an
   * `<existing>` block and may name some of those numbers in `replaces`; it never sees their ids. Leave out or empty for none.
   */
  readonly existing?: readonly ExistingNote[];
  /** Today in the person's time zone, `YYYY-MM-DD` (R-028 D5), so the model can work out "next Sunday". Leave out for none. */
  readonly today?: string;
  /** True when the brain's members see only their own entries (R-030 D11): the model is then told to say who each fact is for. */
  readonly audiences?: boolean;
  /** For a brain that repeats (R-029 D5): how, and this note's edition. Each fact may then say it is standing or name its edition. */
  readonly edition?: EditionContext;
  /**
   * What is still open in this brain (R-031 D13, D21), as the controller found it. The model sees it numbered from 1 in an `<open>` block and
   * may name some of those numbers in `closes`; it never sees their ids. Leave out or empty for none, and the prompt is as it was.
   */
  readonly open?: readonly OpenFact[];
}

/** One fact still to be done, answered or paid, as the categoriser is shown it. */
export interface OpenFact {
  readonly text: string;
  readonly type: FactType;
  /** In a brain that repeats: the one edition it is about, by its label. */
  readonly edition?: string;
}

/** One already-filed note, as the categoriser is shown it. */
export interface ExistingNote {
  readonly title: string;
  readonly summary: string;
  /** The fact's key (R-015), when it has one; shown to the model so it can reuse it. */
  readonly key?: string;
  /**
   * The words of the note it came from (T-455), when the caller has them and may show them. Used only when the controls'
   * `maxSourceChars` is over 0, cut to it.
   */
  readonly words?: string;
}

export interface PromptOptions {
  /** The most operations the model may return (default 25). */
  readonly maxOps?: number;
  /** Notes longer than this are refused, not cut (default 8000 characters). */
  readonly maxTextChars?: number;
  /** The context block may be at most this long (default 12000 characters). */
  readonly maxContextChars?: number;
}

export interface BuiltPrompt {
  /** Fixed rules plus the item id. Never contains any text from the user or the graph. */
  readonly system: string;
  /** One user message holding the category context and the note, each in its own escaped block. */
  readonly messages: readonly ModelMessage[];
  /** The JSON Schema the reply must match. */
  readonly outputSchema: JsonObject;
  /** The same message as three separate parts (R-012), for the trace and the lab. */
  readonly parts: PromptParts;
}

const PROMPT_OPTION_NAMES: readonly string[] = Object.freeze(['maxOps', 'maxTextChars', 'maxContextChars']);

/** Fields the model may not choose: the controller sets them (an upsert is always a merge, never a replace; a link never creates missing nodes or carries data). */
const OMITTED_FIELDS: Readonly<Record<AllowedOp, readonly string[]>> = Object.freeze({
  upsertNode: Object.freeze(['mode']),
  link: Object.freeze(['ensureNodes', 'data']),
});

/**
 * What the model may put in `data`. The graph store accepts any object there, but providers that
 * enforce a schema need every object closed, so the model is offered exactly what the prompt asks for.
 * The lengths and the descriptions come from the controls.
 *
 * **The order matters.** A model up to Claude 5.5 writes properties in the order listed here and cannot go back to one it passed, so
 * what every fact needs comes first and is required, and its date may be null but not skipped (T-484: `type` after `when` lost most
 * dates). The guard asks for less: a reply without them is still filed.
 */
function dataShapes(settings: CategoriseSettings, audiences = false, edition?: EditionContext): Record<'item' | 'category', { properties: Record<string, unknown>; required: string[] }> {
  return {
    item: {
      properties: {
        title: { type: 'string', minLength: 1, maxLength: settings.titleMaxChars, description: settings.descriptions.title },
        summary: { type: 'string', minLength: 1, maxLength: settings.summaryMaxChars, description: settings.descriptions.summary },
        ...(settings.maxFacts > 1 ? { key: { type: 'string', minLength: 1, maxLength: settings.keyMaxChars, description: settings.descriptions.key } } : {}),
        // R-030 D11: who the fact is for, in words; trusted code turns it into an audience and removes it
        ...(audiences ? { for: { type: 'string', minLength: 1, maxLength: FOR_MAX_CHARS, description: settings.descriptions.for } } : {}),
        // R-031 D8: what kind of thing the fact is
        type: { type: 'string', enum: [...FACT_TYPES], description: settings.descriptions.type },
        // R-028 D2, D3: the fact's own date, checked by the guard as a real day or month; null, which the guard drops, when it has none
        when: { anyOf: [{ type: 'string', pattern: '^\\d{4}-\\d{2}(-\\d{2})?$' }, { type: 'null' }], description: settings.descriptions.when },
        until: { type: 'string', pattern: '^\\d{4}-\\d{2}(-\\d{2})?$', description: settings.descriptions.until },
        due: { type: 'boolean', enum: [true], description: settings.descriptions.due },
        // R-031 D11: whether a payment is still to be paid
        open: { type: 'boolean', enum: [true], description: settings.descriptions.open },
        // R-027 D8: the one history-related field the model may set; the guard refuses any value but true
        confirmed: { type: 'boolean', enum: [true], description: settings.descriptions.confirmed },
        // R-029 D5, D6, D10: standing or which edition, only in a brain that repeats; trusted code fills in an edition left out
        ...(edition === undefined
          ? {}
          : {
              standing: { type: 'boolean', enum: [true], description: settings.descriptions.standing },
              occurrence: { type: 'string', pattern: occurrencePattern(edition.repeats), description: settings.descriptions.occurrence },
              from: { type: 'string', pattern: '^\\d{4}-\\d{2}(-\\d{2})?$', description: settings.descriptions.from },
            }),
      },
      required: ['title', 'summary', ...(settings.maxFacts > 1 ? ['key'] : []), ...(audiences ? ['for'] : []), 'type', 'when'],
    },
    category: {
      properties: { name: { type: 'string', minLength: 1, maxLength: settings.categoryNameMaxChars, description: settings.descriptions.name } },
      required: ['name'],
    },
  };
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const bad = (where: string, message: string) => err(llmError('CONFIG', `${where}: ${message}`));

export { escapeForBlock };

/** The trusted instructions: the controls' `system.txt` with the item id, the operation limit, the allowed operations and the replace limit filled in. */
export function buildSystemPrompt(controls: CategoriseControls, itemId: string, allowedOps: readonly AllowedOp[], maxOps: number, maxReplaces: number = controls.settings.maxReplaces, maxFacts: number = controls.settings.maxFacts): string {
  return renderTemplate(controls.system, { itemId, maxOps: String(maxOps), allowedOps: allowedOps.join(', '), maxReplaces: String(maxReplaces), maxFacts: String(maxFacts), keyMaxChars: String(controls.settings.keyMaxChars) });
}

const oneLine = (text: string): string => text.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * The existing notes with the words of their own notes as they will be shown (T-455): on one line, cut to `maxChars`, best ranked
 * first while they fit in `budget`. The words that do not fit are left out, never the fact, and never an error.
 */
export function withSourceWords(existing: readonly ExistingNote[], maxChars: number, budget: number): readonly ExistingNote[] {
  const shown = new Set<string>();
  let left = budget;
  return existing.map((note) => {
    const { words, ...fact } = note;
    const all = maxChars < 1 || words === undefined ? [] : [...oneLine(words)];
    if (all.length === 0) return fact;
    const cut = all.length <= maxChars ? all.join('') : `${all.slice(0, maxChars).join('')}…`;
    if (!shown.has(cut)) {
      if (cut.length > left) return fact;
      left -= cut.length;
      shown.add(cut);
    }
    return { ...fact, words: cut };
  });
}

/**
 * The existing notes as numbered lines, one line each: `[1] title: summary`, and under it the words of its note when they are
 * given (once: a later fact of the same note points to the first). Line breaks and control characters in them become spaces.
 */
export function existingLines(existing: readonly ExistingNote[]): string {
  const firstWith = new Map<string, number>();
  const wordsLine = (note: ExistingNote, n: number): string => {
    if (note.words === undefined) return '';
    const words = oneLine(note.words);
    const first = firstWith.get(words);
    if (first !== undefined) return `\n    its note: same note as [${first}]`;
    firstWith.set(words, n);
    return `\n    its note: ${words}`;
  };
  return existing
    .map((note, i) => {
      const title = oneLine(note.title);
      const summary = oneLine(note.summary);
      const key = note.key === undefined ? '' : oneLine(note.key);
      const text = title !== '' && summary !== '' ? `${title}: ${summary}` : title || summary || '(no text)';
      return `[${i + 1}] ${key === '' ? text : `${key} — ${text}`}${wordsLine(note, i + 1)}`;
    })
    .join('\n');
}

/** What is still open, one numbered line each: `[1] task: A coach needs to be found (edition 2027)`. */
export function openLines(open: readonly OpenFact[]): string {
  return open.map((f, i) => `[${i + 1}] ${f.type}: ${oneLine(f.text) || '(no text)'}${f.edition === undefined ? '' : ` (edition ${oneLine(f.edition)})`}`).join('\n');
}

/**
 * The two blocks of the user message: the category context (part 2) and the note (part 1), each escaped, in its own block. When there
 * are existing notes, their block follows the categories inside the same part, so the template and the three parts do not change.
 */
export function userBlocks(context: string, text: string, existing: readonly ExistingNote[] = [], today?: string, edition?: EditionContext, open: readonly OpenFact[] = []): { readonly contextBlock: string; readonly requestBlock: string } {
  // R-028 D5: today's date, written by the controller (never by a person), before the categories; absent, the message is as before.
  // R-029 D11: how the brain repeats and this note's edition, likewise written by code, after it.
  const categories = `${today === undefined ? '' : `<today>\n${today}, a ${weekdayOf(today)}\n</today>\n`}${edition === undefined ? '' : `<edition>\n${editionLine(edition)}\n</edition>\n`}<categories>\n${escapeForBlock(context)}\n</categories>`;
  const withExisting = existing.length === 0 ? categories : `${categories}\n<existing>\n${escapeForBlock(existingLines(existing))}\n</existing>`;
  const contextBlock = open.length === 0 ? withExisting : `${withExisting}\n<open>\n${escapeForBlock(openLines(open))}\n</open>`;
  return { contextBlock, requestBlock: `<note>\n${escapeForBlock(text)}\n</note>` };
}

/** The single user message: the controls' `frame.txt` with the category context (and any existing notes) and the note, each in an escaped block of its own. */
export function buildUserMessage(controls: CategoriseControls, context: string, text: string, existing: readonly ExistingNote[] = []): string {
  return renderTemplate(controls.frame, userBlocks(context, text, existing));
}

type Json = Record<string, unknown>;

/**
 * The JSON Schema the reply must match, derived from the real mutation schema every time so it
 * cannot drift from it: the same operation definitions, narrowed to the allowed operations and
 * with the fields the model may not choose removed.
 */
export function buildOutputSchema(settings: CategoriseSettings, allowedOps: readonly AllowedOp[], maxOps: number, existingCount = 0, audiences = false, edition?: EditionContext, openCount = 0): Result<JsonObject, LlmError> {
  const full = structuredClone(mutationJsonSchema()) as Json;
  const variants = ((full.properties as Json | undefined)?.ops as Json | undefined)?.items as Json | undefined;
  const all = variants?.oneOf;
  if (!Array.isArray(all) || !all.every(isObject)) {
    return bad('output schema', 'the mutation schema does not have the expected shape (ops.items.oneOf), so the prompt builder needs updating');
  }
  const kept: Json[] = [];
  for (const op of allowedOps) {
    if (!(op in OMITTED_FIELDS)) return bad('output schema', `"${op}" is not an operation the categoriser may use`);
    const variant = (all as Json[]).find((v) => ((v.properties as Json | undefined)?.op as Json | undefined)?.const === op);
    if (variant === undefined) return bad('output schema', `the mutation schema has no "${op}" operation`);
    const properties = Object.fromEntries(Object.entries(variant.properties as Json).filter(([field]) => !OMITTED_FIELDS[op].includes(field)));
    const required = (variant.required as string[]).filter((f) => f in properties);
    if (op === 'upsertNode') {
      // one variant per partition, so each kind of node has its own closed `data`
      for (const partition of ['item', 'category'] as const) {
        const shape = dataShapes(settings, audiences, edition)[partition];
        const data = { type: 'object', properties: shape.properties, required: shape.required, additionalProperties: false } as Json;
        kept.push({ ...variant, properties: { ...properties, partition: { type: 'string', const: partition }, data }, required: [...required, 'data'] });
      }
    } else {
      kept.push({ ...variant, properties, required });
    }
  }
  return ok({
    $schema: full.$schema as string,
    type: 'object',
    properties: {
      ops: { type: 'array', items: { oneOf: kept as never }, minItems: 1, maxItems: maxOps },
      rationale: { type: 'string', maxLength: settings.maxRationaleChars },
      ...(existingCount > 0 && settings.maxReplaces > 0
        ? { replaces: { type: 'array', items: { type: 'integer', minimum: 1, maximum: existingCount }, maxItems: Math.min(settings.maxReplaces, existingCount), uniqueItems: true } }
        : {}),
      ...(openCount > 0 ? { closes: { type: 'array', items: { type: 'integer', minimum: 1, maximum: openCount }, maxItems: Math.min(MAX_CLOSES, openCount), uniqueItems: true } } : {}),
    },
    required: ['ops'],
    additionalProperties: false,
    ...(full.$defs === undefined || !JSON.stringify(kept).includes('"$ref"') ? {} : { $defs: full.$defs as never }),
  } as JsonObject);
}

function check(input: unknown, options: unknown): LlmError | undefined {
  if (!isObject(input)) return llmError('CONFIG', 'prompt input: must be an object like { text, context, itemId }');
  const { text, context, itemId, existing, today, audiences, edition, open, ...extra } = input;
  if (audiences !== undefined && typeof audiences !== 'boolean') return llmError('CONFIG', 'prompt input.audiences: must be true or false');
  const editionProblem = edition === undefined ? undefined : editionContextProblem(edition);
  if (editionProblem !== undefined) return llmError('CONFIG', `prompt input.edition: ${editionProblem}`);
  if (today !== undefined && !isDay(today)) return llmError('CONFIG', 'prompt input.today: must be a real day like "2027-06-06"');
  const unknownField = Object.keys(extra)[0];
  if (unknownField !== undefined) return llmError('CONFIG', `prompt input: unknown field "${unknownField}"`);
  if (typeof itemId !== 'string' || !SAFE_ID.test(itemId)) {
    return llmError('CONFIG', 'prompt input.itemId: must be 1 to 128 letters, digits, "_", ".", ":" or "-", starting with a letter or digit (it is placed in the instructions)');
  }
  if (typeof context !== 'string' || context.length === 0) return llmError('CONFIG', 'prompt input.context: must be the non-empty block from buildContext');
  if (typeof text !== 'string') return llmError('CONFIG', 'prompt input.text: must be text');
  if (existing !== undefined) {
    if (!Array.isArray(existing)) return llmError('CONFIG', 'prompt input.existing: must be a list of { title, summary }');
    for (const [i, note] of existing.entries()) {
      if (!isObject(note) || typeof note.title !== 'string' || typeof note.summary !== 'string' || Object.keys(note).some((k) => k !== 'title' && k !== 'summary' && k !== 'key' && k !== 'words') || (note.key !== undefined && typeof note.key !== 'string') || (note.words !== undefined && typeof note.words !== 'string')) return llmError('CONFIG', `prompt input.existing[${i}]: must be { title, summary } (both text) and optionally a text key and words`);
    }
  }
  if (open !== undefined) {
    if (!Array.isArray(open) || open.length > 100) return llmError('CONFIG', 'prompt input.open: must be a list of at most 100 { text, type }');
    for (const [i, f] of open.entries()) {
      if (!isObject(f) || typeof f.text !== 'string' || !isFactType(f.type) || (f.edition !== undefined && typeof f.edition !== 'string') || Object.keys(f).some((k) => k !== 'text' && k !== 'type' && k !== 'edition')) return llmError('CONFIG', `prompt input.open[${i}]: must be an object like { text, type, edition? }`);
    }
  }
  if (options !== undefined) {
    if (!isObject(options)) return llmError('CONFIG', 'prompt options: must be an object');
    for (const [name, value] of Object.entries(options)) {
      if (!PROMPT_OPTION_NAMES.includes(name)) return llmError('CONFIG', `prompt options: unknown option "${name}"`);
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) return llmError('CONFIG', `prompt options.${name}: must be a positive whole number`);
    }
  }
  return undefined;
}

/**
 * Builds everything sent to the model for one note. Pure and deterministic. The system prompt is
 * fixed trusted text; the user's note and the graph's category data only ever appear, escaped,
 * inside their own blocks of the user message. An empty or oversized note is refused rather than
 * cut. Never throws.
 */
export function buildPrompt(controls: CategoriseControls, input: PromptInput, options?: PromptOptions): Result<BuiltPrompt, LlmError> {
  try {
    const problem = check(input, options);
    if (problem !== undefined) return err(problem);
    const { maxOps, maxTextChars, maxContextChars } = controls.settings;
    const settings = { maxOps, maxTextChars, maxContextChars, ...options };
    if (input.text.trim().length === 0) return bad('prompt input.text', 'the note is empty');
    if (input.text.length > settings.maxTextChars) return bad('prompt input.text', `the note is ${input.text.length} characters, over the limit of ${settings.maxTextChars}`);
    if (input.context.length > settings.maxContextChars) return bad('prompt input.context', `the context is ${input.context.length} characters, over the limit of ${settings.maxContextChars}`);

    const given = input.existing ?? [];
    const existingChars = given.reduce((n, note) => n + note.title.length + note.summary.length, 0);
    if (existingChars > settings.maxContextChars) return bad('prompt input.existing', `the existing notes are ${existingChars} characters, over the limit of ${settings.maxContextChars}`);
    const open = input.open ?? [];
    const openChars = open.reduce((n, f) => n + f.text.length, 0);
    if (openChars > settings.maxContextChars) return bad('prompt input.open', `the open facts are ${openChars} characters, over the limit of ${settings.maxContextChars}`);
    const existing = withSourceWords(given, controls.settings.maxSourceChars, settings.maxContextChars - existingChars);
    const schema = buildOutputSchema(controls.settings, CATEGORISE_OPS, settings.maxOps, existing.length, input.audiences === true, input.edition, open.length);
    if (!schema.ok) return schema;
    const rules = buildSystemPrompt(controls, input.itemId, CATEGORISE_OPS, settings.maxOps);
    const withAudiences = input.audiences === true ? `${rules.trimEnd()}\n\nWho each fact is for\n${controls.settings.audienceRules}` : rules;
    const withEdition = input.edition === undefined ? withAudiences : `${withAudiences.trimEnd()}\n\nStanding facts and editions\n${controls.settings.editionRules}`;
    // R-031 D13: with nothing open the instructions are exactly as before
    const withOpen = open.length === 0 ? withEdition : `${withEdition.trimEnd()}\n\nWhat is still open\n${controls.settings.closeRules}\nIn the reply, "closes" comes last: the numbers (from <open>) of what this note settles, at most ${MAX_CLOSES}. Leave it out when there are none.`;
    const system = existing.some((note) => note.words !== undefined) ? `${withOpen.trimEnd()}\n\nThe words of earlier notes\n${controls.settings.sourceRules}` : withOpen;
    const blocks = userBlocks(input.context, input.text, existing, input.today, input.edition, open);
    return ok({
      system,
      messages: [{ role: 'user', content: renderTemplate(controls.frame, blocks) }],
      outputSchema: schema.value,
      parts: { controls: { system: system, frame: controls.frame.text }, request: blocks.requestBlock, context: blocks.contextBlock },
    });
  } catch {
    return bad('prompt', 'could not be built from the input given');
  }
}
