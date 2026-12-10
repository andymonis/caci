import type { JsonObject } from '../graph_store/index.js';

/**
 * Whether a fact is current (R-027 D10): an item a later fact replaced is kept, marked `state: "superseded"`, and every reader
 * that shows facts leaves it out unless it says otherwise. A fact stored before R-027 has no `state` and is current.
 */
export const isCurrentFact = (data: JsonObject | undefined): boolean => data?.['state'] !== 'superseded';
