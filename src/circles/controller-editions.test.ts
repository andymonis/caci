import { describe, expect, it } from 'vitest';
import { createMemoryEditionStore, type EditionStore } from './editions.js';
import { addMember, code, must, T0, world } from './controller.test-util.js';

// R-029 D4, D15, D17: whether a circle repeats, its first edition, who changes them, and who is told its editions.

const token = (name: string): string => `tok-${name}`;
const FORBIDDEN = { ok: false, error: { code: 'FORBIDDEN', message: 'your role in this circle does not allow that' } };
const NO_CIRCLE = { ok: false, error: { code: 'NOT_FOUND', message: 'no such circle' } };
const NO_EDITION = { ok: false, error: { code: 'NOT_FOUND', message: 'no such edition' } };
/** The code and the field of a refusal. */
const why = async (promise: Promise<{ ok: boolean; error?: { code: string; field?: string } }>): Promise<string | undefined> => {
  const r = await promise;
  return r.ok ? undefined : r.error?.field === undefined ? r.error?.code : `${r.error.code} ${r.error.field}`;
};

/** ann owner, bob manager, cat member, dan observer; eve is in no circle. */
async function team(input: Record<string, unknown>, extra: Parameters<typeof world>[0] = {}) {
  const w = world(extra);
  const made = await must(w.controller.create(token('ann'), { name: 'Hydra Ride', ...input }));
  await addMember(w, made.id, 'bob', 'manager', T0 + 1);
  await addMember(w, made.id, 'cat', 'member', T0 + 2);
  await addMember(w, made.id, 'dan', 'observer', T0 + 3);
  return { w, id: made.id, made };
}

describe('making a circle that repeats (R-029 D4)', () => {
  it('does not repeat when it is not said, and the view says so with no weekday key', async () => {
    const { made } = await team({});
    expect(made.repeats).toBe('no');
    expect('weekday' in made).toBe(false);
  });

  it('a weekly circle keeps its weekday, a monthly one needs nothing more, and neither has editions', async () => {
    const weekly = await team({ repeats: 'weekly', weekday: 'thursday' });
    expect([weekly.made.repeats, weekly.made.weekday]).toEqual(['weekly', 'thursday']);
    expect(await must(weekly.w.controller.editions(token('ann'), weekly.id))).toEqual({ items: [] });
    const monthly = await team({ repeats: 'monthly' });
    expect(monthly.made.repeats).toBe('monthly');
    expect((await must(monthly.w.controller.get(token('cat'), monthly.id))).repeats).toBe('monthly');
  });

  it('a yearly circle is made with its first edition, and its date when one is given (D15)', async () => {
    const dated = await team({ repeats: 'yearly', firstEdition: '2028', firstDate: '2028-06-04' });
    expect(dated.made.repeats).toBe('yearly');
    expect(await must(dated.w.controller.editions(token('ann'), dated.id))).toEqual({ items: [{ label: '2028', date: '2028-06-04' }] });
    expect((await dated.w.editions.get(dated.id, '2028'))?.createdAt).toBe(T0);
    const undated = await team({ repeats: 'yearly', firstEdition: '2027' });
    expect(await must(undated.w.controller.editions(token('ann'), undated.id))).toEqual({ items: [{ label: '2027' }] });
  });

  it.each([
    [{ repeats: 'daily' }, 'repeats'],
    [{ repeats: 'Yearly', firstEdition: '2028' }, 'repeats'],
    [{ repeats: 'weekly' }, 'weekday'],
    [{ repeats: 'weekly', weekday: 'Thursday' }, 'weekday'],
    [{ weekday: 'thursday' }, 'weekday'],
    [{ repeats: 'yearly', weekday: 'thursday', firstEdition: '2028' }, 'weekday'],
    [{ repeats: 'yearly' }, 'firstEdition'],
    [{ repeats: 'yearly', firstEdition: '28' }, 'firstEdition'],
    [{ repeats: 'yearly', firstEdition: 2028 }, 'firstEdition'],
    [{ repeats: 'yearly', firstEdition: '2028', firstDate: '2029-06-04' }, 'firstDate'],
    [{ repeats: 'yearly', firstEdition: '2028', firstDate: '4 June 2028' }, 'firstDate'],
    [{ repeats: 'weekly', weekday: 'thursday', firstEdition: '2028-01-13' }, 'firstEdition'],
    [{ repeats: 'monthly', firstDate: '2028-06-04' }, 'firstDate'],
    [{ firstEdition: '2028' }, 'firstEdition'],
    [{ repeats: 'yearly', firstEdition: '2028', edition: '2028' }, 'edition'],
  ])('%o is refused naming %s, and nothing is made', async (input, field) => {
    const w = world();
    expect(await why(w.controller.create(token('ann'), { name: 'Ride', ...input }))).toBe(`INVALID_INPUT ${field}`);
    expect((await must(w.controller.list(token('ann')))).items).toEqual([]);
  });

  it('when the first edition cannot be kept, the circle is not made either', async () => {
    const broken: EditionStore = { ...createMemoryEditionStore(), create: async () => ({ ok: false, error: { code: 'STORAGE_ERROR', message: '/secret/path' } }) };
    const w = world({ more: { editions: broken } });
    expect(await w.controller.create(token('ann'), { name: 'Ride', repeats: 'yearly', firstEdition: '2028' })).toEqual({ ok: false, error: { code: 'STORAGE_ERROR', message: 'the circle service could not complete the request' } });
    expect((await must(w.controller.list(token('ann')))).items).toEqual([]);
    expect((await must(w.controller.create(token('ann'), { name: 'Book club' }))).repeats).toBe('no');
  });
});

