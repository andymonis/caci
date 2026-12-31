// The application layer: the controller that connects input, the LLM component and the graph
// store. It reaches both only through their public entry points.

export { APP_ERROR_CODES, appError } from './errors.js';
export type { AppError, AppErrorCode } from './errors.js';
export { createItemIdGenerator } from './ids.js';
export type { ItemIdGenerator, ItemIdOptions } from './ids.js';
export { INPUT_KINDS, parseInput } from './input.js';
export type { AudioInput, ImageInput, Input, InputKind, TextInput } from './input.js';
export { normaliseInput, normaliseText } from './normalise.js';
export type { InputNormaliser, Normalisers } from './normalise.js';
export { describeSummary, summarise } from './summary.js';
export type { AddedFact, ExistingNodes, Link, ProposalSummary, RemovedItem } from './summary.js';
export { createController, DEFAULT_CONTROLLER_OPTIONS } from './controller.js';
export type { Approved, ConflictChoice, Controller, ControllerError, ControllerInit, ProposeOptions, Removed, RemovedFact, Closed, Retyped, TidiedCategory } from './controller.js';
export type { PendingProposal } from './pending.js';
export { DEFAULT_CANDIDATE_OPTIONS, madeAt, rankCandidates, readCandidates, readCandidatesAndHistory, readOpenFacts, MAX_OPEN_SHOWN, wordsOf } from './candidates.js';
export { isCurrentFact } from './fact-state.js';
export { isMonthOp, withMonthLinks } from './month-links.js';
export { isTypeOp, retypeOps, typesOf, withTypeLinks, withTypes } from './type-links.js';
export type { FactTypeChoice } from './type-links.js';
export { describeConflicts, findConflicts, keepCurrent, proposedFacts, sameValue } from './conflicts.js';
export type { Conflict, ConflictKind, ProposedFact } from './conflicts.js';
export type { Candidate, CandidateOptions, EarlierFact, ItemRow, OpenCandidate } from './candidates.js';
export { audienceKey, chooseAudiences, describeAudiences, peopleNamed, takeFor, withAudiences } from './audience.js';
export type { Audience, FactAudienceChoice, FilingPeople, NamedPerson } from './audience.js';
export { describeEditions, editionOptions, editionsToStart, isEditionOp, levelKey, sameLevel, takeEditions, withEditions } from './editions.js';
export type { EditionFiling, FactEditionChoice } from './editions.js';
export type { Closing } from './closings.js';
