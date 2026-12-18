import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultEdition, EDITION_CURRENT_DAYS } from './default-edition.js';
import { WEEKDAYS } from './types.js';

// R-029 D7 and D16, ED-03 and ED-AC-08 (T-432): the edition code gives a note that does not name one.

const LONDON = 'Europe/London';

/** The instant of a local time like `2027-06-10T22:00` (or a bare day, its midnight) in `timeZone`. */
function at(local: string, timeZone = LONDON): number {
  const wall = Date.parse(`${local.length === 10 ? `${local}T00:00` : local}:00Z`);
  const shown = (ms: number): number => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  };
  const guess = wall - (shown(wall) - wall);
  return guess - (shown(guess) - wall);
}

interface DraftNote { readonly id: string; readonly at: string; readonly text: string }
const draft = (name: string): readonly DraftNote[] => (JSON.parse(readFileSync(new URL(`../../dev/brain-eval/scenarios/${name}.json`, import.meta.url), 'utf8')) as { notes: DraftNote[] }).notes;

describe('the Hydra draft, yearly (ED-AC-08)', () => {
  // With the 2027 date set from the start. A proposed edition is accepted with the date its note gives (D15),
  // and the 2029 date moves when the council moves the ride (h28); the label stays.
  const expected: Readonly<Record<string, string>> = {
    h01: '2027', h02: '2027', h03: '2027', h04: '2027', h05: '2027', h06: '2027', h07: '2027', h08: '2027',
    h09: '2027', // its note names 2028 ("try them again for 2028"), which starts that edition early (B6 paid run, T-442)
    h10: '2027',
    h11: '2027', // "Ride done", the day after
    h12: '2027', // the debrief, four days after: still 2027, though 2028 exists already
    h13: '2028', // 2027's window is over; 2028 is there since h09
    h14: '2028', h15: '2028', h16: '2028', h17: '2028', h18: '2028', h19: '2028', h20: '2028', h21: '2028', h22: '2028', h23: '2028', h24: '2028', h25: '2028',
    h26: '2029 new', h27: '2029', h28: '2029', h29: '2029', h30: '2029', h31: '2029',
  };
  const accepted: Readonly<Record<string, { label: string; date?: string }>> = { h09: { label: '2028' }, h13: { label: '2028', date: '2028-06-04' }, h26: { label: '2029', date: '2029-06-03' }, h28: { label: '2029', date: '2029-06-10' } };

  it('every note gets the edition its date gives, the next edition proposed only after the window, an edition started early waiting its turn', () => {
    const notes = draft('hydra-ride-three-years');
    expect(notes.map((n) => n.id)).toEqual(Object.keys(expected));
    const editions = new Map<string, { label: string; date?: string }>([['2027', { label: '2027', date: '2027-06-06' }]]);
    for (const note of notes) {
      const got = defaultEdition('yearly', undefined, [...editions.values()], at(note.at), LONDON);
      expect(got === undefined ? undefined : `${got.label}${got.proposesNew ? ' new' : ''}`, `${note.id} ${note.at}: ${note.text}`).toBe(expected[note.id]);
      const change = accepted[note.id];
      if (change !== undefined) editions.set(change.label, change);
    }
  });

  it('without a date set, an edition stays current until a note names a later one', () => {
    const editions = [{ label: '2027' }];
    for (const note of draft('hydra-ride-three-years')) expect(defaultEdition('yearly', undefined, editions, at(note.at), LONDON), note.id).toEqual({ label: '2027', proposesNew: false });
  });
});

describe('the yoga draft, weekly on Thursday (ED-AC-08)', () => {
  const expected: Readonly<Record<string, string>> = {
    y01: '2027-01-07', // a Monday: Thursday is 3 days on, the last one 4 back
    y02: '2027-01-07', y03: '2027-01-14', y04: '2027-01-21', y05: '2027-01-28', y06: '2027-01-28', y07: '2027-02-04',
    y08: '2027-02-11', y09: '2027-02-11', y10: '2027-02-18', y11: '2027-02-18', y12: '2027-02-25', y13: '2027-03-04',
  };

  it("every note gets the class nearest its day, and every \"tonight's class\" that day's class", () => {
    const notes = draft('thursday-yoga-term');
    expect(notes.map((n) => n.id)).toEqual(Object.keys(expected));
    for (const note of notes) {
      const got = defaultEdition('weekly', 'thursday', [], at(note.at), LONDON);
      expect(got, `${note.id} ${note.at}: ${note.text}`).toEqual({ label: expected[note.id], proposesNew: false });
      if (note.text.startsWith("Tonight's class")) expect(got?.label).toBe(note.at.slice(0, 10));
    }
  });
});

