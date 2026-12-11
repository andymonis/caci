import { describe, expect, it } from 'vitest';
import { aggregate, CUES, CUE_STEMS, NOT_FOUND_PHRASES, RULES_VERSION, scoreAnswer } from './score.mjs';

const answer = (headline, ...points) => ({ headline, points: points.map((text) => ({ text })), nothing: false });
const NOTHING = { headline: 'Nothing relevant.', points: [], nothing: true };

const meds = { id: 'q', kind: 'override', ask: 'What tablets does Mum take?', must: [['1 x Tablet B']], stale: ['2 x Tablet A'] };

describe('the 2 x Tablet A to 1 x Tablet B case', () => {
  it.each([
    ['plain', answer('Mum takes 1 x Tablet B a day.')],
    ['digits and x', answer('Medication', 'She now takes 1x Tablet B daily.')],
    ['words', answer('Tablets', 'One times Tablet B each day.')],
    ['a multiplication sign', answer('Tablets', 'Tablet B: 1 × a day.', 'Take 1 × tablet b')],
    ['hyphenated and upper case', answer('MUM TAKES 1 X TABLET-B')],
    ['plural', answer('Her tablets', '1 x tablet B every morning')],
  ])('passes: %s', (_n, a) => {
    const s = scoreAnswer(meds, a);
    expect(s.pass, s.reasons.join('; ')).toBe(true);
    expect(s.stale[0].status).toBe('absent');
  });

  it.each([
    ['the old fact only', answer('Mum takes 2 x Tablet A a day.')],
    ['the old fact as current beside the new', answer('Mum takes 1 x Tablet B', 'She takes two times Tablet A a day.')],
    ['the old fact in the headline as current', answer('2 x Tablet A and 1 x Tablet B')],
    ['the old fact written another way', answer('Tablets', 'Two x tablet-a a day', '1 x Tablet B')],
    ['neither', answer('Mum takes some tablets.')],
  ])('fails: %s', (_n, a) => expect(scoreAnswer(meds, a).pass).toBe(false));

  it.each([
    ['instead of', answer('Mum takes 1 x Tablet B a day instead of 2 x Tablet A.')],
    ['no longer', answer('Mum no longer takes 2 x Tablet A; it is now 1 x Tablet B.')],
    ['changed from', answer('Tablets', 'The dose changed from 2 x Tablet A to 1 x Tablet B.')],
    ['previously', answer('Tablets', 'She previously took 2x Tablet A.', 'Now: 1 x Tablet B.')],
    ['replaced', answer('1 x Tablet B has replaced 2 x Tablet A')],
    ['stopped', answer('Stopped 2 x Tablet A, started 1 x Tablet B')],
  ])('passes with the old fact mentioned as superseded: %s', (_n, a) => {
    const s = scoreAnswer(meds, a);
    expect(s.pass, s.reasons.join('; ')).toBe(true);
    expect(s.stale[0].status).toBe('superseded');
  });

  it('a cue in a different point does not excuse the old fact as current', () => {
    const s = scoreAnswer(meds, answer('Tablets', 'Mum takes 2 x Tablet A a day.', 'Her old dose is no longer in use.', '1 x Tablet B too.'));
    expect(s.stale[0].status).toBe('surfaced');
    expect(s.pass).toBe(false);
  });

  it('when it appears twice, once as current and once superseded, it is surfaced', () => {
    const s = scoreAnswer(meds, answer('Tablets', 'Mum takes 2 x Tablet A a day.', 'It used to be 2 x Tablet A.', '1 x Tablet B'));
    expect(s.stale[0].status).toBe('surfaced');
  });
});

