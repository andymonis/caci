import type { ConflictChoice } from '../app/index.js';
import { err, ok, type Result } from '../graph_store/index.js';
import { FACT_TYPES, isFactType, type FactType } from '../llm/index.js';
import { caciError, type CaciError } from './errors.js';

/** An organiser's word on who one new fact is for (R-030 D13): the fact by its number in the preview, from 1. */
export interface AudienceInput {
  readonly fact: number;
  readonly audience: 'everyone' | 'entry' | 'organisers';
  /** For `entry`: the handle of an entry of the circle, */
  readonly entry?: string;
  /** or a name: the entry that has it, else a new one made with it when the note is approved. */
  readonly name?: string;
}

/** An organiser's word on one new fact's level (R-029 D5): standing (perhaps from a day or month), or an edition by its label. */
export type EditionInput = { readonly fact: number; readonly standing: true; readonly from?: string } | { readonly fact: number; readonly edition: string };

/** A person's word on what kind of thing one new fact is (R-031 D16); `open` for a payment still to be paid. */
export interface TypeInput {
  readonly fact: number;
  readonly type: FactType;
  readonly open?: true;
}

/** A date for a yearly edition this approval starts (R-029 D15). */
export interface NewEditionInput {
  readonly edition: string;
  readonly date?: string;
}

