import { describe, expect, it } from 'vitest';
import { createMemoryEntryStore, ENTRY_HANDLE_PATTERN, entryNameKey, isEntryHandle, newEntryHandle, parseEntryName, type Entry, type EntryStore } from './index.js';
import { entryStoreCases } from './testing/entry-cases.js';
import { runEntryStoreConformance } from './testing/index.js';

runEntryStoreConformance(() => createMemoryEntryStore(), { describe, it });

const ok = <T>(value: T) => ({ ok: true as const, value });
/** Stores that are wrong in one way each: the suite must catch every one, or it proves nothing about the others. */
const BROKEN: Readonly<Record<string, (good: EntryStore) => Partial<EntryStore>>> = {
  'compares names exactly': (g) => ({ create: async (e) => ((await g.list(e.circleId)).some((x) => x.name === e.name) ? g.create(e) : g.create({ ...e, name: `${e.name}\u200b` }).then((r) => (r.ok ? ok(e) : r))) }),
  'finds a name in any circle': (g) => ({ findByName: async (c, n) => (await g.findByName(c, n)) ?? g.findByName('c0000000000000001', n) }),
  'finds by the start of a name': (g) => ({ findByName: async (c, n) => (await g.list(c)).find((e) => entryNameKey(e.name).startsWith(entryNameKey(n))) }),
  'links in every circle': (g) => ({ link: async (c, h, u) => { const r = await g.link(c, h, u); await g.link('c0000000000000002', h, u); return r; } }),
  'never unlinks': (g) => ({ link: async (c, h, u) => (u === null ? ok((await g.get(c, h)) as Entry) : g.link(c, h, u)) }),
  'remembers who was linked': (g) => { const seen = new Map<string, Set<string>>(); return { handlesOf: async (c, u) => { const all = seen.get(c + u) ?? new Set<string>(); for (const h of await g.handlesOf(c, u)) all.add(h); seen.set(c + u, all); return [...all].sort(); } }; },
  'gives one handle only': (g) => ({ handlesOf: async (c, u) => (await g.handlesOf(c, u)).slice(0, 1) }),
  'a rename drops the link': (g) => ({ rename: async (c, h, n) => { const r = await g.rename(c, h, n); return r.ok ? g.link(c, h, null) : r; } }),
  'lists in the order made': (g) => ({ list: async (c) => [...(await g.list(c))].sort((a, b) => a.createdAt - b.createdAt) }),
  'lists every circle': (g) => ({ list: async (c) => [...(await g.list(c)), ...(c === 'c0000000000000001' ? await g.list('c0000000000000002') : [])] }),
  'has no cap': () => ({ create: async (e) => ok(e) }),
  'deletes the entries of an account': (g) => ({ clearUser: async (u) => { const n = await g.clearUser(u); if (n > 0) await g.removeForCircle('c0000000000000002'); return n; } }),
  'keeps the entries of a circle': (g) => ({ removeForCircle: async (c) => (await g.list(c)).length }),
  'says a missing entry was linked': (g) => ({ link: async (c, h, u) => { const r = await g.link(c, h, u); return r.ok ? r : ok({ circleId: c, handle: h, name: 'x', createdAt: 1 }); } }),
};
describe('the suite catches deliberately broken stores', () => {
  for (const [name, breakIt] of Object.entries(BROKEN)) {
    it(name, async () => {
      let caught = 0;
      for (const c of entryStoreCases()) {
        const make = (): EntryStore => { const good = createMemoryEntryStore(); return { ...good, ...breakIt(good) }; };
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

describe('handles', () => {
  it('are the word and six random characters, and differ', () => {
    const made = Array.from({ length: 2000 }, () => newEntryHandle());
    for (const h of made) expect(h).toMatch(/^entry_[a-z0-9]{6}$/);
    expect(new Set(made).size).toBe(made.length);
    expect(newEntryHandle('rider')).toMatch(/^rider_[a-z0-9]{6}$/);
    expect(newEntryHandle('rider')).toMatch(ENTRY_HANDLE_PATTERN);
  });
  it('are recognised only in their own shape', () => {
    for (const bad of ['', 'entry', 'entry_', 'entry_12345', 'entry_1234567', 'Entry_123456', 'entry_12345A', '_123456', 'entry-123456', ' entry_123456', 'averyverylongword_123456', 5, null, undefined, ['entry_123456']]) expect(isEntryHandle(bad), String(bad)).toBe(false);
    expect(isEntryHandle('entry_123456')).toBe(true);
  });
});

describe('a name for an entry', () => {
  const value = (raw: unknown) => { const r = parseEntryName(raw); return r.ok ? r.value : r.error.field; };
  it('is trimmed, and keeps its case and letters', () => {
    expect(value('  Rider1 ')).toBe('Rider1');
    expect(value('Anna   Bell')).toBe('Anna Bell');
    expect(value('Émile O’Brien')).toBe('Émile O’Brien');
    expect(value('x'.repeat(80))).toBe('x'.repeat(80));
  });
  it('is refused when it is empty, too long, on two lines, holds control characters, or is only marks', () => {
    for (const raw of ['', '  ', 'x'.repeat(81), 'a\nb', 'a\tb', 'a\u0000b', 'a\u2028b', 'a\ud800', '---', '\u{1F6B4}', 5, null, undefined, {}, ['Ann']]) expect(value(raw), JSON.stringify(raw)).toBe('name');
  });
  it('is never a word that says who a fact is for', () => {
    for (const raw of ['everyone', 'Everyone', ' ORGANISERS ', 'organizers', 'Entry']) expect(value(raw), raw).toBe('name');
    expect(value('Everyone Else')).toBe('Everyone Else');
  });
});