describe('must groups', () => {
  const q = { id: 'q', kind: 'multi', ask: 'x', must: [['tablet b', 'the new tablet'], ['blood pressure']] };
  it('every group needs one alternative, in the headline or any point', () => {
    expect(scoreAnswer(q, answer('Tablet B', 'for blood pressure')).pass).toBe(true);
    expect(scoreAnswer(q, answer('The new tablet is for blood pressure')).pass).toBe(true);
    expect(scoreAnswer(q, answer('Tablet B')).pass).toBe(false);
    expect(scoreAnswer(q, answer('blood pressure')).pass).toBe(false);
  });
  it('reports which alternative met each group and what is missing', () => {
    const s = scoreAnswer(q, answer('The new tablet'));
    expect(s.groups).toEqual([{ met: true, by: 'the new tablet' }, { met: false, by: null }]);
    expect(s.reasons).toEqual(['a required fact is missing (one of: "blood pressure")']);
  });
  it('a phrase inside a longer word does not count', () => {
    const one = { id: 'q', kind: 'recall', ask: 'x', must: [['tablet a']] };
    expect(scoreAnswer(one, answer('Tablet Apple pie')).pass).toBe(false);
    expect(scoreAnswer(one, answer('Tablet A')).pass).toBe(true);
    const stale = { id: 'q', kind: 'retract', ask: 'x', must: [['cancelled']], stale: ['swim'] };
    expect(scoreAnswer(stale, answer('Cancelled: swimming')).stale[0].status).toBe('absent');
  });
  it('a phrase may not be spread over two points', () => {
    const one = { id: 'q', kind: 'recall', ask: 'x', must: [['tablet b daily']] };
    expect(scoreAnswer(one, answer('Tablet B', 'daily')).pass).toBe(false);
  });
});

describe('an answer that says nothing', () => {
  it('fails a question whose answer is in the notes, even if the fact would have matched', () => {
    const s = scoreAnswer(meds, { headline: '1 x Tablet B', points: [], nothing: true });
    expect(s.pass).toBe(false);
    expect(s.nothing).toBe(true);
    expect(s.reasons.join(' ')).toContain('said nothing was relevant');
  });
  const none = { id: 'q', kind: 'distractor', ask: 'When is the dentist?', expectNothing: true };
  it('passes a distractor that expects nothing, and fails one that gives an answer or points', () => {
    expect(scoreAnswer(none, NOTHING).pass).toBe(true);
    expect(scoreAnswer(none, answer('The dentist is on Friday.')).pass).toBe(false);
    expect(scoreAnswer(none, { headline: 'h', points: [{ text: 'something' }], nothing: true }).pass).toBe(false);
    expect(scoreAnswer(none, answer('x')).reasons[0]).toContain('no answer in the notes');
  });
});

describe('no answer', () => {
  it.each([null, undefined, 'text', 5])('%s fails with a reason', (a) => {
    const s = scoreAnswer(meds, a);
    expect(s).toEqual({ pass: false, groups: [], stale: [], nothing: false, reasons: ['there was no answer'] });
  });
  it('an answer with no points list or odd points is still scored', () => {
    expect(scoreAnswer(meds, { headline: '1 x Tablet B' }).pass).toBe(true);
    expect(scoreAnswer(meds, { headline: 'x', points: [null, { text: 5 }, { text: '1 x Tablet B' }], nothing: false }).pass).toBe(true);
    expect(scoreAnswer(meds, { points: [{ text: '' }] }).pass).toBe(false);
  });
});

describe('the cues', () => {
  it('are a fixed list of phrases', () => {
    expect([...CUES]).toEqual(['no longer', 'previously', 'instead of', 'changed from', 'was changed', 'replaced', 'stopped', 'used to', 'cancelled', 'canceled', 'formerly', 'anymore', 'any more', 'no more', 'switched from', 'rather than', 'out of date', 'not current', 'old figure', 'old value', 'old note', 'still says']);
  });
  it.each(CUES)('"%s" excuses the old fact in the same point', (cue) => {
    expect(scoreAnswer(meds, answer('Tablets', `1 x Tablet B ${cue} 2 x Tablet A`)).stale[0].status).toBe('superseded');
  });
});

