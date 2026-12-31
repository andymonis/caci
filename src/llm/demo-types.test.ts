import { describe, expect, it } from 'vitest';
import { demoReply } from './demo-client.js';

// R-031 TY-11: the stand-in types plainly worded notes, so the flow can be tried without cost.
const typesOf = (note: string, today: string | null = '2027-01-05'): string[] => {
  const content = `${today === null ? '' : `<today>\n${today}, a Tuesday\n</today>\n`}<categories>\n</categories>\n<note>\n${note}\n</note>`;
  const reply = demoReply({ model: 'x', messages: [{ role: 'user', content }], maxTokens: 100, timeoutMs: 1000, meta: { capability: 'categorise', itemId: 'n1', maxFacts: 12 } } as never) as { ops: Array<{ partition?: string; data: { type?: string; open?: boolean } }> };
  return reply.ops.filter((o) => o.partition === 'item').map((o) => `${o.data.type ?? 'note'}${o.data.open === true ? ' (open)' : ''}`);
};

describe('the demo model gives types', () => {
  it.each([
    ['Toilets need to be resolved.', 'task'],
    ['The licence form is due by 1 March 2027.', 'task'],
    ['Remember to book the hall.', 'task'],
    ['What are our sunk costs?', 'question'],
    ['The ride is on 6 June 2027.', 'event'],
    ['Yoga is every Friday.', 'event'],
    ['Tennis subs are £45, please pay by 31 January 2027.', 'payment (open)'],
    ['We still owe the groundsman £60.', 'payment (open)'],
    ['Rider4 has not paid yet.', 'payment (open)'],
    ['Omar has paid his subs.', 'payment'],
  ])('%s is a %s', (note, type) => {
    expect(typesOf(note)).toEqual([type]);
  });

  it.each(['It starts at Wood St.', 'Maybe a night ride one year?', 'Tea costs £2 a cup.', 'The class starts at 7pm.', 'Bought bread and eggs.', 'Asked for a quote.'])('%s is a note, with no type written', (note) => {
    expect(typesOf(note)).toEqual(['note']);
  });

  it('types each fact of a note, and each line of a list of issues', () => {
    expect(typesOf('The quiz is on 12 March 2027. It starts at 7pm. Tickets are £5, pay Dana.')).toEqual(['event', 'note', 'payment (open)']);
    expect(typesOf('These issues need to be resolved\n* Insurance\n* Toilets\n* Who will steward?')).toEqual(['task', 'task', 'task', 'question']);
    expect(typesOf('Bring to the hall\n* Mats\n* Water')).toEqual(['note', 'note', 'note']);
  });

  it('gives the same answer every time, with or without today', () => {
    expect(typesOf('Toilets need to be resolved.')).toEqual(typesOf('Toilets need to be resolved.'));
    expect(typesOf('Toilets need to be resolved.', null)).toEqual(['task']);
    expect(typesOf('The ride is on 6 June 2027.', null)).toEqual(['note']); // no date is worked out without today
  });
});
