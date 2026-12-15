// Scopes (R-009): whose brain a request is about (the caller's own or one circle's), who may read or capture
// there, and keeping circle records and circle graphs in step. It joins the user controller (the session), the
// circle store (current role) and the graph store; `src/circles/` still cannot read a graph and the graph store
// learns nothing about circles or users.

export { circleGraphId, circleIdOfGraph, parseScope, PERSONAL } from './scope.js';
export type { Provenance, Scope } from './scope.js';
export { SCOPES_ERROR_CODES, scopesError } from './errors.js';
export type { ScopesError, ScopesErrorCode, ScopesResult } from './errors.js';
export { authoriseBrain, isOrganiser } from './policy.js';
export type { BrainAction } from './policy.js';
export { AUDIENCE_FIELD, canSeeFact, ENTRY_FIELD, FACT_AUDIENCES, seesWholeBrain } from './audience.js';
export type { FactAudience, Viewer } from './audience.js';
export { viewOfGraph } from './graph-view.js';
export { createScopeResolver, WHOLE } from './resolver.js';
export type { ResolvedScope, ScopeResolver, ScopeResolverInit } from './resolver.js';
export { afterAccountDeletion, withCircleGraphs } from './lifecycle.js';
export { planReconcile, reconcileCircleGraphs } from './reconcile.js';
export type { ReconcileInit, ReconcileReport } from './reconcile.js';