describe('the edges', () => {
  const ride = [{ label: '2027', date: '2027-06-06' }];

  it(`a yearly edition is current through ${EDITION_CURRENT_DAYS} days after its date, and a minute later proposes the next`, () => {
    expect(EDITION_CURRENT_DAYS).toBe(14);
    expect(defaultEdition('yearly', undefined, ride, at('2027-06-20T23:59'), LONDON)).toEqual({ label: '2027', proposesNew: false });
    expect(defaultEdition('yearly', undefined, ride, at('2027-06-21T00:00'), LONDON)).toEqual({ label: '2028', proposesNew: true });
    expect(defaultEdition('yearly', undefined, ride, at('2027-06-06T08:00'), LONDON)).toEqual({ label: '2027', proposesNew: false });
    expect(defaultEdition('yearly', undefined, ride, at('2027-12-31T23:59'), LONDON)).toEqual({ label: '2028', proposesNew: true });
  });

  it('the day is the one in the person\'s time zone, not UTC', () => {
    const instant = Date.parse('2027-06-20T23:30:00Z'); // 00:30 on 21 June in London (summer time)
    expect(defaultEdition('yearly', undefined, ride, instant, 'UTC')).toEqual({ label: '2027', proposesNew: false });
    expect(defaultEdition('yearly', undefined, ride, instant, LONDON)).toEqual({ label: '2028', proposesNew: true });
    const late = Date.parse('2027-01-11T05:00:00Z'); // Monday in UTC, Sunday evening in Los Angeles
    expect(defaultEdition('weekly', 'thursday', [], late, 'UTC')?.label).toBe('2027-01-14');
    expect(defaultEdition('weekly', 'thursday', [], late, 'America/Los_Angeles')?.label).toBe('2027-01-07');
    const turn = Date.parse('2027-02-01T03:00:00Z'); // 1 February in UTC, 31 January in Los Angeles
    expect(defaultEdition('monthly', undefined, [], turn, 'UTC')).toEqual({ label: '2027-02', proposesNew: false });
    expect(defaultEdition('monthly', undefined, [], turn, 'America/Los_Angeles')).toEqual({ label: '2027-01', proposesNew: false });
    expect(defaultEdition('weekly', 'monday', [], Date.parse('2027-01-03T23:30:00Z'), 'Pacific/Auckland')?.label).toBe('2027-01-04'); // a Monday there
  });

  it('weekly: there is no tie, 3 days either side goes to the nearer class, on every weekday and across a year end and a clock change', () => {
    // a note on a Monday for a Thursday class: the next Thursday (3 on), not the last (4 back); a Sunday: the last (3 back)
    expect(defaultEdition('weekly', 'thursday', [], at('2027-01-11T12:00'), LONDON)?.label).toBe('2027-01-14');
    expect(defaultEdition('weekly', 'thursday', [], at('2027-01-10T23:59'), LONDON)?.label).toBe('2027-01-07');
    expect(defaultEdition('weekly', 'thursday', [], at('2027-01-11T00:00'), LONDON)?.label).toBe('2027-01-14');
    expect(defaultEdition('weekly', 'friday', [], at('2026-12-29'), LONDON)?.label).toBe('2027-01-01');
    expect(defaultEdition('weekly', 'sunday', [], at('2027-03-29T01:30'), LONDON)?.label).toBe('2027-03-28'); // clocks went forward on the 28th
    const start = Date.parse('2027-01-04T12:00:00Z'); // a Monday
    for (const [w, weekday] of WEEKDAYS.entries()) {
      for (let d = 0; d < 7; d++) {
        const label = defaultEdition('weekly', weekday, [], start + d * 86_400_000, 'UTC')?.label as string;
        const gap = Math.round((Date.parse(`${label}T12:00:00Z`) - (start + d * 86_400_000)) / 86_400_000);
        expect(Math.abs(gap), `${weekday} from day ${d}`).toBeLessThanOrEqual(3);
        expect((new Date(`${label}T12:00:00Z`).getUTCDay() + 6) % 7, `${weekday} from day ${d}`).toBe(w);
      }
    }
  });

  it('yearly: an edition started early waits until the one before it closes (the B6 paid run: the 2027 debrief was filed as 2028)', () => {
    const early = [{ label: '2027', date: '2027-06-06' }, { label: '2028' }];
    expect(defaultEdition('yearly', undefined, early, at('2027-06-10T22:00'), LONDON)).toEqual({ label: '2027', proposesNew: false });
    expect(defaultEdition('yearly', undefined, early, at('2027-06-21'), LONDON)).toEqual({ label: '2028', proposesNew: false });
    // without a date, an edition closes when a later one exists
    expect(defaultEdition('yearly', undefined, [{ label: '2027' }, { label: '2028' }], at('2027-03-01'), LONDON)).toEqual({ label: '2028', proposesNew: false });
    // the order they are given in does not matter
    expect(defaultEdition('yearly', undefined, [...early].reverse(), at('2027-06-10'), LONDON)).toEqual({ label: '2027', proposesNew: false });
  });

  it('yearly: the earliest edition still open decides, a skipped year proposes the note\'s year, and a brain with none proposes this year', () => {
    const many = [{ label: '2029', date: '2029-06-10' }, { label: '2027', date: '2027-06-06' }, { label: '2028', date: '2028-06-04' }];
    expect(defaultEdition('yearly', undefined, many, at('2029-06-24'), LONDON)).toEqual({ label: '2029', proposesNew: false });
    expect(defaultEdition('yearly', undefined, many, at('2029-06-25'), LONDON)).toEqual({ label: '2030', proposesNew: true });
    expect(defaultEdition('yearly', undefined, ride, at('2030-02-01'), LONDON)).toEqual({ label: '2030', proposesNew: true });
    expect(defaultEdition('yearly', undefined, [], at('2027-03-01'), LONDON)).toEqual({ label: '2027', proposesNew: true });
    expect(defaultEdition('yearly', undefined, [{ label: '2028' }], at('2031-01-01'), LONDON)).toEqual({ label: '2028', proposesNew: false });
  });

  it('a circle that does not repeat has none; a weekly one without its weekday, or an unknown zone, is a programming error', () => {
    expect(defaultEdition('no', undefined, ride, at('2027-06-06'), LONDON)).toBeUndefined();
    expect(() => defaultEdition('weekly', undefined, [], at('2027-06-06'), LONDON)).toThrow(TypeError);
    expect(() => defaultEdition('monthly', undefined, [], at('2027-06-06'), 'Mars/Olympus')).toThrow(RangeError);
    expect(Object.isFrozen(defaultEdition('monthly', undefined, [], at('2027-06-06'), LONDON))).toBe(true);
  });
});
