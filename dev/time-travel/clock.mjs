// A clock that can be moved, for trying the real service across weeks and years (T-483). It is the system's clock plus a shift: it is never
// frozen, as the service times its model calls by it, and it only goes forward, as going back would leave data dated in the future.

export const STEPS = Object.freeze(['day', 'week', 'month', 'year']);
/** The last day the clock may be moved to: far enough for any check, and short of dates the service does not read. */
export const LAST_DAY = '2099-12-31';
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A move that cannot be made, in words for the person. */
export class ClockError extends Error {}

/** The same time of day on another date, by the calendar of this machine's zone; a day the month does not have becomes its last. */
function onDate(ms, year, month, day) {
  const d = new Date(ms);
  const last = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(day, last), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime();
}

/** Where one step from `ms` leads: a day and a week keep the time of day when the clocks change, and 31 January is followed by 28 February. */
export function stepFrom(ms, step) {
  const d = new Date(ms);
  const [y, m, day] = [d.getFullYear(), d.getMonth(), d.getDate()];
  if (step === 'day' || step === 'week') return new Date(y, m, day + (step === 'day' ? 1 : 7), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime();
  if (step === 'month') return onDate(ms, y + Math.floor((m + 1) / 12), (m + 1) % 12, day);
  if (step === 'year') return onDate(ms, y + 1, m, day);
  throw new ClockError(`a step is one of ${STEPS.join(', ')}`);
}

/** `shift` is how far ahead it starts, in milliseconds; `system` is the clock underneath. */
export function createMovableClock({ shift = 0, system = Date.now } = {}) {
  let ahead = shift;
  const now = () => system() + ahead;
  const limit = Date.parse(`${LAST_DAY}T00:00:00Z`);
  function moveTo(ms) {
    if (!Number.isFinite(ms)) throw new ClockError('that is not a date');
    if (ms > limit) throw new ClockError(`the clock goes no further than ${LAST_DAY}`);
    const from = now();
    if (ms <= from) throw new ClockError('the clock only goes forward: to go back, stop this and start again with a fresh folder (--data)');
    ahead += ms - from;
  }
  return Object.freeze({
    now,
    shift: () => ahead,
    step: (step) => moveTo(stepFrom(now(), step)),
    /** To a date, `YYYY-MM-DD`, at the time of day it is now. */
    toDate(text) {
      const m = typeof text === 'string' ? DAY.exec(text) : null;
      const [y, month, day] = m === null ? [] : [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
      const real = m === null ? undefined : new Date(Date.UTC(y, month, day));
      if (real === undefined || real.getUTCMonth() !== month || real.getUTCDate() !== day) throw new ClockError('give a date like 2027-06-21');
      moveTo(onDate(now(), y, month, day));
    },
  });
}