describe('changing whether a circle repeats (D4)', () => {
  it('only the owner changes it or the weekday; a manager may still rename it', async () => {
    const { w, id } = await team({});
    for (const name of ['bob', 'cat', 'dan']) {
      expect(await w.controller.update(token(name), id, { repeats: 'weekly', weekday: 'monday' }), name).toEqual(FORBIDDEN);
    }
    expect((await must(w.controller.update(token('ann'), id, { repeats: 'weekly', weekday: 'thursday' }))).weekday).toBe('thursday');
    expect(await w.controller.update(token('bob'), id, { weekday: 'tuesday' })).toEqual(FORBIDDEN);
    expect(await w.controller.update(token('bob'), id, { name: 'Ride', weekday: 'tuesday' })).toEqual(FORBIDDEN);
    expect((await must(w.controller.get(token('ann'), id))).weekday).toBe('thursday');
    expect((await must(w.controller.update(token('bob'), id, { name: 'Thursday Yoga' }))).name).toBe('Thursday Yoga');
  });

  it('a weekday alone moves a weekly circle\'s day, and is refused for any other', async () => {
    const weekly = await team({ repeats: 'weekly', weekday: 'thursday' });
    const moved = await must(weekly.w.controller.update(token('ann'), weekly.id, { weekday: 'tuesday' }));
    expect([moved.repeats, moved.weekday]).toEqual(['weekly', 'tuesday']);
    const plain = await team({});
    expect(await why(plain.w.controller.update(token('ann'), plain.id, { weekday: 'tuesday' }))).toBe('INVALID_INPUT weekday');
    expect((await must(plain.w.controller.get(token('ann'), plain.id))).repeats).toBe('no');
  });

  it('changing to yearly needs the first edition and makes it; once there are editions the kind stays', async () => {
    const { w, id } = await team({});
    expect(await why(w.controller.update(token('ann'), id, { repeats: 'yearly' }))).toBe('INVALID_INPUT firstEdition');
    const yearly = await must(w.controller.update(token('ann'), id, { repeats: 'yearly', firstEdition: '2029', firstDate: '2029-06-03' }));
    expect(yearly.repeats).toBe('yearly');
    expect(await must(w.controller.editions(token('ann'), id))).toEqual({ items: [{ label: '2029', date: '2029-06-03' }] });
    for (const input of [{ repeats: 'no' }, { repeats: 'monthly' }, { repeats: 'weekly', weekday: 'sunday' }]) {
      expect(await why(w.controller.update(token('ann'), id, input)), JSON.stringify(input)).toBe('INVALID_INPUT repeats');
    }
    expect((await must(w.controller.get(token('ann'), id))).repeats).toBe('yearly');
    // saying the kind it has changes nothing and makes no second first edition
    expect((await must(w.controller.update(token('ann'), id, { name: 'Hydra', repeats: 'yearly', firstEdition: '2030' }))).name).toBe('Hydra');
    expect((await must(w.controller.editions(token('ann'), id))).items.map((e) => e.label)).toEqual(['2029']);
  });

  it('a weekly or monthly circle with no editions may change kind, and back to not repeating', async () => {
    const { w, id } = await team({ repeats: 'weekly', weekday: 'thursday' });
    const monthly = await must(w.controller.update(token('ann'), id, { repeats: 'monthly' }));
    expect([monthly.repeats, 'weekday' in monthly]).toEqual(['monthly', false]);
    expect((await must(w.controller.update(token('ann'), id, { repeats: 'no' }))).repeats).toBe('no');
  });

  it('a first edition or date without repeats is refused by name', async () => {
    const { w, id } = await team({});
    expect(await why(w.controller.update(token('ann'), id, { firstEdition: '2028' }))).toBe('INVALID_INPUT repeats');
    expect(await why(w.controller.update(token('ann'), id, { name: 'x', firstDate: '2028-06-04' }))).toBe('INVALID_INPUT firstDate');
  });

  it('when changing to yearly cannot keep the first edition, the circle is left as it was', async () => {
    const good = createMemoryEditionStore();
    const broken: EditionStore = { ...good, create: async () => ({ ok: false, error: { code: 'STORAGE_ERROR', message: 'x' } }) };
    const { w, id } = await team({ repeats: 'weekly', weekday: 'friday' }, { more: { editions: broken } });
    expect(await code(w.controller.update(token('ann'), id, { repeats: 'yearly', firstEdition: '2028' }))).toBe('STORAGE_ERROR');
    const after = await must(w.controller.get(token('ann'), id));
    expect([after.repeats, after.weekday]).toEqual(['weekly', 'friday']);
  });
});

