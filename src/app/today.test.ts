import { describe, expect, it } from 'vitest';
import { setup } from './controller-fixture.test-util.js';

// R-028 D5: filing knows the note's own date, in the person's time zone.
const AT = Date.UTC(2026, 11, 31, 23, 30); // 23:30 UTC on Thursday 31 December 2026

async function userMessageAt(timeZone?: string): Promise<string> {
  const s = await setup();
  s.clock.advance(AT - s.clock.now());
  const r = await s.controller.propose('notes', { kind: 'text', text: 'Dentist next Tuesday at 10' }, timeZone === undefined ? undefined : { timeZone });
  expect(r.ok).toBe(true);
  return s.client.requests[0]?.messages.map((m) => m.content).join('\n') ?? '';
}

describe("today's date in the filing prompt (R-028 D5)", () => {
  it('is the day in the zone of the person, with its weekday, before the categories', async () => {
    expect(await userMessageAt('Europe/London')).toContain('<today>\n2026-12-31, a Thursday\n</today>\n<categories>');
    expect(await userMessageAt('Pacific/Auckland')).toContain('<today>\n2027-01-01, a Friday\n</today>');
    expect(await userMessageAt('America/Los_Angeles')).toContain('<today>\n2026-12-31, a Thursday\n</today>');
  });
  it('is the UTC day when no zone is given', async () => {
    expect(await userMessageAt()).toContain('<today>\n2026-12-31, a Thursday\n</today>');
  });
  it('a zone that is not one is refused before the model is asked', async () => {
    const s = await setup();
    const r = await s.controller.propose('notes', { kind: 'text', text: 'x' }, { timeZone: 'Mars/Olympus' });
    expect(!r.ok && r.error.source === 'app' && r.error.error.code).toBe('INVALID_INPUT');
    expect(s.client.requests).toHaveLength(0);
  });
  it('a clock outside the years a fact may be dated sends no date, and the message is as before', async () => {
    const s = await setup();
    expect((await s.controller.propose('notes', { kind: 'text', text: 'x' })).ok).toBe(true);
    expect(s.client.requests[0]?.messages.map((m) => m.content).join('\n')).not.toContain('<today>');
  });
});
