import type { JsonValue, Mutation, Op } from '../graph_store/index.js';

// Who each new fact is for, in a brain whose members see only their own entries (R-030 D8, D11 to D13). The model says it in words
// (`data.for`); this turns the words into the audience the brain keeps, and is careful in one direction only: whatever is unclear, names
// somebody it should not, or belongs to a person with no entry is for organisers until a person says otherwise. Pure.

/** Someone whose name must not be in a fact others are shown: an entry, or a member who is not an organiser. */
export interface NamedPerson {
  readonly name: string;
  /** The handles this name stands for: an entry's own, or those of the entries linked to this member. Empty for a member with none. */
  readonly handles: readonly string[];
}

/** Who takes part in a circle, as the filing step needs it. It is never sent to a model. */
export interface FilingPeople {
  readonly entries: ReadonlyArray<{ readonly handle: string; readonly name: string }>;
  /** Other names the same people go by: the usernames and display names of members who are not organisers. */
  readonly members: readonly NamedPerson[];
}

export type Audience = 'everyone' | 'entry' | 'organisers';

/** Who one new fact is for, and what an organiser should know before approving it. */
export interface FactAudienceChoice {
  /** The fact's id in the proposal. */
  readonly item: string;
  readonly audience: Audience;
  /** For `entry`: the handle. */
  readonly entry?: string;
  /** For `entry`: the name of that entry, for people to read. */
  readonly entryName?: string;
  /** The model named this person, and no entry has the name: one can be made when approving. */
  readonly unknownName?: string;
  /** Held back to organisers because the fact, or a category it is filed under, names these people. */
  readonly names?: readonly string[];
}

const isObject = (v: unknown): v is Record<string, JsonValue> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A name or a text as plain words, so that case, width and punctuation make no difference: " anna o brien ". */
const plain = (text: string): string => ` ${text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** Which of these people are named in the text, whole words only; a longer name is read first, so "Ann Bell" does not also name "Ann". */
export function peopleNamed(text: string, people: readonly NamedPerson[]): NamedPerson[] {
  let rest = plain(text);
  const found: NamedPerson[] = [];
  const named = people.map((p) => ({ p, words: plain(p.name) })).filter((x) => x.words.trim() !== '');
  for (const { p, words } of named.sort((a, b) => b.words.length - a.words.length)) {
    if (!rest.includes(words)) continue;
    found.push(p);
    // people who share a name are all named by it
    for (const other of named) if (other.p !== p && other.words === words && !found.includes(other.p)) found.push(other.p);
    while (rest.includes(words)) rest = rest.replace(words, ' | ');
  }
  return found;
}

/** The audience a stored fact has, as one word to compare: absent for organisers, which is also what no audience means. */
export function audienceKey(data: unknown): string | undefined {
  if (!isObject(data)) return undefined;
  if (data.audience === 'everyone') return 'everyone';
  return data.audience === 'entry' && typeof data.entry === 'string' ? `entry:${data.entry}` : undefined;
}

const isNewFact = (op: Op): op is Extract<Op, { op: 'upsertNode' }> => op.op === 'upsertNode' && op.partition === 'item' && !(isObject(op.data) && op.data.state === 'superseded');

/** Takes the model's `for` out of every fact: the facts as they were, and what was said of each. */
export function takeFor(mutation: Mutation): { readonly mutation: Mutation; readonly said: ReadonlyMap<string, string> } {
  const said = new Map<string, string>();
  const ops = mutation.ops.map((op) => {
    if (op.op !== 'upsertNode' || !isObject(op.data) || !('for' in op.data)) return op;
    const { for: who, ...data } = op.data;
    if (op.partition === 'item' && typeof who === 'string') said.set(op.id, who);
    return { ...op, data } as Op;
  });
  return { mutation: { ...mutation, ops }, said };
}

/**
 * Who each new fact is for, from what the model said: `everyone`, or the person whose entry has that name, ignoring case; anything else is
 * organisers. A fact for everyone that names anyone, and a fact for one person that names another, is held back to organisers (D13), and
 * the names of the categories it is filed under count as part of it, because they are shown with it.
 */
export function chooseAudiences(mutation: Mutation, said: ReadonlyMap<string, string>, people: FilingPeople, categoryNames: ReadonlyMap<string, string>): FactAudienceChoice[] {
  const named: NamedPerson[] = [...people.entries.map((e) => ({ name: e.name, handles: [e.handle] })), ...people.members];
  const newNames = new Map(mutation.ops.flatMap((op) => (op.op === 'upsertNode' && op.partition === 'category' && isObject(op.data) && typeof op.data.name === 'string' ? [[op.id, op.data.name] as const] : [])));
  return mutation.ops.filter(isNewFact).map((op) => {
    const who = plain(said.get(op.id) ?? '').trim();
    if (who === '' || who === 'organisers' || who === 'organizers') return { item: op.id, audience: 'organisers' };
    const entry = who === 'everyone' ? undefined : people.entries.find((e) => plain(e.name).trim() === who);
    if (who !== 'everyone' && entry === undefined) return { item: op.id, audience: 'organisers', unknownName: (said.get(op.id) as string).trim() };
    const data = isObject(op.data) ? op.data : {};
    const filedUnder = mutation.ops.flatMap((o) => (o.op === 'link' && o.item === op.id ? [o.category, newNames.get(o.category) ?? '', categoryNames.get(o.category) ?? ''] : []));
    const texts = [...['title', 'summary', 'key'].map((k) => (typeof data[k] === 'string' ? data[k] : '')), ...filedUnder];
    const others = new Set(texts.flatMap((t) => peopleNamed(t, named)).filter((p) => entry === undefined || !p.handles.includes(entry.handle)).map((p) => p.name));
    if (others.size > 0) return { item: op.id, audience: 'organisers', names: Object.freeze([...others].sort()) };
    return entry === undefined ? { item: op.id, audience: 'everyone' } : { item: op.id, audience: 'entry', entry: entry.handle, entryName: entry.name };
  });
}

/** The mutation with the audience written on every new fact (and nothing the model may have put there). */
export function withAudiences(mutation: Mutation, choices: readonly FactAudienceChoice[]): Mutation {
  const of = new Map(choices.map((c) => [c.item, c]));
  return {
    ...mutation,
    ops: mutation.ops.map((op) => {
      if (!isNewFact(op)) return op;
      const c = of.get(op.id);
      const data = Object.fromEntries(Object.entries(isObject(op.data) ? op.data : {}).filter(([k]) => k !== 'audience' && k !== 'entry'));
      return { ...op, data: { ...data, audience: c?.audience ?? 'organisers', ...(c?.audience === 'entry' && c.entry !== undefined ? { entry: c.entry } : {}) } } as Op;
    }),
  };
}

const list = (names: readonly string[]): string => names.join(', ');
/** Who will see each fact, in plain words for the preview. `titleOf` gives a fact's title. */
export function describeAudiences(choices: readonly FactAudienceChoice[], titleOf: (item: string) => string): string {
  return [
    'Who will see each fact:',
    ...choices.map((c, i) => {
      const who = c.audience === 'everyone' ? 'everyone' : c.audience === 'entry' ? `${c.entryName ?? c.entry ?? ''} and the organisers` : 'only the organisers';
      const why = c.unknownName !== undefined ? ` (no entry is called ${JSON.stringify(c.unknownName)}; you can make one)` : c.names !== undefined ? ` (held back because it names ${list(c.names)})` : '';
      return `  ${i + 1}. ${titleOf(c.item)}: ${who}${why}`;
    }),
  ].join('\n');
}