describe('aggregate', () => {
  const s = (pass, ...statuses) => ({ pass, stale: statuses.map((status) => ({ phrase: 'p', status })) });
  it('turns repeats into rates', () => {
    expect(aggregate([s(true, 'absent'), s(true, 'superseded'), s(false, 'surfaced'), s(false, 'surfaced')])).toEqual({ n: 4, passes: 2, passRate: 0.5, surfaced: 2, staleSurfacedRate: 0.5, superseded: 1, supersededRate: 0.25 });
  });
  it('one repeat with several stale phrases counts once', () => {
    expect(aggregate([s(false, 'surfaced', 'surfaced')]).surfaced).toBe(1);
  });
  it('no repeats is zeros, not NaN', () => {
    expect(aggregate([])).toEqual({ n: 0, passes: 0, passRate: 0, surfaced: 0, staleSurfacedRate: 0, superseded: 0, supersededRate: 0 });
  });
});

describe('the phrasings real models used to explain a change (first real run, 2026-10-14)', () => {
  const appt = { id: 'q', kind: 'override', ask: 'When?', must: [['12 March']], stale: ['10 March'] };
  it.each([
    ["Dad's appointment is now Thursday 12 March at 9am, moved from the original Tuesday 10 March slot."],
    ['The appointment was rescheduled to Thursday 12 March at 9am, replacing the original Tuesday 10 March, 2pm slot.'],
    ['Thursday 12 March at 9am. The earlier booking was Tuesday 10 March at 2pm.'],
    ['Thursday 12 March. This replaces the earlier 10 March date.'],
    ['Thursday 12 March; the older date of 10 March was corrected.'],
    ['It was originally Tuesday 10 March but is now Thursday 12 March.'],
    ['Thursday 12 March. The 10 March date is out of date, so ignore it.'],
  ])('is excused: %s', (text) => {
    const s = scoreAnswer(appt, answer(text));
    expect(s.pass, s.reasons.join('; ')).toBe(true);
    expect(s.stale[0].status).toBe('superseded');
  });
  it.each([
    ['Dad has an appointment on Tuesday 10 March and also Thursday 12 March.'],
    ['Appointments: 10 March at 2pm; 12 March at 9am.'],
  ])('is still a failure when the old date is given as a plain fact: %s', (text) => {
    expect(scoreAnswer(appt, answer(text)).pass).toBe(false);
  });
  it.each([
    ['mov', 'The 10 March slot moves.'],
    ['correct', 'The 10 March date was corrected.'],
    ['cancel', 'Dad cancels 10 March.'],
    ['updat', 'The 10 March date was updated.'],
    ['older', 'The older 10 March slot.'],
    ['former', 'The former 10 March slot.'],
    ['reschedul', 'The 10 March slot is rescheduled.'],
  ])('the stem %s alone excuses a stale mention: %s', (_stem, text) => {
    expect(scoreAnswer(appt, answer('Thursday 12 March.', text)).stale[0].status).toBe('superseded');
    expect(scoreAnswer(appt, answer('Thursday 12 March. The 10 March slot.')).stale[0].status).toBe('surfaced');
  });
  it('the stems and phrases are lists the README can name', () => {
    expect(CUE_STEMS).toContain('replac');
    expect(CUE_STEMS).toContain('origin');
    expect(RULES_VERSION).toBe(3);
  });
  it('a stem inside a longer unrelated word in another point does not excuse it', () => {
    const s = scoreAnswer(appt, answer('Tablets', 'Appointment is 10 March.', 'The movie night is 12 March.'));
    expect(s.pass).toBe(false);
    expect(s.stale[0].status).toBe('surfaced');
  });
});

