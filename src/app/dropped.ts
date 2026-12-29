// What a replacement would drop (R-015, T-453): a replaced fact goes as a whole, so when it held a time, an amount of money or a phone
// number and the note's facts hold none of that kind, the person is told before they approve. Found in code, with no model call. Pure.

const HOUR = String.raw`\d{1,2}(?:[:.]\d{2})?`;
const AMOUNT = String.raw`\d+(?:,\d{3})*(?:\.\d{1,2})?`;

interface Kind {
  /** Finds the values of this kind, as they are written. */
  readonly find: RegExp;
  /** Other words that say a value of this kind, so the new facts are not missing one. Never listed as dropped. */
  readonly also?: RegExp;
  readonly accept?: (value: string) => boolean;
}

const KINDS: readonly Kind[] = Object.freeze([
  // a time: 7pm, 7:30 pm, 7-8pm, 19:00, 7 o'clock, noon
  {
    find: new RegExp(String.raw`(?<![\d.:£$€])(?:${HOUR}\s?(?:-|–|to)\s?)?${HOUR}\s?(?:[ap]m\b|[ap]\.m\.)|(?<![\d.:])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])|\b\d{1,2} o['’]clock\b|\b(?:noon|midday|midnight)\b`, 'giu'),
    also: /\bo['’]clock\b|\bhalf (?:past )?\w+|\bquarter (?:past|to)\b|\ball day\b/iu,
  },
  // an amount of money: £8, £1,200.50, 8 pounds, 50p
  {
    find: new RegExp(String.raw`[£$€]\s?${AMOUNT}|(?<![\d.,])${AMOUNT}\s(?:pounds?|quid|euros?|dollars?|pence)\b|(?<![\d.,])\d{1,2}p\b`, 'giu'),
    also: /\bfree\b|\bno charge\b/iu,
  },
  // a phone number: 9 to 15 digits from 0 or +, with spaces, brackets or hyphens
  { find: /(?<![\w+])(?:\+|\(?0)[\d ()-]{7,}\d(?!\w)/gu, accept: (value) => { const digits = value.replace(/\D/gu, '').length; return digits >= 9 && digits <= 15; } },
]);

const valuesIn = (kind: Kind, text: string): string[] => (text.match(kind.find) ?? []).map((v) => v.replace(/\s+/gu, ' ').trim()).filter((v) => kind.accept?.(v) ?? true);

/**
 * The values a replaced fact holds of a kind that is in none of the note's facts, as they are written, each once. A changed value
 * (7pm to 6pm) drops nothing: the new facts still hold a time.
 */
export function droppedValues(replaced: string, facts: readonly string[]): string[] {
  const out: string[] = [];
  for (const kind of KINDS) {
    if (facts.some((fact) => valuesIn(kind, fact).length > 0 || kind.also?.test(fact) === true)) continue;
    for (const value of valuesIn(kind, replaced)) if (!out.includes(value)) out.push(value);
  }
  return out;
}
