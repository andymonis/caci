import { describe, expect, it } from 'vitest';
import { createLlmConfig, resolveEffort } from './config.js';

describe('the effort of a call (T-500)', () => {
  const made = createLlmConfig({ capabilities: { categorise: { model: 'claude-opus-5-6', effort: 'low' } } });
  if (!made.ok) throw new Error(made.error.message);

  it('is the route\'s, and none where the route gives none', () => {
    expect(resolveEffort(made.value, 'categorise')).toBe('low');
    expect(resolveEffort(made.value, 'status')).toBeUndefined();
  });

  it('is not carried to a model or tier chosen for one call, which may not take it', () => {
    expect(resolveEffort(made.value, 'categorise', { model: 'claude-haiku-4-5-20251001' })).toBeUndefined();
    expect(resolveEffort(made.value, 'categorise', { tier: 'fast' })).toBeUndefined();
  });

  it('an unknown effort is refused, saying which there are', () => {
    const r = createLlmConfig({ capabilities: { status: { tier: 'deep', effort: 'lots' as never } } });
    expect(!r.ok && r.error.message).toContain('known: low, medium, high, xhigh, max');
  });
});
