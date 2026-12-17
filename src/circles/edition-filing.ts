import { defaultEdition } from './default-edition.js';
import type { EditionStore } from './editions.js';
import type { CircleStore } from './store.js';

/** What filing a note is told about a circle that repeats (R-029 D7): how, the note's edition, and the yearly editions there are. */
export interface CircleEditionFiling {
  readonly repeats: 'weekly' | 'monthly' | 'yearly';
  readonly weekday?: string;
  readonly current: string;
  readonly known: readonly string[];
}

/**
 * The two things the CaCi controller needs of a circle's editions, without depending on this component: how a note made `at` in
 * `timeZone` is filed (`undefined` for a circle that does not repeat, or is gone), and starting a yearly edition when a note that
 * needs it is approved, with the date an organiser gave. Starting one that is there already does nothing (its date included), so a retried approval makes no second; any other failure
 * throws, and the caller writes nothing.
 */
export function createEditionFiling(init: { readonly circles: Pick<CircleStore, 'getCircle'>; readonly editions: Pick<EditionStore, 'list' | 'create'>; readonly clock?: () => number }) {
  const clock = init.clock ?? Date.now;
  return Object.freeze({
    async filing(circleId: string, at: number, timeZone: string): Promise<CircleEditionFiling | undefined> {
      const circle = await init.circles.getCircle(circleId);
      if (circle === undefined || circle.repeats === 'no') return undefined;
      const editions = circle.repeats === 'yearly' ? await init.editions.list(circleId) : [];
      const made = defaultEdition(circle.repeats, circle.weekday, editions, at, timeZone);
      if (made === undefined) return undefined;
      return Object.freeze({ repeats: circle.repeats, ...(circle.weekday === undefined ? {} : { weekday: circle.weekday }), current: made.label, known: Object.freeze(editions.map((e) => e.label)) });
    },
    async start(circleId: string, label: string, date?: string): Promise<void> {
      const made = await init.editions.create({ circleId, label, ...(date === undefined ? {} : { date }), createdAt: clock() });
      if (!made.ok && made.error.code !== 'CONFLICT') throw new Error('the edition could not be started');
    },
  });
}
