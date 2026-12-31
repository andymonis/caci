// The CaCi controller (R-003): the layer a front end calls. It binds capture and browsing to the signed-in
// person: the graph always comes from the session, a proposal belongs to the account that made it, and one
// account cannot use up the shared capacity or the model bill. It uses the user controller, the capture
// controller, the LLM component and the graph store only through their public entry points.

export { CACI_ERROR_CODES, caciError } from './errors.js';
export type { CaciError, CaciErrorCode, CaciOwnError } from './errors.js';
export { CHECK_HORIZON, CHECKS, createCaciController, MAX_NOTE_CHARS, MAX_STATUS_REQUEST_CHARS, viewOf } from './controller.js';
export type { Check } from './controller.js';
export type { FactListView, ListedFact, ListedType } from './fact-list.js';
export type { ApprovedView, CaciControllerInit, CaciController, CaciLimits, ChangesView, AudienceView, ClosingView, ConflictView, EditionLevelView, LedgerEntryView, LedgerView, ProposalView, SearchView, SourceView, StatusFact, StatusView, TypedView, TypeView } from './controller.js';
export { DEFAULT_SEARCH_RESULTS, MAX_SEARCH_RESULTS } from './search.js';
export type { FactHit } from './search.js';
export { SOURCE_NOT_KEPT } from './controller.js';
export type { StatusContextLimits } from './status-context.js';
export { DEFAULT_STATUS_CONTEXT_LIMITS } from './status-context.js';
export { capData, DEFAULT_PAGE, MAX_DATA_CHARS, MAX_PAGE } from './browse.js';
export type { CategoryItemsPage, CategoryPage, CategoryView, GraphSummary, ItemDetail, ItemView, PageInput } from './browse.js';
export type { BrainLimits, BrainScope, MineCategory, MineCategoryItemsPage, MineCategoryPage, MineItemDetail, MineSummary } from './brain.js';
export { createUsageRecorder, recordsFromTrace, USAGE_WARNING } from './usage-recorder.js';
export type { UsageCall, UsageContext, UsageRecorder, UsageRecorderInit } from './usage-recorder.js';
export { defaultVerbs, MAX_VERB_HELP_CHARS, MAX_VERBS, parseVerbs, QUICK_COMMANDS, VERBS_FILE } from './verbs.js';
export type { Verb, VerbEffect, Verbs } from './verbs.js';
export type { FactRef, ResolutionsView, ReopenedView, ResolutionView, ResolvedView } from './controller.js';
export { createResolutionCleaner } from './resolution-clean.js';
export type { CleanReport, ResolutionCleaner, ResolutionCleanInit } from './resolution-clean.js';
