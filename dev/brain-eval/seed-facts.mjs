// Seeded scale brains (R-027 D21): deterministic facts written straight into the graph, with no model, to grow a brain to a
// size worth testing (500, 2,000, 10,000) at no cost. Most are everyday facts; a share are confusable with the scenarios:
// other events with dates, start times, places and prices, other people's contact details, medicines and appointments,
// and riders with similar names. None may hold a scenario's must or stale phrase or a distractor word (`safeFiller`), so a
// seeded fact can never answer a question by itself.
import { timeOf } from './scenario.mjs';
import { fillerCheck, seeded } from './pad.mjs';
import { tokens } from './text.mjs';

export const MAX_SEED_FACTS = 20_000;
/** At least this share of the seeded facts are confusable (D21 says a quarter). */
export const CONFUSABLE_SHARE = 0.3;
/** The seeded facts start this long before the scenario's first note and end before its last note. */
export const SEED_LEAD_MS = 90 * 86_400_000;
const FACTS_PER_WRITE = 200;

const EVENTS = ['Canal Ride', 'Summer Fete', 'Charity Walk', 'Club Quiz', 'Harvest Supper', 'Park Run', 'School Play', 'Book Club', 'Hill Climb', 'Night Ride', 'Village Show', 'Duck Race'];
const PEOPLE = ['Uncle Ray', 'Aunt Jean', 'Cousin Mia', 'Neighbour Tom', 'Grandad Bill', 'Friend Priya', 'Auntie Sue', 'Cousin Leo', 'Nephew Sam', 'Neighbour Ann'];
const RIDERS = Array.from({ length: 30 }, (_, i) => `Rider${i + 6}`);
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const TIMES = ['7am', '7:30am', '8:15am', '10am', '10:30am', '11am', '1pm', '2:30pm', '6pm', '7:45pm'];
const PLACES = ['the leisure centre', 'Station Road car park', 'the church hall', 'Oak Lane school', 'the market square', 'Mill Street bridge', 'the scout hut', 'Westfield rec'];
const CAFES = ['the Kettle Cafe', 'the Green Man', 'Bridge Tearooms', 'the Old Bakery', 'the Swan', 'Lock Keeper Cafe'];
const STREETS = ['Birch Avenue', 'Mill Lane', 'Station Road', 'Orchard Way', 'Church Street', 'Meadow Close'];
const DRUGS = ['Tablet C', 'Tablet D', 'Tablet E', 'Capsule F', 'Capsule G'];
const HOSPITALS = ['St Anne\'s Hospital', 'the Royal Infirmary', 'Northgate Clinic', 'the eye unit'];
const WARDS = ['Oak', 'Elm', 'Rowan', 'Cedar', 'Hazel'];
const ACTIVITIES = ['badminton', 'choir', 'pottery', 'tennis', 'judo', 'chess club', 'yoga'];
const FOOD = ['bread', 'milk', 'eggs', 'apples', 'pasta', 'rice', 'cheese', 'tomatoes', 'oranges', 'butter', 'flour', 'carrots'];
const CHORES = ['the bins', 'the recycling', 'the washing', 'the car', 'the lawn', 'the windows', 'the shed', 'the hallway', 'the gutters', 'the oven'];
const SHOWS = ['a quiz show', 'a cooking programme', 'a nature documentary', 'a gardening programme', 'an old comedy', 'a detective drama'];
const PLANTS = ['the roses', 'the tomatoes', 'the beans', 'the apple tree', 'the hedge', 'the herbs'];
const WEATHER = ['sunny', 'windy', 'foggy', 'cloudy', 'drizzly', 'frosty', 'warm', 'stormy'];

