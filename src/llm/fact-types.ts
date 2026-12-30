// What kind of thing a fact is (R-031). The list is fixed here, as each type has code behind it (D9); the words that explain it to the
// model are in `controls/categorise/`. A type is stored in the fact's data as `type`, and left out for a note; `open: true` is stored on a
// payment that asks for money still to be paid (D11). Pure.

/** The five types (D7). */
export const FACT_TYPES = Object.freeze(['note', 'task', 'question', 'event', 'payment'] as const);
export type FactType = (typeof FACT_TYPES)[number];

/** The start of the ids of the hidden index categories: one for each type but `note`, and one for everything open (D21). */
export const TYPE_CATEGORY_PREFIX = 'fact-type-';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const isFactType = (v: unknown): v is FactType => (FACT_TYPES as readonly unknown[]).includes(v);

/** A fact's type: `note` when it has none, or one that is not on the list (D8). */
export const factTypeOf = (data: unknown): FactType => (isObject(data) && isFactType(data['type']) ? data['type'] : 'note');

/**
 * A new fact's data with its type as it is stored. Whatever the model wrote, this never fails (D8, TY-02): an unusable type, or `note`, is
 * left out, and `open` stays only as `true` on a payment.
 */
export function withTidyType<T extends Record<string, unknown>>(data: T): T {
  if (!('type' in data) && !('open' in data)) return data;
  const rest: Record<string, unknown> = { ...data };
  const open = rest['open'];
  delete rest['type'];
  delete rest['open'];
  const type = factTypeOf(data);
  return { ...rest, ...(type === 'note' ? {} : { type }), ...(type === 'payment' && open === true ? { open: true } : {}) } as unknown as T;
}
