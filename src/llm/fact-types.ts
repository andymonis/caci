// What kind of thing a fact is (R-031). The list is fixed here, as each type has code behind it (D9); the words that explain it to the
// model are in `controls/categorise/`. A type is stored in the fact's data as `type`, and left out for a note; `open: true` is stored on a
// payment that asks for money still to be paid (D11). Pure.

/** The five types (D7). */
export const FACT_TYPES = Object.freeze(['note', 'task', 'question', 'event', 'payment'] as const);
export type FactType = (typeof FACT_TYPES)[number];

/** The start of the ids of the hidden index categories: one for each type but `note`, and one for everything open (D21). */
export const TYPE_CATEGORY_PREFIX = 'fact-type-';

/** What each index category is called in the graph. Nobody is shown it. */
const INDEX_NAMES: Readonly<Record<Exclude<FactType, 'note'> | 'open', string>> = Object.freeze({ task: 'Tasks', question: 'Questions', event: 'Events', payment: 'Payments', open: 'Open' });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const isFactType = (v: unknown): v is FactType => (FACT_TYPES as readonly unknown[]).includes(v);

/** A fact's type: `note` when it has none, or one that is not on the list (D8). */
export const factTypeOf = (data: unknown): FactType => (isObject(data) && isFactType(data['type']) ? data['type'] : 'note');

/**
 * Whether a fact is open (D11): a task or a question from when it is filed, and a payment that asks for money still to be paid. A fact that
 * was replaced or closed (`state`) is not, and a note or an event never is.
 */
export function isOpenFact(data: unknown): boolean {
  if (!isObject(data) || data['state'] !== undefined) return false;
  const type = factTypeOf(data);
  return type === 'task' || type === 'question' || (type === 'payment' && data['open'] === true);
}

/** Whether a fact was closed (D12): finished for everyone, and kept as it was with the time and, when a note settled it, what did. */
export const isClosedFact = (data: unknown): boolean => isObject(data) && data['state'] === 'closed';

/** Whether a fact is of a kind that can be closed (D11): a task, a question, or a payment that was asked for. A closed one is too. */
export const canBeClosed = (data: unknown): boolean => isObject(data) && (data['state'] === undefined || isClosedFact(data)) && isOpenFact({ ...data, state: undefined });

/** What to say of a closed fact, or nothing for any other: when it was closed, and the id of the fact that settled it. */
export function closingOf(data: unknown): { readonly at?: number; readonly by?: string } | undefined {
  if (!isObject(data) || !isClosedFact(data)) return undefined;
  const { closedAt, settledBy } = data;
  return Object.freeze({ ...(typeof closedAt === 'number' && Number.isSafeInteger(closedAt) && Math.abs(closedAt) <= 8.64e15 ? { at: closedAt } : {}), ...(typeof settledBy === 'string' && settledBy !== '' ? { by: settledBy } : {}) });
}

/** A closed fact's data as it was before it was closed. */
export function withoutClosing<T extends Record<string, unknown>>(data: T): T {
  return Object.fromEntries(Object.entries(data).filter(([key]) => !['state', 'closedAt', 'settledBy'].includes(key))) as T;
}

/** The id of the index category of a type, or of everything open. */
export const typeCategoryId = (of: keyof typeof INDEX_NAMES): string => `${TYPE_CATEGORY_PREFIX}${of}`;
export const isTypeCategoryId = (id: string): boolean => id.startsWith(TYPE_CATEGORY_PREFIX);

/** The index categories a fact belongs in, as `[id, name]`: its type's (none for a note), and the open one while it is open (D21). */
export function typeCategoriesOf(data: unknown): ReadonlyArray<readonly [id: string, name: string]> {
  const type = factTypeOf(data);
  return [...(type === 'note' ? [] : [[typeCategoryId(type), INDEX_NAMES[type]] as const]), ...(isOpenFact(data) ? [[typeCategoryId('open'), INDEX_NAMES.open] as const] : [])];
}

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