describe('who is told a circle\'s editions (D17)', () => {
  it('owners and managers always; in a shared circle its members and observers too', async () => {
    const shared = await team({ visibility: 'shared', repeats: 'yearly', firstEdition: '2028', firstDate: '2028-06-04' });
    for (const name of ['ann', 'bob', 'cat', 'dan']) expect(await must(shared.w.controller.editions(token(name), shared.id)), name).toEqual({ items: [{ label: '2028', date: '2028-06-04' }] });
  });

  it('in an individual circle a member and an observer are refused, as they are its people', async () => {
    const { w, id } = await team({ visibility: 'individual', repeats: 'yearly', firstEdition: '2028', firstDate: '2028-06-04' });
    for (const name of ['ann', 'bob']) expect((await must(w.controller.editions(token(name), id))).items).toHaveLength(1);
    for (const name of ['cat', 'dan']) expect(await w.controller.editions(token(name), id), name).toEqual(FORBIDDEN);
  });

  it('someone outside the circle gets the answer for a circle that does not exist', async () => {
    const { w, id } = await team({ visibility: 'shared', repeats: 'yearly', firstEdition: '2028' });
    expect(await w.controller.editions(token('eve'), id)).toEqual(NO_CIRCLE);
    expect(await w.controller.editions(token('eve'), 'c0000000000000099')).toEqual(NO_CIRCLE);
    expect(await w.controller.editions(token('eve'), 42)).toEqual(NO_CIRCLE);
    expect(await w.controller.setEditionDate(token('eve'), id, '2028', { date: '2028-06-04' })).toEqual(NO_CIRCLE);
    expect(await code(w.controller.editions('not-a-token', id))).toBe('UNAUTHENTICATED');
  });

  it('editions come oldest first, with a date only where one was set', async () => {
    const { w, id } = await team({ repeats: 'yearly', firstEdition: '2028' });
    await w.editions.create({ circleId: id, label: '2027', date: '2027-06-06', createdAt: T0 });
    await w.editions.create({ circleId: id, label: '2029', createdAt: T0 });
    expect(await must(w.controller.editions(token('ann'), id))).toEqual({ items: [{ label: '2027', date: '2027-06-06' }, { label: '2028' }, { label: '2029' }] });
  });
});

describe('an edition\'s date (D15)', () => {
  it('owners and managers set, change and clear it; members and observers are refused', async () => {
    const { w, id } = await team({ visibility: 'shared', repeats: 'yearly', firstEdition: '2029', firstDate: '2029-06-03' });
    expect(await must(w.controller.setEditionDate(token('ann'), id, '2029', { date: '2029-06-10' }))).toEqual({ label: '2029', date: '2029-06-10' });
    expect(await must(w.controller.setEditionDate(token('bob'), id, '2029', { date: null }))).toEqual({ label: '2029' });
    for (const name of ['cat', 'dan']) expect(await w.controller.setEditionDate(token(name), id, '2029', { date: '2029-06-03' }), name).toEqual(FORBIDDEN);
    expect(await must(w.controller.editions(token('cat'), id))).toEqual({ items: [{ label: '2029' }] });
  });

  it('a date out of the edition\'s year, not a real day or with other fields is refused by name, and nothing changes', async () => {
    const { w, id } = await team({ repeats: 'yearly', firstEdition: '2028', firstDate: '2028-06-04' });
    for (const [input, field] of [[{ date: '2029-06-04' }, 'date'], [{ date: '2028-02-30' }, 'date'], [{ date: 20280604 }, 'date'], [{}, 'date'], [{ date: '2028-06-05', label: '2029' }, 'label'], ['2028-06-05', 'body']] as const) {
      expect(await why(w.controller.setEditionDate(token('ann'), id, '2028', input)), JSON.stringify(input)).toBe(`INVALID_INPUT ${field}`);
    }
    expect((await w.editions.get(id, '2028'))?.date).toBe('2028-06-04');
  });

  it('an edition the circle does not have is not found, and none is made', async () => {
    const { w, id } = await team({ repeats: 'yearly', firstEdition: '2028' });
    for (const label of ['2029', '2028-06', '', 2028, undefined]) expect(await w.controller.setEditionDate(token('ann'), id, label, { date: '2029-06-04' }), String(label)).toEqual(NO_EDITION);
    expect((await w.editions.list(id)).map((e) => e.label)).toEqual(['2028']);
  });

  it('a circle that is not yearly has no dated editions', async () => {
    const { w, id } = await team({ repeats: 'weekly', weekday: 'thursday' });
    await w.editions.create({ circleId: id, label: '2027-01-07', createdAt: T0 });
    expect(await why(w.controller.setEditionDate(token('ann'), id, '2027-01-07', { date: '2027-01-07' }))).toBe('INVALID_INPUT date');
  });
});
