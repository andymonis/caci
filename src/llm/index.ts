// The LLM component's public entry point. It talks to models only through the `ModelClient` port.
// Capabilities (categorise, and later others) live in `capabilities/`, one folder each.

export type { CategoriseEvent, CategoriseInput, CategoriseOptions, CategoryEntry, ContextOptions, ExistingNote, OpenFact, Proposal } from './capabilities/categorise/index.js';
export { horizonWindow, HORIZONS, isHorizon, isTimeZone } from './capabilities/status/index.js';
export type { Horizon, HorizonWindow, OpenCount, StatusAnswer, StatusEntry, StatusInput, StatusOptions } from './capabilities/status/index.js';
export { createLlm } from './create-llm.js';
export { factDateProblems, factDateText, factRange, isDay, isDue, isMonthCategoryId, localDay, MAX_RANGE_DAYS, monthCategoryId, monthName, MONTH_CATEGORY_PREFIX, monthsOf, overlaps, parseFactDate, weekdayOf } from './fact-dates.js';
export type { DateRange } from './fact-dates.js';
export { EDITION_CATEGORY_PREFIX, editionCategoryId, editionLine, factEditionProblems, isEditionCategoryId, isIndexCategoryId, occurrenceProblem } from './fact-editions.js';
export { canBeClosed, closingOf, FACT_TYPES, factTypeOf, isClosedFact, isFactType, isOpenFact, isTypeCategoryId, TYPE_CATEGORY_PREFIX, typeCategoriesOf, typeCategoryId, withoutClosing, withTidyType } from './fact-types.js';
export type { FactType } from './fact-types.js';
export { statusEditionLine, statusEditionProblem } from './fact-editions.js';
export type { EditionContext, RepeatKind, StatusEdition } from './fact-editions.js';
export type { TraceEvent } from './trace.js';
export type { Llm, LlmInit } from './create-llm.js';
export { CAPABILITIES, createLlmConfig, DEFAULT_ROUTES, DEFAULT_TIERS, EFFORTS, MODEL_TIERS, resolveModel } from './config.js';
export type { Capability, CapabilityRoute, LlmConfig, LlmConfigInput, ModelChoice, Effort, ModelTier } from './config.js';
export { ANTHROPIC_KEY_SHAPE, ANTHROPIC_KEY_VARIABLE, readAnthropicKey } from './api-key.js';
export { runWithDeadline } from './deadline.js';
export { createDemoModelClient } from './demo-client.js';
export type { DeadlineOptions } from './deadline.js';
export { LLM_ERROR_CODES, llmError } from './errors.js';
export type { LlmError, LlmErrorCode, LlmErrorOptions } from './errors.js';
export type { ModelClient, ModelMessage, ModelOutput, ModelRequest, ModelResponse } from './model-client.js';
export { checkRequest } from './request-check.js';
export { addUsage, isValidUsage, NO_USAGE, totalTokens } from './usage.js';
export type { TokenUsage } from './usage.js';
export { CONTROL_FILES, parseControls, SLOT_RULES } from './controls/controls.js';
export type { CategoriseControls, ControlFile, Controls, StatusControls } from './controls/controls.js';
export { SETTING_RANGES } from './controls/settings.js';
export type { CategoriseSettings, StatusSettings } from './controls/settings.js';
export { MAX_TEMPLATE_CHARS, parseTemplate, renderTemplate } from './controls/template.js';
export type { Template, TemplateRules } from './controls/template.js';
