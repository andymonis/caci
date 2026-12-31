import Anthropic from '@anthropic-ai/sdk';
import { err, ok, type JsonValue, type Result } from '../../graph_store/index.js';
import { runWithDeadline } from '../deadline.js';
import { llmError, type LlmError } from '../errors.js';
import type { ModelClient, ModelRequest, ModelResponse } from '../model-client.js';
import type { TokenUsage } from '../usage.js';
import { ANTHROPIC_KEY_SHAPE, ANTHROPIC_KEY_VARIABLE, readAnthropicKey } from '../api-key.js';
import { checkRequest } from '../request-check.js';
import { mapProviderError, redact } from './errors.js';
import { toProviderSchema } from './schema.js';

export interface AnthropicClientOptions {
  /** The API key. The caller supplies it (see `readAnthropicKey`); this component never reads the environment. */
  readonly apiKey: string;
  /** Default `https://api.anthropic.com`. */
  readonly baseURL?: string;
  /** The HTTP layer. Tests replace it with a fake provider. */
  readonly fetch?: typeof fetch;
  /** Retries the SDK makes on its own after a rate limit or server fault. Default 0: callers see every failure and decide. */
  readonly maxRetries?: number;
}

const DEFAULT_BASE_URL = 'https://api.anthropic.com';

export { ANTHROPIC_KEY_VARIABLE, readAnthropicKey };

function textOf(content: ReadonlyArray<{ type: string; text?: string }>): string {
  return content.filter((block) => block.type === 'text').map((block) => block.text ?? '').join('');
}

/**
 * A `ModelClient` for the Anthropic Messages API. Every request names its model; there is no
 * default. A request asking for JSON uses the provider's structured output with the schema
 * narrowed to what it accepts, and the reply is parsed (prose is `BAD_OUTPUT`). The key is held in
 * a closure and never appears on the object, in logs or in errors. A bad key shape is a coding
 * mistake and throws a `TypeError` that does not show the key.
 */
export function createAnthropicClient(options: AnthropicClientOptions): ModelClient {
  const { apiKey } = options;
  if (typeof apiKey !== 'string' || !ANTHROPIC_KEY_SHAPE.test(apiKey)) throw new TypeError('createAnthropicClient: apiKey must be the API key as text (printable characters, 8 to 512 of them, no spaces)');
  const sdk = new Anthropic({
    apiKey,
    authToken: null,
    webhookKey: null,
    baseURL: options.baseURL ?? DEFAULT_BASE_URL,
    maxRetries: options.maxRetries ?? 0,
    logLevel: 'off',
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });

  async function ask(request: ModelRequest, signal: AbortSignal, schema: Record<string, unknown> | undefined): Promise<Result<ModelResponse, LlmError>> {
    try {
      const message = await sdk.messages.create(
        {
          model: request.model,
          max_tokens: request.maxOutputTokens,
          messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
          ...(request.system === undefined ? {} : { system: request.system }),
          ...(schema === undefined && request.effort === undefined
            ? {}
            : { output_config: { ...(request.effort === undefined ? {} : { effort: request.effort }), ...(schema === undefined ? {} : { format: { type: 'json_schema' as const, schema } }) } }),
        },
        { signal },
      );
      if (message.stop_reason === 'refusal') {
        const category = message.stop_details?.category;
        return err(llmError('REFUSED', `the model declined to answer${category == null ? '' : ` (${category})`}`));
      }
      const cacheRead = message.usage.cache_read_input_tokens;
      const cacheCreation = message.usage.cache_creation_input_tokens;
      const usage: TokenUsage = {
        inputTokens: message.usage.input_tokens + (cacheCreation ?? 0) + (cacheRead ?? 0),
        outputTokens: message.usage.output_tokens,
        ...(cacheRead == null && cacheCreation == null ? {} : { cacheReadTokens: cacheRead ?? 0, cacheCreationTokens: cacheCreation ?? 0 }),
      };
      const text = textOf(message.content as Array<{ type: string; text?: string }>);
      if (schema === undefined) return ok({ model: message.model, output: { kind: 'text', text }, usage });
      // newer models (Opus 5.6 on) stop so when the reply never matched the schema; the SDK's types do not know it yet. What came is not to be read; asking again can succeed
      if ((message.stop_reason as string | null) === 'schema_enforcement_failed') {
        return err(llmError('BAD_OUTPUT', 'the model could not give its reply in the form asked for; try again', { retryable: true }));
      }
      if (message.stop_reason === 'max_tokens') {
        return err(llmError('BAD_OUTPUT', `the reply was cut off at the limit of ${request.maxOutputTokens} output tokens, so the JSON is incomplete`));
      }
      try {
        return ok({ model: message.model, output: { kind: 'json', value: JSON.parse(text) as JsonValue }, usage });
      } catch {
        return err(llmError('BAD_OUTPUT', 'the reply was asked to be JSON but is not'));
      }
    } catch (error) {
      return err(mapProviderError(error, apiKey));
    }
  }

  return Object.freeze({
    async complete(request: ModelRequest): Promise<Result<ModelResponse, LlmError>> {
      try {
        const problem = checkRequest(request);
        if (problem !== undefined) return err(problem);
        let schema: Record<string, unknown> | undefined;
        if (request.outputSchema !== undefined) {
          const converted = toProviderSchema(request.outputSchema);
          if (!converted.ok) return converted;
          schema = converted.value;
        }
        return await runWithDeadline((signal) => ask(request, signal, schema), { timeoutMs: request.timeoutMs, signal: request.signal });
      } catch (error) {
        return err(llmError('MODEL_ERROR', redact(`the call failed unexpectedly: ${error instanceof Error ? error.constructor.name : 'unknown'}`, apiKey)));
      }
    },
  });
}