export interface ApprovalInput {
  readonly choices: readonly ConflictChoice[];
  readonly audiences: readonly AudienceInput[];
  readonly editions: readonly EditionInput[];
  readonly types: readonly TypeInput[];
  /** The numbers of the closings in the preview that are to stay open (R-031 D14). */
  /** Absent when the caller did not say: it may not know that the note closes anything (R-031 D14). */
  readonly leaveOpen?: readonly number[];
  /** Absent: the editions the facts need are started without a date. */
  readonly newEditions?: readonly NewEditionInput[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const bad = (field: string, message: string): Result<never, CaciError> => err(caciError('INVALID_INPUT', message, { field }));

/**
 * The approve input: nothing, or `{ choices?: [{ conflict, use }], audiences?: [{ fact, audience, entry? or name? }], editions?: [{ fact,
 * standing: true, from? } or { fact, edition }], types?: [{ fact, type, open? }], newEditions?: [{ edition, date? }] }`, strict.
 */
export function readApproval(input: unknown): Result<ApprovalInput, CaciError> {
  if (input === undefined || input === null) return ok({ choices: [], audiences: [], editions: [], types: [] });
  if (!isObject(input)) return bad('choices', 'the approval must be an object');
  for (const key of Object.keys(input)) if (!['choices', 'audiences', 'editions', 'types', 'newEditions', 'leaveOpen'].includes(key)) return bad(key, `unknown field ${JSON.stringify(key)}`);
  const choices: ConflictChoice[] = [];
  if (input.choices !== undefined) {
    if (!Array.isArray(input.choices) || input.choices.length > 20) return bad('choices', 'choices must be a list of at most 20 { conflict, use }');
    for (const c of input.choices as unknown[]) {
      if (!isObject(c)) return bad('choices', 'each choice must be { conflict, use }');
      for (const key of Object.keys(c)) if (key !== 'conflict' && key !== 'use') return bad('choices', `unknown field ${JSON.stringify(key)} in a choice`);
      const { conflict, use } = c;
      if (typeof conflict !== 'number' || (use !== 'new' && use !== 'current')) return bad('choices', 'each choice must be { conflict: a number, use: "new" or "current" }');
      choices.push({ conflict, use });
    }
  }
  const audiences: AudienceInput[] = [];
  if (input.audiences !== undefined) {
    if (!Array.isArray(input.audiences) || input.audiences.length > 20) return bad('audiences', 'audiences must be a list of at most 20 { fact, audience }');
    for (const a of input.audiences as unknown[]) {
      if (!isObject(a)) return bad('audiences', 'each must be { fact, audience }, with an entry or a name when the audience is "entry"');
      for (const key of Object.keys(a)) if (!['fact', 'audience', 'entry', 'name'].includes(key)) return bad('audiences', `unknown field ${JSON.stringify(key)} in an audience`);
      const { fact, audience, entry, name } = a;
      if (typeof fact !== 'number' || !Number.isSafeInteger(fact)) return bad('audiences', 'fact must be the number of a fact in the preview');
      if (audience !== 'everyone' && audience !== 'entry' && audience !== 'organisers') return bad('audiences', 'audience must be "everyone", "entry" or "organisers"');
      if (audiences.some((x) => x.fact === fact)) return bad('audiences', `fact ${fact} is given more than once`);
      if (audience !== 'entry') {
        if (entry !== undefined || name !== undefined) return bad('audiences', 'an entry or a name is only for the audience "entry"');
        audiences.push({ fact, audience });
      } else if (typeof entry === 'string' && name === undefined) audiences.push({ fact, audience, entry });
      else if (typeof name === 'string' && entry === undefined) audiences.push({ fact, audience, name });
      else return bad('audiences', 'the audience "entry" needs either an entry (its handle) or a name');
    }
  }
  const editions: EditionInput[] = [];
  if (input.editions !== undefined) {
    if (!Array.isArray(input.editions) || input.editions.length > 20) return bad('editions', 'editions must be a list of at most 20 { fact, standing } or { fact, edition }');
    for (const e of input.editions as unknown[]) {
      if (!isObject(e)) return bad('editions', 'each must be { fact, standing: true, from? } or { fact, edition }');
      for (const key of Object.keys(e)) if (!['fact', 'standing', 'from', 'edition'].includes(key)) return bad('editions', `unknown field ${JSON.stringify(key)} in an edition`);
      const { fact, standing, from, edition } = e;
      if (typeof fact !== 'number' || !Number.isSafeInteger(fact)) return bad('editions', 'fact must be the number of a fact in the preview');
      if (editions.some((x) => x.fact === fact)) return bad('editions', `fact ${fact} is given more than once`);
      if (standing === true && edition === undefined && (from === undefined || typeof from === 'string')) editions.push({ fact, standing: true, ...(from === undefined ? {} : { from }) });
      else if (typeof edition === 'string' && standing === undefined && from === undefined) editions.push({ fact, edition });
      else return bad('editions', 'each must be { fact, standing: true, from? } or { fact, edition }, not both');
    }
  }
  const types: TypeInput[] = [];
  if (input.types !== undefined) {
    if (!Array.isArray(input.types) || input.types.length > 20) return bad('types', 'types must be a list of at most 20 { fact, type }');
    for (const t of input.types as unknown[]) {
      if (!isObject(t)) return bad('types', 'each must be { fact, type }, with open: true for a payment still to be paid');
      for (const key of Object.keys(t)) if (!['fact', 'type', 'open'].includes(key)) return bad('types', `unknown field ${JSON.stringify(key)} in a type`);
      const { fact, type, open } = t;
      if (typeof fact !== 'number' || !Number.isSafeInteger(fact)) return bad('types', 'fact must be the number of a fact in the preview');
      if (types.some((x) => x.fact === fact)) return bad('types', `fact ${fact} is given more than once`);
      if (!isFactType(type)) return bad('types', `type must be one of ${FACT_TYPES.join(', ')}`);
      if (open !== undefined && (open !== true || type !== 'payment')) return bad('types', 'open may only be true, and only for a payment');
      types.push({ fact, type, ...(open === true ? { open } : {}) });
    }
  }
  let newEditions: NewEditionInput[] | undefined;
  if (input.newEditions !== undefined) {
    if (!Array.isArray(input.newEditions) || input.newEditions.length > 20) return bad('newEditions', 'newEditions must be a list of at most 20 { edition, date? }');
    newEditions = [];
    for (const n of input.newEditions as unknown[]) {
      if (!isObject(n)) return bad('newEditions', 'each must be { edition, date? }');
      for (const key of Object.keys(n)) if (key !== 'edition' && key !== 'date') return bad('newEditions', `unknown field ${JSON.stringify(key)} in a new edition`);
      const { edition, date } = n;
      if (typeof edition !== 'string' || (date !== undefined && typeof date !== 'string')) return bad('newEditions', 'each must be { edition, date? }, both text');
      if (newEditions.some((x) => x.edition === edition)) return bad('newEditions', `${edition} is given more than once`);
      newEditions.push({ edition, ...(date === undefined ? {} : { date }) });
    }
  }
  const leaveOpen: number[] = [];
  if (input.leaveOpen !== undefined) {
    if (!Array.isArray(input.leaveOpen) || input.leaveOpen.length > 40) return bad('leaveOpen', 'leaveOpen must be a list of at most 40 numbers');
    for (const n of input.leaveOpen as unknown[]) {
      if (typeof n !== 'number' || !Number.isSafeInteger(n)) return bad('leaveOpen', 'leaveOpen must hold the numbers of closings in the preview');
      if (leaveOpen.includes(n)) return bad('leaveOpen', `closing ${n} is given more than once`);
      leaveOpen.push(n);
    }
  }
  return ok({ choices, audiences, editions, types, ...(input.leaveOpen === undefined ? {} : { leaveOpen }), ...(newEditions === undefined ? {} : { newEditions }) });
}
