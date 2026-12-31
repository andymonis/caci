import { err, ok, type Result } from '../../../graph_store/index.js';
import type { Controls } from '../../controls/controls.js';
import { resolveEffort, resolveModel, type LlmConfig, type ModelTier } from '../../config.js';
import { llmError, type LlmError } from '../../errors.js';
import { isDay } from '../../fact-dates.js';
import { editionContextProblem, type EditionContext } from '../../fact-editions.js';
import type { ModelClient, ModelMessage, ModelOutput, ModelResponse } from '../../model-client.js';
import { makeEmitter, type Emit, type TraceEvent } from '../../trace.js';
import { addUsage, isValidUsage, NO_USAGE, type TokenUsage } from '../../usage.js';
import { buildContext, CATEGORISE_OPS, type CategoryEntry, type ContextOptions } from './context.js';
import { guardReply, guardSettingsOf, inspectReply, rejectionError, type GuardedReply, type GuardSettings } from './guard.js';
import { buildPrompt, type ExistingNote, type OpenFact } from './prompt.js';

/** What the controller hands over for one note. */
export interface CategoriseInput {
  /** The note, as the person wrote it. */
  readonly text: string;
  /** The graph the proposal is for. The model never chooses it. */
  readonly graphId: string;
  /** The id the controller minted for the note's item. The model must use exactly this. */
  readonly itemId: string;
  readonly requestId?: string;
  /** The categories that exist now (the controller reads them from the graph). */
  readonly categories: readonly CategoryEntry[];
  /**
   * Notes already filed that this note might replace (R-014), found by the controller. The model is shown them numbered and may
   * name some in the proposal's `replaces`. Leave out or empty to offer none (and so allow none).
   */
  readonly existing?: readonly ExistingNote[];
  /**
   * What is still open in this brain (R-031 D13, D21), found by the controller. The model is shown it numbered and may name some in the
   * proposal's `closes`, as settled by this note. Leave out or empty to offer none (and so allow none).
   */
  readonly open?: readonly OpenFact[];
  /** Today in the person's time zone, `YYYY-MM-DD` (R-028 D5): stated to the model so it can resolve "next Sunday". Leave out for none. */
  readonly today?: string;
  /** True when the brain's members see only their own entries (R-030 D11): each fact may then carry `data.for`, for the controller to turn into an audience. */
  readonly audiences?: boolean;
  /**
   * For a brain that repeats (R-029 D5, D11): how it repeats and this note's edition, as trusted code works it out (`defaultEdition`).
   * The model is told both, and each fact may then be `standing` or name the `occurrence` the note gives. Leave out for any other brain.
   */
  readonly edition?: EditionContext;
}

export interface CategoriseOptions {
  /** Use this exact model for the call. Beats `tier` and the configured route. */
  readonly model?: string;
  /** Use this tier's model for the call. */
  readonly tier?: ModelTier;
  readonly signal?: AbortSignal;
  /** The whole call, including a repair attempt, must finish within this. Default 30,000. */
  readonly timeoutMs?: number;
  /** Most tokens the model may write in one attempt. Default 4,000. */
  readonly maxOutputTokens?: number;
  /** Most operations a proposal may hold. Told to the model and enforced on its reply. Default 25. */
  readonly maxOps?: number;
  readonly maxTextChars?: number;
  readonly maxContextChars?: number;
  readonly context?: ContextOptions;
  /**
   * Called with each step of the call as it happens (see `CategoriseEvent`), for tools that show
   * what is going on. Events are copies: changing one affects nothing. A callback that throws or
   * rejects is ignored, so it can never change the result.
   */
  readonly trace?: (event: CategoriseEvent) => void | Promise<void>;
}

/** One step of a `categorise` call (see `TraceEvent`). */
export type CategoriseEvent = TraceEvent;

