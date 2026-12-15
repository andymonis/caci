import type { ConflictChoice } from '../app/index.js';
import { err, ok, type Result } from '../graph_store/index.js';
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

export interface ApprovalInput {
  readonly choices: readonly ConflictChoice[];
  readonly audiences: readonly AudienceInput[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const bad = (field: string, message: string): Result<never, CaciError> => err(caciError('INVALID_INPUT', message, { field }));

/** The approve input: nothing, or `{ choices?: [{ conflict, use }], audiences?: [{ fact, audience, entry? or name? }] }`, strict. */
export function readApproval(input: unknown): Result<ApprovalInput, CaciError> {
  if (input === undefined || input === null) return ok({ choices: [], audiences: [] });
  if (!isObject(input)) return bad('choices', 'the approval must be an object');
  for (const key of Object.keys(input)) if (key !== 'choices' && key !== 'audiences') return bad(key, `unknown field ${JSON.stringify(key)}`);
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
  return ok({ choices, audiences });
}
