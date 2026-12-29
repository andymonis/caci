import { describe, expect, it } from 'vitest';
import { createMemoryLedgerStore, type LedgerStore } from '../ledger/index.js';
import { SHIPPED_CONTROLS } from '../llm/testing/shipped-controls.test-util.js';
import { world, type World } from './controller.test-util.js';

// T-455 (R-015): filing is offered the words of the notes that existing facts came from, for a person who may read them.

const FIRST = 'Swimming club is every Monday at 6pm. Bring a hat, says ANNSWORDS.';
const SECOND = 'Swimming club is every Tuesday.';
const circle = (id: string) => ({ kind: 'circle' as const, circleId: id });
const on = { ...SHIPPED_CONTROLS, categorise: { ...SHIPPED_CONTROLS.categorise, settings: { ...SHIPPED_CONTROLS.categorise.settings, maxSourceChars: 400 } } };
const setup = (ledger: LedgerStore | undefined = createMemoryLedgerStore(), sourceWords = true) => world({ people: ['ann', 'bob'], controls: on, sourceWords, ...(ledger === undefined ? {} : { ledger }) });
const file = async (w: World, who: string, text: string, scope?: ReturnType<typeof circle>) => {
  const made = await w.caci.propose(w.tokens[who] as string, scope === undefined ? { text } : { text, scope });
  if (!made.ok) throw new Error(JSON.stringify(made.error));
  const done = await w.caci.approve(w.tokens[who] as string, made.value.id);
  if (!done.ok) throw new Error(JSON.stringify(done.error));
};
/** What the last filing showed the model as existing facts. */
const shown = (w: World): string => /<existing>\n([\s\S]*?)\n<\/existing>/.exec(w.modelCalls.at(-1)?.messages[0]?.content ?? '')?.[1] ?? '';

describe('the words of earlier notes when filing', () => {
  it('come from the own change log, for a note in the own brain', async () => {
    const w = await setup();
    await file(w, 'ann', FIRST);
    await file(w, 'ann', SECOND);
    expect(shown(w)).toContain(`its note: ${FIRST}`);
  });

  it('are not read or sent when the service has them off', async () => {
    const inner = createMemoryLedgerStore();
    let reads = 0;
    const w = await setup({ ...inner, sourceOf: (...args) => (reads++, inner.sourceOf(...args)) }, false);
    await file(w, 'ann', FIRST);
    await file(w, 'ann', SECOND);
    expect(shown(w)).toContain('[1]');
    expect(shown(w)).not.toContain('its note');
    expect(reads).toBe(0);
  });

  it('in a circle are those of that circle, for anyone who may file there and read its log', async () => {
    const w = await setup();
    const id = await w.circle(1, 'ann', [['bob', 'member']]);
    await file(w, 'ann', 'Swimming club: my PRIVATE note.');
    await file(w, 'ann', FIRST, circle(id));
    await file(w, 'bob', SECOND, circle(id));
    expect(shown(w)).toContain('ANNSWORDS');
    expect(shown(w)).not.toContain('PRIVATE');
  });

  it('in an individual circle reach its owner, and nobody else can file there', async () => {
    const w = await setup();
    const id = await w.circle(1, 'ann', [['bob', 'member']], 'individual');
    await file(w, 'ann', FIRST, circle(id));
    await file(w, 'ann', SECOND, circle(id));
    expect(shown(w)).toContain('ANNSWORDS');
    const before = w.modelCalls.length;
    expect((await w.caci.propose(w.tokens['bob'] as string, { text: SECOND, scope: circle(id) })).ok).toBe(false);
    expect(w.modelCalls).toHaveLength(before);
  });

  it('that are gone, or a log that cannot be read, leave the fact offered as today', async () => {
    const inner = createMemoryLedgerStore();
    let fail = false;
    const w = await setup({ ...inner, sourceOf: (...args) => (fail ? Promise.reject(new Error('disk')) : inner.sourceOf(...args)) });
    await file(w, 'ann', FIRST);
    fail = true;
    await file(w, 'ann', SECOND);
    expect(shown(w)).toContain('[1]');
    expect(shown(w)).not.toContain('its note');
    fail = false;
    await inner.purgeBefore(Number.MAX_SAFE_INTEGER);
    await file(w, 'ann', 'Swimming club is every Friday.');
    expect(shown(w)).toContain('[1]');
    expect(shown(w)).not.toContain('its note');
  });
});
