import { describe, expect, it } from 'vitest';
import { withEditions, withMonthLinks, withTypeLinks, type FactEditionChoice } from '../app/index.js';
import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';
import { write, type AdapterTx, type JsonObject, type Mutation, type StorageAdapter } from '../graph_store/index.js';
import { circleGraphId, WHOLE, type ResolvedScope } from '../scopes/index.js';
import { companionsOf, partOf, readCompanions, statesADay } from './companions.js';
import { PW, world } from './controller.test-util.js';
import { createStatusContext, type CheckWindow } from './status-context.js';

// R-031 D33: the day is the event, and its time and place come with it. The keys are of the shapes Opus gave in the paid runs of B6 and C1.
const must = <T>(r: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!r.ok) throw new Error(`expected success: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
const BASE = Date.UTC(2027, 0, 1);
const idAt = (i: number): string => `note-${(BASE + i * 60_000).toString(36).padStart(9, '0')}-00-aaaaaa`;
let minted = 0;
const fact = (key: string, summary: string, extra: JsonObject = {}) => ({ id: idAt(++minted), data: { title: key, summary, key, ...extra } as JsonObject });
const TODAY = '2027-03-01';
const said = (event: ReturnType<typeof fact>, facts: ReadonlyArray<ReturnType<typeof fact>>, today = TODAY): string[] => companionsOf(event, facts, today).map((f) => f.data?.['summary'] as string);

describe('what a key says a fact is', () => {
  it.each([
    ['village quiz / date', 'village quiz', 'day'], ['Riverside Yoga / Day', 'riverside yoga', 'day'], ['thursday yoga / day and time', 'thursday yoga', 'day'], ['dad / clinic / day', 'dad / clinic', 'day'],
    ['canal trip / departure time', 'canal trip', 'time'], ['yoga / usual time', 'yoga', 'time'], ['ride / start place', 'ride', 'place'], ['yoga / venue', 'yoga', 'place'], ['dad / clinic / ward', 'dad / clinic', 'place'],
  ])('%s', (key, subject, part) => expect(partOf({ key })).toEqual({ subject, part }));
  it.each(['blue line taxi / told about new time', 'ride / start time announcement', 'yoga / what to bring', 'yoga / one-off time change', 'ride / planning meeting', 'date', '/ date', '', 'ride / places'])('%s is none of them', (key) => expect(partOf({ key })).toBeUndefined());
  it('only the day of an event brings anything', () => {
    expect(statesADay({ key: 'quiz / date', type: 'event' })).toBe(true);
    expect(statesADay({ key: 'quiz / date', when: '2027-03-21' })).toBe(true); // filed before there were types
    for (const data of [{ key: 'quiz / date' }, { key: 'form / date', type: 'task', when: '2027-03-21' }, { key: 'ride / planning meeting', type: 'event', when: '2027-03-21' }, { type: 'event' }]) expect(statesADay(data), JSON.stringify(data)).toBe(false);
  });
});

describe('which time and place go with an event', () => {
  const day = fact('village quiz / date', 'The quiz is on Sunday 21 March 2027', { type: 'event', when: '2027-03-21' });
  const time = fact('village quiz / start time', 'The quiz starts at 7pm');
  const place = fact('village quiz / place', 'The quiz is in the school hall');

  it('its own, the time first; no price, no other subject, nothing replaced', () => {
    const rest = [fact('village quiz / price', 'The quiz costs £5'), fact('quiz / time', 'Another quiz is at 9pm'), fact('village quiz night / time', 'Quiz night is at 8pm'), fact('village quiz / time', 'The quiz starts at 6pm', { state: 'superseded', supersededBy: time.id })];
    expect(said(day, [place, ...rest, time, day])).toEqual(['The quiz starts at 7pm', 'The quiz is in the school hall']);
  });
  it('none for a meeting about it, which is not its day', () => {
    expect(said(fact('village quiz / planning meeting', 'Quiz meeting on 3 March', { type: 'event', when: '2027-03-03' }), [time, place])).toEqual([]);
  });
  it('a time that names another day of the same subject stays with that day', () => {
    const [tenth, seventeenth] = [fact('dad / clinic / day', "Dad's clinic is on 10 March", { type: 'event', when: '2027-03-10' }), fact('dad / clinic / day', "Dad's clinic is on 17 March", { type: 'event', when: '2027-03-17' })];
    const all = [tenth, seventeenth, fact('dad / clinic / time', "Dad's clinic on 10 March starts at 2pm"), fact('dad / clinic / time', "Dad's clinic on March 17th starts at 9am"), fact('dad / clinic / place', "Dad's clinic is at Riverside")];
    expect(said(tenth, all)).toEqual(["Dad's clinic on 10 March starts at 2pm", "Dad's clinic is at Riverside"]);
    expect(said(seventeenth, all)).toEqual(["Dad's clinic on March 17th starts at 9am", "Dad's clinic is at Riverside"]);
  });
  it('but when the day was corrected, the time that names the old day still comes: it is the only one', () => {
    const moved = fact('dad / clinic / day', "Dad's clinic is on 17 March", { type: 'event', when: '2027-03-17' });
    const old = fact('dad / clinic / day', "Dad's clinic is on 10 March", { type: 'event', when: '2027-03-10', state: 'superseded', supersededBy: moved.id });
    expect(said(moved, [old, moved, fact('dad / clinic / time', "Dad's clinic on 10 March starts at 2pm")])).toEqual(["Dad's clinic on 10 March starts at 2pm"]);
  });
  it('in a brain that repeats: its edition\'s own time holds, else the standing one; never another edition\'s, nor one that starts later', () => {
    const on = (d: string) => fact('yoga / day', `Yoga on ${d}`, { type: 'event', when: d, edition: d });
    const usual = fact('yoga / usual time', 'Yoga is at 7pm', { standing: true });
    const oneOff = fact('yoga / class time', 'This class is at 6pm', { edition: '2027-01-28' });
    const later = fact('yoga / time', 'Yoga is at 7:30pm', { standing: true, from: '2027-04' });
    const all = [usual, oneOff, later, fact('yoga / venue', 'Yoga is in the hall', { standing: true })];
    expect(said(on('2027-01-28'), all)).toEqual(['This class is at 6pm', 'Yoga is in the hall']);
    expect(said(on('2027-02-04'), all)).toEqual(['Yoga is at 7pm', 'Yoga is in the hall']);
    expect(said(fact('yoga / day', 'Yoga is every Thursday', { type: 'event', standing: true }), all)).toEqual(['Yoga is at 7pm', 'Yoga is in the hall']);
    expect(said(on('2027-04-08'), all)).toContain('Yoga is at 7:30pm');
  });
});

type Fact = ReturnType<typeof fact>;
/** Files facts as approving does, each under one subject. */
async function file(adapter: StorageAdapter, graphId: string, facts: ReadonlyArray<Fact & { under?: string }>): Promise<void> {
  for (let at = 0; at < facts.length; at += 150) {
    const part = facts.slice(at, at + 150);
    const ops = [...[...new Set(part.map((f) => f.under ?? 'quiz'))].map((id) => ({ op: 'upsertNode', partition: 'category', id, mode: 'merge', data: { name: id } })), ...part.flatMap((f) => [{ op: 'upsertNode', partition: 'item', id: f.id, mode: 'merge', data: f.data }, { op: 'link', item: f.id, category: f.under ?? 'quiz', ensureNodes: false }])];
    const choices = part.flatMap((f): FactEditionChoice[] => (f.data['standing'] === true ? [{ item: f.id, standing: true as const }] : typeof f.data['edition'] === 'string' ? [{ item: f.id, edition: f.data['edition'] }] : []));
    must(await write(adapter, { ...withTypeLinks(withMonthLinks(withEditions({ version: 1, kind: 'mutation', graphId, ops } as unknown as Mutation, choices))), createIfMissing: true } as never));
  }
}
const quiz = (): Fact[] => [fact('village quiz / date', 'The quiz is on Saturday 20 March 2027', { type: 'event', when: '2027-03-20', state: 'superseded' }), fact('village quiz / time', 'The quiz starts at 7pm'), fact('village quiz / place', 'The quiz is in the school hall'), fact('village quiz / price', 'The quiz costs £5')];
const moved = (): Fact => fact('village quiz / date', 'The quiz is on Sunday 21 March 2027', { type: 'event', when: '2027-03-21' });

describe('in the three checks', () => {
  const NOW = Date.UTC(2027, 2, 18, 12);
  const scope = { scope: { kind: 'personal' }, graphId: 'g', provenance: { kind: 'personal' }, ...WHOLE } as unknown as ResolvedScope;
  const WINDOWS: Record<string, CheckWindow> = { pulse: { fromDay: '2027-03-18', toDay: '2027-03-24' }, 'coming-up': { fromDay: '2027-03-18', toDay: '2027-04-17' }, 'long-range': { fromDay: '2027-03-18', toDay: '2028-03-17' } };
  const texts = async (adapter: StorageAdapter, window: CheckWindow, lookup?: (s: ResolvedScope, ids: readonly string[]) => Promise<ReadonlySet<string>>) => {
    const v = must(await createStatusContext(adapter).read([scope], NOW, lookup, undefined, window));
    return { words: v.words.map((w) => w.summary), left: v.entriesLeftOut };
  };
  /** The quiz, its day corrected by a later note, then far more than 12,000 characters of newer facts with no date. */
  async function full() {
    const adapter = createMemoryAdapter();
    const old = quiz();
    const now = moved();
    await file(adapter, 'g', [...old, now, ...Array.from({ length: 2300 }, (_, i) => ({ ...fact(`chores / week ${i}`, `Put out the bins, and bring them in again, in week ${i} of the year.`), under: 'chores' }))]);
    return { adapter, time: old[1] as Fact, place: old[2] as Fact, day: now };
  }

  it.each(Object.keys(WINDOWS))('%s: the quiz comes first with its time and place, in a brain full of newer facts, its day corrected since', async (check) => {
    const { adapter } = await full();
    const { words } = await texts(adapter, WINDOWS[check] as CheckWindow);
    expect(words.slice(0, 3)).toEqual(['The quiz is on Sunday 21 March 2027', 'The quiz starts at 7pm', 'The quiz is in the school hall']);
    expect(words).not.toContain('The quiz costs £5'); // it is as old, and was lost as before: only the time and place are brought
    expect(words.filter((w) => w === 'The quiz starts at 7pm')).toHaveLength(1);
  });

  it('not when the event is outside the window, and not one the person has hidden', async () => {
    const { adapter, time } = await full();
    expect((await texts(adapter, { fromDay: '2027-05-01', toDay: '2027-05-07' })).words).not.toContain('The quiz starts at 7pm');
    const hidden = await texts(adapter, WINDOWS.pulse as CheckWindow, async (_s, ids) => new Set(ids.filter((id) => id === time.id)));
    expect(hidden.words.slice(0, 2)).toEqual(['The quiz is on Sunday 21 March 2027', 'The quiz is in the school hall']);
    expect(hidden.words).not.toContain('The quiz starts at 7pm');
  });

  it('in a small brain nothing is said twice, and nothing is counted as left out', async () => {
    const adapter = createMemoryAdapter();
    await file(adapter, 'g', [...quiz(), moved()]);
    expect(await texts(adapter, WINDOWS.pulse as CheckWindow)).toEqual({ words: ['The quiz is on Sunday 21 March 2027', 'The quiz starts at 7pm', 'The quiz is in the school hall', 'The quiz costs £5'], left: 0 });
  });
});

describe('in /events', () => {
  it('each event carries them; other lists do not; a member of an individual circle gets none that is not for them', async () => {
    const w = await world({ people: ['ann', 'bob'] });
    w.now.value = Date.UTC(2027, 2, 1, 12);
    for (const name of ['ann', 'bob']) w.tokens[name] = must(await w.users.login({ username: name, password: PW }, { clientKey: name })).token;
    const circleId = await w.circle(1, 'ann', [['bob', 'member']], 'individual');
    const [, time, place] = quiz() as [Fact, Fact, Fact];
    const day = moved();
    await file(w.graphs, circleGraphId(circleId), [{ ...day, data: { ...day.data, audience: 'everyone' } }, { ...time, data: { ...time.data, audience: 'everyone' } }, place]);
    const input = { type: 'event', scope: { kind: 'circle', circleId } };
    const details = async (who: string) => must(await w.caci.factsByType(w.tokens[who], input)).items.map((f) => f.details);
    expect(await details('ann')).toEqual([[{ id: time.id, summary: 'The quiz starts at 7pm' }, { id: place.id, summary: 'The quiz is in the school hall' }]]);
    expect(await details('bob')).toEqual([[{ id: time.id, summary: 'The quiz starts at 7pm' }]]);
    must(await w.caci.resolveFact(w.tokens.bob, { scope: input.scope, id: time.id, verb: 'clear' }));
    expect(await details('bob')).toEqual([undefined]);
    expect(await details('ann')).toHaveLength(1);
  });
});

describe('bounded', () => {
  it('reads only the subjects the events are filed under, not the brain', async () => {
    const adapter = createMemoryAdapter();
    const day = moved();
    await file(adapter, 'g', [...quiz(), day, ...Array.from({ length: 3000 }, (_, i) => ({ ...fact(`chores / week ${i}`, `Bins ${i}`), under: 'chores' }))]);
    const seen = new Set<string>();
    const spy: StorageAdapter = { ...adapter, transaction: (graphId, fn) => adapter.transaction(graphId, (tx: AdapterTx) => fn({ ...tx, edgesOf: async (p, id, page) => { const r = await tx.edgesOf(p, id, page); for (const e of r.items) seen.add(e.item); return r; } })) };
    const got = must(await readCompanions(spy, { graphId: 'g', ...WHOLE }, [day], TODAY));
    expect(got.get(day.id)).toHaveLength(2);
    expect(seen.size).toBe(5);
  });
});
