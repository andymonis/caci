import { describe, expect, it } from 'vitest';
import { createMemoryEditionStore, editionDateProblem, editionLabelProblem, type Edition, type EditionStore } from './index.js';
import { editionStoreCases } from './testing/edition-cases.js';
import { runEditionStoreConformance } from './testing/index.js';

runEditionStoreConformance(() => createMemoryEditionStore(), { describe, it });

const ok = <T>(value: T) => ({ ok: true as const, value });
/** Stores that are wrong in one way each: the suite must catch every one, or it proves nothing about the others. */
const BROKEN: Readonly<Record<string, (good: EditionStore) => Partial<EditionStore>>> = {
  'replaces an edition that is there': (g) => ({ create: async (e) => { if ((await g.get(e.circleId, e.label)) !== undefined) { await g.removeForCircle(e.circleId); } return g.create(e); } }),
  'lists in the order made': (g) => { const made: string[] = []; return { create: async (e) => { made.push(e.label); return g.create(e); }, list: async (c) => [...(await g.list(c))].sort((a, b) => made.indexOf(a.label) - made.indexOf(b.label)) }; },
  'the latest is the last made': (g) => { let last: Edition | undefined; return { create: async (e) => { const r = await g.create(e); if (r.ok) last = r.value; return r; }, latest: async (c) => (last?.circleId === c ? last : g.latest(c)) }; },
  'lists every circle': (g) => ({ list: async (c) => [...(await g.list(c)), ...(c === 'c0000000000000001' ? await g.list('c0000000000000002') : [])] }),
  'has no cap': (g) => ({ create: async (e) => { const r = await g.create(e); return r.ok || r.error.code !== 'LIMIT_REACHED' ? r : ok(e); } }),
  'sets the date in every circle': (g) => ({ setDate: async (c, l, d) => { await g.setDate('c0000000000000002', l, d); return g.setDate(c, l, d); } }),
  'never clears a date': (g) => ({ setDate: async (c, l, d) => (d === null ? ok((await g.get(c, l)) as Edition) : g.setDate(c, l, d)) }),
  'makes a missing edition when given a date': (g) => ({ setDate: async (c, l, d) => { if ((await g.get(c, l)) === undefined) await g.create({ circleId: c, label: l, createdAt: 0 }); return g.setDate(c, l, d); } }),
  'keeps the editions of a circle': (g) => ({ removeForCircle: async (c) => (await g.list(c)).length }),
  'returns what it keeps': (g) => { const kept = new Map<string, Edition>(); return { create: async (e) => { const r = await g.create(e); if (r.ok) kept.set(e.circleId + e.label, e); return r; }, get: async (c, l) => kept.get(c + l) ?? g.get(c, l) }; },
};
describe('the suite catches deliberately broken stores', () => {
  for (const [name, breakIt] of Object.entries(BROKEN)) {
    it(name, async () => {
      let caught = 0;
      for (const c of editionStoreCases()) {
        const make = (): EditionStore => { const good = createMemoryEditionStore(); return { ...good, ...breakIt(good) }; };
        try {
          await c.run(make(), async () => make());
        } catch {
          caught++;
        }
      }
      expect(caught).toBeGreaterThan(0);
    });
  }
});

describe('an edition\'s label suits its circle (R-029 D6)', () => {
  const yearly = { repeats: 'yearly' } as const;
  const monthly = { repeats: 'monthly' } as const;
  const thursdays = { repeats: 'weekly', weekday: 'thursday' } as const;
  it.each([
    [yearly, '2028'], [yearly, '1900'], [yearly, '2199'],
    [monthly, '2028-06'], [monthly, '2028-01'], [monthly, '2028-12'],
    [thursdays, '2027-01-07'], [thursdays, '2027-03-04'], [thursdays, '2024-02-29'],
  ] as const)('%o takes %s', (schedule, label) => {
    expect(editionLabelProblem(schedule, label)).toBeUndefined();
  });
  it.each([
    [yearly, '28', 'must be like "2028"'], [yearly, '2028-06', 'must be like "2028"'], [yearly, ' 2028', 'must be like'], [yearly, '1899', 'from 1900 to 2199'], [yearly, '2200', 'from 1900 to 2199'], [yearly, 2028, 'must be like'],
    [monthly, '2028', 'must be like "2028-06"'], [monthly, '2028-13', 'must be like'], [monthly, '2028-00', 'must be like'], [monthly, '2028-6', 'must be like'],
    [thursdays, '2027-01-08', 'must be a thursday, and 2027-01-08 is a friday'], [thursdays, '2027-01-04', 'is a monday'], [thursdays, '2027-02-30', 'a real day'], [thursdays, '2027-02-29', 'a real day'], [thursdays, '2028-02-29', 'is a tuesday'], [thursdays, '2027-01', 'must be like "2028-01-13"'],
    [{ repeats: 'no' }, '2028', 'does not repeat'],
  ] as const)('%o refuses %o', (schedule, label, words) => {
    expect(editionLabelProblem(schedule, label, 'occurrence')).toContain(words);
  });
  it('names the field it is given', () => {
    expect(editionLabelProblem(yearly, 'x', 'occurrence')).toMatch(/^occurrence must be/);
    expect(editionLabelProblem(yearly, 'x')).toMatch(/^label must be/);
  });
  it('weekly labels follow the weekday of every day of a year', () => {
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
    for (let n = 0; n < 366; n++) {
      const date = new Date(Date.UTC(2028, 0, 1 + n));
      const label = date.toISOString().slice(0, 10);
      const takes = days.filter((weekday) => editionLabelProblem({ repeats: 'weekly', weekday }, label) === undefined);
      expect(takes).toEqual([days[(date.getUTCDay() + 6) % 7]]);
    }
  });
});

describe('an edition\'s date (R-029 D15)', () => {
  it('is a real day in the edition\'s own year, for a yearly circle only', () => {
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', '2028-06-04')).toBeUndefined();
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', '2028-01-01')).toBeUndefined();
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', '2028-12-31')).toBeUndefined();
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', '2029-06-04')).toContain('must be in 2028');
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', '2027-12-31')).toContain('must be in 2028');
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', '2028-06-31')).toContain('a real day like "2028-06-04"');
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', '2028-06')).toContain('a real day');
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', '4 June 2028')).toContain('a real day');
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', null)).toContain('a real day');
    expect(editionDateProblem({ repeats: 'monthly' }, '2028-06', '2028-06-04')).toContain('only an edition of a circle that repeats yearly');
    expect(editionDateProblem({ repeats: 'weekly', weekday: 'sunday' }, '2028-06-04', '2028-06-04')).toContain('only');
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', '2028-06-04', 'firstDate')).toBeUndefined();
    expect(editionDateProblem({ repeats: 'yearly' }, '2028', 'x', 'firstDate')).toMatch(/^firstDate must/);
  });
});
