import { describe, expect, it } from 'vitest';
import { createEditionFiling } from './edition-filing.js';
import { createMemoryEditionStore, type EditionStore } from './editions.js';
import type { Circle } from './types.js';

// What the CaCi controller is given of a circle's editions (R-029 D7, T-434): how a note is filed, and starting a yearly edition once.

const circle = (repeats: Circle['repeats'], weekday?: Circle['weekday']) => ({ id: 'c1', name: 'x', visibility: 'shared', repeats, ...(weekday === undefined ? {} : { weekday }), createdAt: 0, updatedAt: 0 }) as unknown as Circle;
const filingFor = (c: Circle | undefined, editions: EditionStore = createMemoryEditionStore()) => createEditionFiling({ circles: { getCircle: async () => c }, editions, clock: () => 5 });
const AT = Date.parse('2028-01-13T22:00:00Z');

describe('createEditionFiling', () => {
  it('nothing for a circle that does not repeat or is gone', async () => {
    expect(await filingFor(circle('no')).filing('c1', AT, 'UTC')).toBeUndefined();
    expect(await filingFor(undefined).filing('c1', AT, 'UTC')).toBeUndefined();
  });

  it('a yearly circle: the default edition and the labels it has', async () => {
    const editions = createMemoryEditionStore();
    await editions.create({ circleId: 'c1', label: '2027', date: '2027-06-06', createdAt: 0 });
    expect(await filingFor(circle('yearly'), editions).filing('c1', AT, 'Europe/London')).toEqual({ repeats: 'yearly', current: '2028', known: ['2027'] });
    expect(await filingFor(circle('yearly'), editions).filing('c1', Date.parse('2027-06-10T12:00:00Z'), 'UTC')).toEqual({ repeats: 'yearly', current: '2027', known: ['2027'] });
  });

  it('weekly and monthly: the day\'s class or month, and no labels read', async () => {
    expect(await filingFor(circle('weekly', 'thursday')).filing('c1', AT, 'UTC')).toEqual({ repeats: 'weekly', weekday: 'thursday', current: '2028-01-13', known: [] });
    expect(await filingFor(circle('monthly')).filing('c1', AT, 'UTC')).toEqual({ repeats: 'monthly', current: '2028-01', known: [] });
  });

  it('start makes an edition, makes nothing the second time, and throws on any other failure', async () => {
    const editions = createMemoryEditionStore();
    const f = filingFor(circle('yearly'), editions);
    await f.start('c1', '2028');
    await f.start('c1', '2028');
    expect(await editions.list('c1')).toEqual([{ circleId: 'c1', label: '2028', createdAt: 5 }]);
    const broken = { list: editions.list, create: async () => ({ ok: false as const, error: { code: 'STORAGE_ERROR' as const, message: 'x' } }) };
    await expect(createEditionFiling({ circles: { getCircle: async () => circle('yearly') }, editions: broken as never }).start('c1', '2029')).rejects.toThrow();
  });
});