/** What the model suggests, ready to preview. Nothing has been written. */
export interface Proposal {
  /** A mutation the controller can preview and, once approved, pass to `write`. */
  readonly mutation: GuardedReply['mutation'];
  readonly rationale?: string;
  /** The numbers (1 to the count of `existing` shown) of the existing notes this note replaces, ascending. Empty for none. */
  readonly replaces: readonly number[];
  /** The numbers (1 to the count of `open` shown) of the open facts this note settles (R-031 D13), ascending. Empty for none. */
  readonly closes: readonly number[];
  /** Tokens used across all attempts. */
  readonly usage: TokenUsage;
  /** The model that answered. */
  readonly model: string;
  /** 1, or 2 when the first reply was rejected and the repair attempt was needed. */
  readonly attempts: 1 | 2;
}

export interface CategoriseDeps {
  readonly client: ModelClient;
  readonly config: LlmConfig;
  /** The instructions, framing and limits (R-012), read from the controls folder. */
  readonly controls: Controls;
  /** The clock, in milliseconds. Tests replace it. */
  readonly now: () => number;
}

// The deep tier thinks before it answers, and thinking counts against the output limit and takes time (2026-12-10).
export const DEFAULT_CATEGORISE_OPTIONS = Object.freeze({ timeoutMs: 60_000, maxOutputTokens: 8000 });

const INPUT_FIELDS: readonly string[] = Object.freeze(['text', 'graphId', 'itemId', 'requestId', 'categories', 'existing', 'open', 'today', 'audiences', 'edition']);
const OPTION_FIELDS: readonly string[] = Object.freeze(['model', 'tier', 'signal', 'timeoutMs', 'maxOutputTokens', 'maxOps', 'maxTextChars', 'maxContextChars', 'context', 'trace']);
const NUMBER_OPTIONS: readonly string[] = Object.freeze(['timeoutMs', 'maxOutputTokens', 'maxOps', 'maxTextChars', 'maxContextChars']);
/** The most of a rejected reply, or of the reasons, that is sent back for the repair attempt. */
const ECHO_LIMIT = 4000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const config = (message: string): LlmError => llmError('CONFIG', message);
const cut = (text: string): string => (text.length > ECHO_LIMIT ? `${text.slice(0, ECHO_LIMIT)}… (cut)` : text);

function checkOptions(options: unknown): LlmError | undefined {
  if (options === undefined) return undefined;
  if (!isObject(options)) return config('categorise options: must be an object');
  for (const key of Object.keys(options)) if (!OPTION_FIELDS.includes(key)) return config(`categorise options: unknown option "${key}"`);
  for (const key of NUMBER_OPTIONS) {
    const value = options[key];
    if (value !== undefined && !(typeof value === 'number' && Number.isSafeInteger(value) && value >= 1)) return config(`categorise options.${key}: must be a positive whole number`);
  }
  if (options.signal !== undefined && !(options.signal instanceof AbortSignal)) return config('categorise options.signal: must be an AbortSignal');
  if (options.trace !== undefined && typeof options.trace !== 'function') return config('categorise options.trace: must be a function');
  return undefined;
}

/** Checks the input's own fields, including the ids the guard will later enforce, before any model call is paid for. */
function checkInput(input: unknown, guard: GuardSettings): LlmError | undefined {
  if (!isObject(input)) return config('categorise input: must be an object like { text, graphId, itemId, categories }');
  for (const key of Object.keys(input)) if (!INPUT_FIELDS.includes(key)) return config(`categorise input: unknown field "${key}"`);
  const { graphId, itemId, requestId, categories } = input;
  if (typeof graphId !== 'string' || typeof itemId !== 'string') return config('categorise input: graphId and itemId must be text');
  if (requestId !== undefined && typeof requestId !== 'string') return config('categorise input.requestId: must be text');
  if (!Array.isArray(categories)) return config('categorise input.categories: must be a list (it may be empty)');
  const { existing } = input;
  if (existing !== undefined && !Array.isArray(existing)) return config('categorise input.existing: must be a list of { title, summary } (it may be empty)');
  if (input.open !== undefined && !Array.isArray(input.open)) return config('categorise input.open: must be a list of { text, type } (it may be empty)');
  if (input.today !== undefined && !isDay(input.today)) return config('categorise input.today: must be a real day like "2027-06-06"');
  if (input.audiences !== undefined && typeof input.audiences !== 'boolean') return config('categorise input.audiences: must be true or false');
  const editionProblem = input.edition === undefined ? undefined : editionContextProblem(input.edition);
  if (editionProblem !== undefined) return config(`categorise input.edition: ${editionProblem}`);
  // A made-up good reply for these ids: if the guard would refuse the ids, say so now rather than after the model has answered.
  const probe = guardReply(
    { kind: 'json', value: { ops: [{ op: 'upsertNode', partition: 'item', id: itemId }, { op: 'link', item: itemId, category: 'probe' }] } },
    { graphId, itemId, ...(requestId === undefined ? {} : { requestId }) },
    guard,
  );
  return probe.ok ? undefined : config(`categorise input.graphId, itemId or requestId: ${probe.error.message.replace('The reply was not accepted: ', '')}`);
}