const pick = (random, list) => list[Math.floor(random() * list.length)];
const int = (random, lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
const slug = (text) => tokens(text).join('-');
const cat = (name) => ({ id: slug(name), name });
/** `date`, when given, is `{ year?, month (1 to 12), day, due? }`: the fact's own date (R-028 D14), a missing year resolved from the fact's time. */
const fact = (subject, topic, summary, categories, kind, date) => ({ title: `${subject}: ${topic}`, summary, key: `${subject.toLowerCase()} / ${topic}`, categories, kind, ...(date === undefined ? {} : { date }) });
const BILLS = ['water', 'phone', 'council tax', 'car insurance', 'gas', 'TV licence'];

const CONFUSABLE = [
  (r) => { const e = pick(r, EVENTS); const day = int(r, 1, 28); const month = int(r, 1, 12); const year = int(r, 2026, 2028); return fact(e, 'date', `The ${e} is on ${pick(r, WEEKDAYS)} ${day} ${MONTHS[month - 1]} ${year}.`, [cat(e), cat('Events')], 'confusable', { year, month, day }); },
  (r) => { const e = pick(r, EVENTS); return fact(e, 'start time', `The ${e} starts at ${pick(r, TIMES)}.`, [cat(e), cat('Events')], 'confusable'); },
  (r) => { const e = pick(r, EVENTS); return fact(e, 'start place', `The ${e} starts from ${pick(r, PLACES)}.`, [cat(e), cat('Events')], 'confusable'); },
  (r) => { const e = pick(r, EVENTS); return fact(e, 'route', `The ${e} route is about ${int(r, 5, 120)} km.`, [cat(e), cat('Events')], 'confusable'); },
  (r) => { const e = pick(r, EVENTS); return fact(e, 'cost', `The ${e} costs £${int(r, 3, 60)} a head.`, [cat(e), cat('Events'), cat('Money')], 'confusable'); },
  (r) => { const e = pick(r, EVENTS); return fact(e, 'places', `The ${e} has room for ${int(r, 10, 200)} people.`, [cat(e), cat('Events')], 'confusable'); },
  (r) => { const e = pick(r, EVENTS); return fact(e, 'food stop', `The ${e} stops for food at ${pick(r, CAFES)} after ${int(r, 5, 90)} km.`, [cat(e), cat('Events')], 'confusable'); },
  (r) => { const p = pick(r, RIDERS); const e = pick(r, EVENTS); return fact(p, `${e.toLowerCase()} payment`, `${p} paid £${int(r, 5, 60)} for the ${e}.`, [cat(e), cat('Payments')], 'confusable'); },
  (r) => { const p = pick(r, PEOPLE); return fact(p, 'phone number', `${p}'s phone number is 07700 900${String(int(r, 100, 999))}.`, [cat(p), cat('Contacts')], 'confusable'); },
  (r) => { const p = pick(r, PEOPLE); return fact(p, 'address', `${p} lives at ${int(r, 1, 99)} ${pick(r, STREETS)}.`, [cat(p), cat('Contacts')], 'confusable'); },
  (r) => { const p = pick(r, PEOPLE); return fact(p, 'birthday', `${p}'s birthday is ${int(r, 1, 28)} ${pick(r, MONTHS)}.`, [cat(p), cat('Birthdays')], 'confusable'); },
  (r) => { const p = pick(r, PEOPLE); return fact(p, 'medicine', `${p} takes ${int(r, 1, 3)} x ${pick(r, DRUGS)} each ${pick(r, ['morning', 'evening', 'day'])}.`, [cat(p), cat('Medication')], 'confusable'); },
  (r) => { const p = pick(r, PEOPLE); const day = int(r, 1, 28); const month = int(r, 1, 12); return fact(p, 'appointment', `${p} has an appointment at ${pick(r, HOSPITALS)}, ${pick(r, WARDS)} ward, on ${day} ${MONTHS[month - 1]} at ${pick(r, TIMES)}.`, [cat(p), cat('Appointments')], 'confusable', { month, day }); },
  (r) => { const p = pick(r, PEOPLE); const b = pick(r, BILLS); const day = int(r, 1, 28); const month = int(r, 1, 12); return fact(p, `${b} bill`, `${p} must pay the ${b} bill, £${int(r, 10, 400)}, by ${day} ${MONTHS[month - 1]}.`, [cat(p), cat('Bills'), cat('Money')], 'confusable', { month, day, due: true }); },
  (r) => { const p = pick(r, PEOPLE); return fact(p, 'activity', `${p} goes to ${pick(r, ACTIVITIES)} on ${pick(r, WEEKDAYS)}s.`, [cat(p), cat('Activities')], 'confusable'); },
];

const EVERYDAY = [
  (r) => { const f = pick(r, FOOD); return fact('Shopping', f, `Bought ${f} and ${pick(r, FOOD)} on ${pick(r, WEEKDAYS)}, about £${int(r, 1, 30)}.`, [cat('Shopping')], 'everyday'); },
  (r) => { const c = pick(r, CHORES); return fact('Chores', c, `Sorted ${c} on ${pick(r, WEEKDAYS)}; next time in ${int(r, 2, 6)} weeks.`, [cat('Chores'), cat('Home')], 'everyday'); },
  (r) => { const s = pick(r, SHOWS); return fact('Television', s, `Watched ${s} on ${pick(r, WEEKDAYS)}, episode ${int(r, 1, 40)}.`, [cat('Television')], 'everyday'); },
  (r) => { const p = pick(r, PLANTS); return fact('Garden', p, `Watered ${p}; ${int(r, 1, 30)} new shoots counted.`, [cat('Garden'), cat('Home')], 'everyday'); },
  (r) => { const w = pick(r, WEATHER); return fact('Weather', w, `A ${w} ${pick(r, WEEKDAYS)}, about ${int(r, -3, 31)} degrees.`, [cat('Weather')], 'everyday'); },
  (r) => { const f = pick(r, FOOD); return fact('Kitchen', f, `Ran out of ${f}; ${int(r, 1, 5)} packs on the list.`, [cat('Shopping'), cat('Kitchen')], 'everyday'); },
];

/** The words of a fact that `safeFiller` checks: everything a context or a search could show. */
const textOf = (f) => [f.title, f.summary, f.key, ...f.categories.map((c) => c.name)].join(' ');

/**
 * `count` facts for this scenario, oldest first: deterministic for the same scenario, count and seed. Each has a time (`at`, ms)
 * between `SEED_LEAD_MS` before the first note and the last note, a `title`, `summary`, `key` and one to three categories.
 * Throws a `RangeError` for a bad count or seed, and an `Error` when it cannot make enough distinct, safe facts.
 */
export function seedFacts(scenario, count, seed = 1) {
  if (!Number.isInteger(count) || count < 0 || count > MAX_SEED_FACTS) throw new RangeError(`seeded facts must be a whole number from 0 to ${MAX_SEED_FACTS}`);
  if (!Number.isInteger(seed)) throw new RangeError('seed must be a whole number');
  if (count === 0) return [];
  const random = seeded(seed * 7919 + 17);
  const first = timeOf(scenario.notes[0].at);
  const last = timeOf(scenario.notes.at(-1).at);
  const from = first - SEED_LEAD_MS;
  const span = Math.max(last - from, 1);
  const confusable = Math.ceil(count * CONFUSABLE_SHARE);
  const safe = fillerCheck(scenario);
  const used = new Set();
  const out = [];
  for (let i = 0; i < count; i++) {
    const templates = i < confusable ? CONFUSABLE : EVERYDAY;
    let made;
    for (let tries = 0; ; tries++) {
      made = pick(random, templates)(random);
      if (!used.has(made.summary) && safe(textOf(made))) break;
      if (tries > 5000) throw new Error(`could not make ${count} distinct, safe seeded facts for ${scenario.id}`);
    }
    used.add(made.summary);
    // de-duplicate the categories (two picks can name the same one) while keeping their order
    const categories = made.categories.filter((c, k) => made.categories.findIndex((d) => d.id === c.id) === k);
    const at = from + Math.floor(random() * span);
    const { date, ...rest } = made;
    out.push({ ...rest, categories, at, ...(date === undefined ? {} : whenOf(date, at)) });
  }
  return out.sort((a, b) => a.at - b.at || (a.summary < b.summary ? -1 : a.summary > b.summary ? 1 : 0));
}

const two = (n) => String(n).padStart(2, '0');

/** A seeded fact's `when` (`YYYY-MM-DD`) and `due` (R-028 D2, D3): a date with no year is the next such day on or after the fact's time. */
function whenOf(date, at) {
  let year = date.year;
  if (year === undefined) {
    const made = new Date(at);
    year = made.getUTCFullYear();
    if (Date.UTC(year, date.month - 1, date.day) < Date.UTC(year, made.getUTCMonth(), made.getUTCDate())) year++;
  }
  return { when: `${year}-${two(date.month)}-${two(date.day)}`, ...(date.due === true ? { due: true } : {}) };
}

/**
 * Writes seeded facts into one graph through the public `write`, as current facts like the product's own: an id minted at the
 * fact's own time, `title`, `summary` and `key`, linked to its categories. A category the graph already holds is linked as it
 * is (its data is never changed); a missing one is made with its name. No model is called.
 */
export async function writeSeedFacts(lib, adapter, graphId, facts) {
  let clock = 0;
  const ids = lib.createItemIdGenerator({ now: () => clock, prefix: 'note' });
  for (let at = 0; at < facts.length; at += FACTS_PER_WRITE) {
    const batch = facts.slice(at, at + FACTS_PER_WRITE);
    const wanted = [...new Set(batch.flatMap((f) => f.categories.map((c) => c.id)))];
    const known = new Set();
    let cursor = null;
    do {
      const r = await lib.query(adapter, { version: 1, graphId, from: { partition: 'category', ids: wanted }, traverse: { depth: 0 }, return: { shape: 'ids' }, page: { limit: 1000, ...(cursor === null ? {} : { cursor }) } });
      if (!r.ok) throw new Error(`could not read the categories: ${r.error.message}`);
      for (const ref of r.value.ids) known.add(ref.id);
      cursor = r.value.nextCursor ?? null;
    } while (cursor !== null);
    const ops = [];
    for (const f of batch) for (const c of f.categories) {
      if (known.has(c.id)) continue;
      known.add(c.id);
      ops.push({ op: 'upsertNode', partition: 'category', id: c.id, data: { name: c.name } });
    }
    for (const f of batch) {
      clock = Math.max(clock, f.at);
      const id = ids();
      ops.push({ op: 'upsertNode', partition: 'item', id, data: { title: f.title, summary: f.summary, key: f.key, ...(f.when === undefined ? {} : { when: f.when }), ...(f.due === true ? { due: true } : {}) } });
      for (const c of f.categories) ops.push({ op: 'link', item: id, category: c.id });
    }
    // a dated fact is linked to its months by the product's own code (R-028 D7), when the caller gives it
    const mutation = { version: 1, kind: 'mutation', graphId, ops };
    const w = await lib.write(adapter, lib.withMonthLinks === undefined ? mutation : lib.withMonthLinks(mutation));
    if (!w.ok) throw new Error(`could not write the seeded facts: ${w.error.message}`);
  }
}