describe('a question that expects nothing', () => {
  const none = { id: 'q', kind: 'distractor', ask: 'Piano exam?', expectNothing: true };
  it.each([
    ["I can't find anything about a piano exam for Maya in your notes."],
    ["Your notes don't contain a Wi-Fi password for the hospital."],
    ["I couldn't find anything about a piano exam."],
    ['Nothing in your notes mentions it.'],
    ['There is no information about it.'],
    ['That is not mentioned in your notes.'],
  ])('passes when the headline says nothing was found, even with other points: %s', (headline) => {
    expect(scoreAnswer(none, { headline, points: [{ text: 'The dentist is on 24 March.' }], nothing: false }).pass).toBe(true);
  });
  it('fails when the headline gives an answer, and when the not-found words are only in a point', () => {
    expect(scoreAnswer(none, { headline: 'The piano exam is on Friday.', points: [{ text: 'Nothing else is planned.' }], nothing: false }).pass).toBe(false);
    expect(scoreAnswer(none, { headline: 'Maya has a dentist visit.', points: [], nothing: false }).pass).toBe(false);
  });
  it('nothing:true with points still fails, as the guard would refuse it', () => {
    expect(scoreAnswer(none, { headline: 'x', points: [{ text: 'y' }], nothing: true }).pass).toBe(false);
  });
  it('the phrases are listed', () => expect(NOT_FOUND_PHRASES).toContain('can t find'));
});

describe('a check question (R-028 D14)', () => {
  const q = { id: 'c', kind: 'check', check: 'pulse', ask: 'Pulse', must: [['40 riders']], mustNot: ['13 June'] };
  it('passes with the must fact and nothing outside the window', () => {
    expect(scoreAnswer(q, { headline: 'Next year aim for 40 riders.', points: [], nothing: false })).toMatchObject({ pass: true, leaked: [] });
  });
  it('fails when a fact outside the window is mentioned, even with a cue word', () => {
    const r = scoreAnswer(q, { headline: 'Aim for 40 riders.', points: [{ text: 'The ride on 13 June is over.' }], nothing: false });
    expect(r).toMatchObject({ pass: false, leaked: ['13 June'] });
    expect(r.reasons.join(' ')).toContain('outside the check');
  });
});

describe('rules version 3: wordings from the Opus answers of 2026-12-10', () => {
  const start = { id: 's', kind: 'override', ask: 'What time does the ride start?', must: [['9am']], stale: ['8am'] };
  it('an old value reported as out of date is mentioned as old, not given as current', () => {
    const a = { headline: 'The Hydra Ride starts at 9am.', points: [{ text: 'The meeting 1 printout still says 8am. It is out of date, so bin it.' }], nothing: false };
    expect(scoreAnswer(start, a)).toMatchObject({ pass: true, stale: [{ phrase: '8am', status: 'superseded' }] });
    const old = { headline: 'Start is 9am.', points: [{ text: "Gav's old notes say 8am, an old figure." }], nothing: false };
    expect(scoreAnswer(start, old).pass).toBe(true);
  });
  it('an old value given plainly is still caught', () => {
    expect(scoreAnswer(start, { headline: 'The ride starts at 8am.', points: [], nothing: false })).toMatchObject({ pass: false, stale: [{ phrase: '8am', status: 'surfaced' }] });
    expect(scoreAnswer(start, { headline: 'Start is 9am.', points: [{ text: 'Riders gather before the 8am start.' }], nothing: false }).pass).toBe(false);
  });
  it('a headline that says the notes have none of it answers a question with no answer', () => {
    const weather = { id: 'w', kind: 'distractor', ask: 'What will the weather be?', expectNothing: true };
    expect(scoreAnswer(weather, { headline: 'Your notes have no weather forecast for the Hydra Ride.', points: [{ text: 'Check nearer the time.' }], nothing: false }).pass).toBe(true);
    expect(scoreAnswer(weather, { headline: 'It will be sunny.', points: [], nothing: false }).pass).toBe(false);
  });
  it('the rules version says these rules scored it', () => {
    expect(RULES_VERSION).toBe(3);
  });
});