function describeReply(output: ModelOutput): string {
  try {
    return cut(output.kind === 'text' ? output.text : JSON.stringify(output.value));
  } catch {
    return '(unreadable)';
  }
}

interface Attempt {
  readonly response: ModelResponse;
  readonly verdict: Result<GuardedReply, readonly string[]>;
}

/**
 * Suggests how to file one note. Builds the context and prompt, asks the model, and checks the
 * reply with the output guard. If the guard rejects it, the reasons go back to the model once;
 * a second rejection ends the call. Everything runs inside one time limit, honours cancellation,
 * and never throws. Nothing is written: the result is a proposal for a person to approve.
 */
export async function categorise(deps: CategoriseDeps, input: CategoriseInput, options?: CategoriseOptions): Promise<Result<Proposal, LlmError>> {
  const started = deps.now();
  const emit = makeEmitter(options);
  const counter = { attempts: 0 };
  let result: Result<Proposal, LlmError>;
  try {
    result = await run(deps, input, options, emit, counter, started);
  } catch {
    result = err(llmError('MODEL_ERROR', 'categorise failed unexpectedly'));
  }
  emit({ type: 'done', ok: result.ok, attempts: counter.attempts, elapsedMs: deps.now() - started, ...(result.ok ? {} : { error: result.error }) });
  return result;
}

