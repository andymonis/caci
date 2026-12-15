import type { JsonObject } from '../graph_store/index.js';
import { authoriseBrain, isOrganiser } from './policy.js';

// Who a fact in an `individual` circle brain is for (R-030 D8, D9). The role says what a person may do (`authoriseBrain`); this says which
// facts a person who may read is shown. The controller writes both fields; the model may not (D11).

/** `everyone` in the circle, the person an `entry` is about, or only the `organisers` (owners and managers). */
export const FACT_AUDIENCES = ['everyone', 'entry', 'organisers'] as const;
export type FactAudience = (typeof FACT_AUDIENCES)[number];

/** The fact fields that hold the audience and, for an `entry` fact, the handle of the entry it is about. */
export const AUDIENCE_FIELD = 'audience';
export const ENTRY_FIELD = 'entry';

/** The person asking, in one circle, right now. */
export interface Viewer {
  /** The circle's visibility: anything that is not plainly `shared` is treated as `individual`. */
  readonly visibility: unknown;
  readonly role: unknown;
  /** The handles of the entries linked to them in this circle. */
  readonly handles: ReadonlySet<string>;
}

/** Whether a viewer is shown every fact of the brain, so that nothing has to be left out for them. */
export const seesWholeBrain = (viewer: Viewer): boolean => authoriseBrain(viewer.role, 'read') && (viewer.visibility === 'shared' || isOrganiser(viewer.role));

/**
 * Whether this person is shown a fact with this data. Pure, and closed by default: a fact with no audience, an unknown one, or an
 * `entry` with no proper handle is for organisers only, and so is everything for a role that is not one of the four.
 */
export function canSeeFact(viewer: Viewer, data: JsonObject | undefined): boolean {
  if (seesWholeBrain(viewer)) return true;
  if (!authoriseBrain(viewer.role, 'read')) return false;
  const audience = data?.[AUDIENCE_FIELD];
  if (audience === 'everyone') return true;
  if (audience !== 'entry' || viewer.role !== 'member') return false; // an observer has no entry (D9)
  const handle = data?.[ENTRY_FIELD];
  return typeof handle === 'string' && handle !== '' && viewer.handles.has(handle);
}
