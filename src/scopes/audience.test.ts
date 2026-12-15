import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../graph_store/index.js';
import { canSeeFact, FACT_AUDIENCES, seesWholeBrain, type Viewer } from './index.js';

const MINE = 'entry_mine';
const OTHER = 'entry_other';
const viewer = (visibility: unknown, role: unknown, handles: readonly string[] = [MINE]): Viewer => ({ visibility, role, handles: new Set(handles) });

// The rule of R-030 D9 written out as data, apart from the function: what each role sees in an individual brain.
const FACTS = {
  everyone: { audience: 'everyone' },
  mine: { audience: 'entry', entry: MINE },
  other: { audience: 'entry', entry: OTHER },
  organisers: { audience: 'organisers' },
} as const;
const SEES = {
  owner: ['everyone', 'mine', 'other', 'organisers'],
  manager: ['everyone', 'mine', 'other', 'organisers'],
  member: ['everyone', 'mine'],
  observer: ['everyone'],
} as const;

/** Everything that is not a proper audience: for organisers only. */
const MALFORMED: ReadonlyArray<readonly [string, JsonObject | undefined]> = [
  ['no data', undefined],
  ['no audience', {}],
  ['only a title', { title: 'Rider2 has paid' }],
  ['an unknown audience', { audience: 'members' }],
  ['another case', { audience: 'Everyone' }],
  ['a space', { audience: 'everyone ' }],
  ['true', { audience: true }],
  ['null', { audience: null }],
  ['a list', { audience: ['everyone'] }],
  ['an object', { audience: { everyone: true } }],
  ['an entry with no handle', { audience: 'entry' }],
  ['an empty handle', { audience: 'entry', entry: '' }],
  ['a null handle', { audience: 'entry', entry: null }],
  ['a list of handles', { audience: 'entry', entry: [MINE] }],
  ['a handle in another case', { audience: 'entry', entry: MINE.toUpperCase() }],
  ['a handle but no audience', { entry: MINE }],
  ['organisers with the viewer\'s own handle', { audience: 'organisers', entry: MINE }],
];

describe('who is shown a fact (R-030 D8, D9)', () => {
  it('has the three audiences', () => {
    expect([...FACT_AUDIENCES].sort()).toEqual(['entry', 'everyone', 'organisers']);
  });

  for (const [role, sees] of Object.entries(SEES)) {
    it(`${role} in an individual brain sees ${sees.join(', ')} and nothing else`, () => {
      for (const [name, data] of Object.entries(FACTS)) expect(canSeeFact(viewer('individual', role), data), name).toBe((sees as readonly string[]).includes(name));
    });
  }

  it('in a shared brain every role sees every fact, whatever its audience says', () => {
    for (const role of Object.keys(SEES)) for (const data of [...Object.values(FACTS), ...MALFORMED.map(([, d]) => d)]) expect(canSeeFact(viewer('shared', role, []), data)).toBe(true);
  });

  it('a missing, unknown or malformed audience is for organisers only', () => {
    for (const [name, data] of MALFORMED) {
      for (const role of ['owner', 'manager']) expect(canSeeFact(viewer('individual', role), data), `${role}: ${name}`).toBe(true);
      for (const role of ['member', 'observer']) expect(canSeeFact(viewer('individual', role, [MINE, '']), data), `${role}: ${name}`).toBe(false);
    }
  });

  it('a member with no entry sees what is for everyone; one with two entries sees both', () => {
    expect(canSeeFact(viewer('individual', 'member', []), FACTS.everyone)).toBe(true);
    expect(canSeeFact(viewer('individual', 'member', []), FACTS.mine)).toBe(false);
    for (const data of [FACTS.mine, FACTS.other]) expect(canSeeFact(viewer('individual', 'member', [MINE, OTHER]), data)).toBe(true);
  });

  it('a visibility that is not plainly shared is individual', () => {
    for (const visibility of [undefined, null, '', 'Shared', 'public', true, 1]) {
      expect(canSeeFact(viewer(visibility, 'member'), FACTS.other), String(visibility)).toBe(false);
      expect(canSeeFact(viewer(visibility, 'member'), FACTS.everyone), String(visibility)).toBe(true);
    }
  });

  it('someone with no role, or one that is not a role, sees nothing in either kind of brain', () => {
    for (const visibility of ['individual', 'shared']) for (const role of [undefined, null, '', 'admin', 'Owner', 5]) for (const data of Object.values(FACTS)) expect(canSeeFact(viewer(visibility, role), data), `${visibility} ${String(role)}`).toBe(false);
  });

  it('only organisers, and everyone in a shared brain, see the whole of it', () => {
    for (const role of ['owner', 'manager', 'member', 'observer']) {
      expect(seesWholeBrain(viewer('shared', role))).toBe(true);
      expect(seesWholeBrain(viewer('individual', role))).toBe(role === 'owner' || role === 'manager');
    }
    expect(seesWholeBrain(viewer('shared', undefined))).toBe(false);
  });
});