async function run(
  deps: CategoriseDeps,
  input: CategoriseInput,
  options: CategoriseOptions | undefined,
  emit: Emit,
  counter: { attempts: number },
  started: number,
): Promise<Result<Proposal, LlmError>> {
  const optionProblem = checkOptions(options);
  if (optionProblem !== undefined) return err(optionProblem);
  const limits = deps.controls.categorise.settings;
  const inputProblem = checkInput(input, guardSettingsOf(limits));
  if (inputProblem !== undefined) return err(inputProblem);
  const settings = { ...DEFAULT_CATEGORISE_OPTIONS, maxOps: limits.maxOps, ...options };

  const choice = {
    ...(settings.model === undefined ? {} : { model: settings.model }),
    ...(settings.tier === undefined ? {} : { tier: settings.tier }),
  };
  const model = resolveModel(deps.config, 'categorise', choice);
  const effort = resolveEffort(deps.config, 'categorise', choice);
  if (!model.ok) return model;

  const context = buildContext({ categories: input.categories, allowedOps: CATEGORISE_OPS }, options?.context);
  if (!context.ok) return context;
  const prompt = buildPrompt(
    deps.controls.categorise,
    { text: input.text, context: context.value.text, itemId: input.itemId, ...(limits.maxReplaces > 0 && input.existing !== undefined ? { existing: input.existing } : {}), ...(input.open === undefined || input.open.length === 0 ? {} : { open: input.open }), ...(input.today === undefined ? {} : { today: input.today }), ...(input.audiences === true ? { audiences: true } : {}), ...(input.edition === undefined ? {} : { edition: input.edition }) },
    {
      maxOps: settings.maxOps,
      ...(options?.maxTextChars === undefined ? {} : { maxTextChars: options.maxTextChars }),
      ...(options?.maxContextChars === undefined ? {} : { maxContextChars: options.maxContextChars }),
    },
  );
  if (!prompt.ok) return prompt;
  emit({ type: 'prompt', system: prompt.value.system, messages: prompt.value.messages, schema: prompt.value.outputSchema, parts: prompt.value.parts });

  const existingCount = input.existing?.length ?? 0;
  const guardContext = { graphId: input.graphId, itemId: input.itemId, existingCount, openCount: input.open?.length ?? 0, ...(input.audiences === true ? { audiences: true } : {}), ...(input.edition === undefined ? {} : { edition: input.edition }), ...(input.requestId === undefined ? {} : { requestId: input.requestId }) };

  const attempt = async (messages: readonly ModelMessage[]): Promise<Result<Attempt, LlmError>> => {
    if (options?.signal?.aborted === true) return err(llmError('CANCELLED', 'the call was cancelled'));
    const remaining = settings.timeoutMs - (deps.now() - started);
    if (remaining < 1) return err(llmError('TIMEOUT', `the call used its whole time limit of ${settings.timeoutMs} ms`));
    const number = ++counter.attempts as 1 | 2;
    emit({ type: 'request', attempt: number, model: model.value, timeoutMs: remaining, messages });
    const asked = deps.now();
    const failed = (error: LlmError): Result<Attempt, LlmError> => {
      emit({ type: 'failure', attempt: number, error, elapsedMs: deps.now() - asked });
      return err(error);
    };
    let result: Result<ModelResponse, LlmError>;
    try {
      result = await deps.client.complete({
        model: model.value,
        ...(effort === undefined ? {} : { effort }),
        system: prompt.value.system,
        messages,
        outputSchema: prompt.value.outputSchema,
        meta: { capability: 'categorise', itemId: input.itemId, maxFacts: guardSettingsOf(limits).maxFacts, ...(input.audiences === true ? { audiences: true as const } : {}), ...(input.edition === undefined ? {} : { edition: input.edition }) },
        maxOutputTokens: settings.maxOutputTokens,
        timeoutMs: remaining,
        ...(options?.signal === undefined ? {} : { signal: options.signal }),
      });
    } catch {
      return failed(llmError('MODEL_ERROR', 'the model client threw instead of returning a result'));
    }
    if (!isObject(result) || typeof result.ok !== 'boolean') return failed(llmError('MODEL_ERROR', 'the model client returned something that is not a result'));
    if (!result.ok) return failed(result.error);
    const response = result.value;
    if (!isObject(response) || !isObject(response.output) || typeof response.model !== 'string' || !isObject(response.usage) || !isValidUsage(response.usage)) {
      return failed(llmError('MODEL_ERROR', 'the model client returned a reply that is not a valid response'));
    }
    emit({ type: 'response', attempt: number, output: response.output, usage: response.usage, model: response.model, elapsedMs: deps.now() - asked });
    const verdict = inspectReply(response.output, guardContext, { ...guardSettingsOf(limits), maxOps: settings.maxOps });
    emit({ type: 'verdict', attempt: number, accepted: verdict.ok, problems: verdict.ok ? [] : verdict.error });
    return ok({ response, verdict });
  };

  const first = await attempt(prompt.value.messages);
  if (!first.ok) return first;
  if (first.value.verdict.ok) return ok(propose(first.value.verdict.value, first.value.response.model, first.value.response.usage, 1));

  const feedback = `${cut(rejectionError(first.value.verdict.error).message)}\nReply again with the corrected JSON object only.`;
  const repairMessages: readonly ModelMessage[] = [
    ...prompt.value.messages,
    { role: 'assistant', content: describeReply(first.value.response.output) },
    { role: 'user', content: feedback },
  ];
  emit({ type: 'repair', feedback });
  const second = await attempt(repairMessages);
  if (!second.ok) return second;
  const usage = addUsage(first.value.response.usage, second.value.response.usage);
  if (second.value.verdict.ok) return ok(propose(second.value.verdict.value, second.value.response.model, usage, 2));
  return err(llmError('BAD_OUTPUT', `${rejectionError(second.value.verdict.error).message} (still not accepted after one repair attempt)`));
}

function propose(reply: GuardedReply, model: string, usage: TokenUsage, attempts: 1 | 2): Proposal {
  return Object.freeze({
    mutation: reply.mutation,
    replaces: Object.freeze([...reply.replaces]),
    closes: Object.freeze([...reply.closes]),
    ...(reply.rationale === undefined ? {} : { rationale: reply.rationale }),
    usage: Object.freeze({ ...NO_USAGE, ...usage }),
    model,
    attempts,
  });
}
