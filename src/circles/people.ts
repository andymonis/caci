import type { UserStore } from '../users/index.js';
import type { EntryStore } from './entries.js';
import type { CircleStore } from './store.js';

/** Who takes part in a circle, for the step that files a note and must know whose names are in it (R-030 D11, D13). For trusted code only. */
export interface CirclePeople {
  readonly entries: ReadonlyArray<{ readonly handle: string; readonly name: string }>;
  /** The usernames and display names of everyone who is not an owner or a manager, each with the handles of the entries linked to them. */
  readonly members: ReadonlyArray<{ readonly name: string; readonly handles: readonly string[] }>;
}

/** Reads a circle's entries and its members' names, afresh on every call. A store that fails throws, so nothing is filed without the check. */
export function createCirclePeople(init: { readonly circles: Pick<CircleStore, 'listMembers'>; readonly entries: Pick<EntryStore, 'list'>; readonly directory: Pick<UserStore, 'get'> }): (circleId: string) => Promise<CirclePeople> {
  return async (circleId) => {
    const entries = await init.entries.list(circleId);
    const members: Array<{ name: string; handles: readonly string[] }> = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<CircleStore['listMembers']>> = await init.circles.listMembers(circleId, { limit: 100, cursor });
      for (const m of page.items) {
        if (m.role === 'owner' || m.role === 'manager') continue;
        const person = await init.directory.get(m.userId);
        if (person === undefined) continue;
        const handles = Object.freeze(entries.filter((e) => e.userId === m.userId).map((e) => e.handle));
        for (const name of new Set([person.username, person.displayName])) members.push({ name, handles });
      }
      cursor = page.nextCursor;
    } while (cursor !== null);
    return Object.freeze({ entries: Object.freeze(entries.map((e) => Object.freeze({ handle: e.handle, name: e.name }))), members: Object.freeze(members) });
  };
}
