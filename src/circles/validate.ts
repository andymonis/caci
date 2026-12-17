import { parseUsername } from '../users/index.js';
import { circlesError, type CirclesError } from './errors.js';
import { err, ok, type Result } from './result.js';
import { editionDateProblem, editionLabelProblem } from './editions.js';
import { CIRCLE_DESCRIPTION_MAX, CIRCLE_NAME_MAX, CIRCLE_REPEATS, isCircleRepeats, isCircleRole, isCircleVisibility, isWeekday, JOIN_LABEL_MAX, WEEKDAYS, type CircleRepeats, type CircleRole, type CircleVisibility, type Weekday } from './types.js';

const invalid = (field: string, message: string): Result<never, CirclesError> => err(circlesError('INVALID_INPUT', message, { field }));

const length = (text: string): number => [...text].length;

/** C0 and C1 controls, the line and paragraph separators and the byte order mark; `allowed` are let through. */
function hasControl(text: string, allowed: readonly number[] = []): boolean {
  for (const ch of text) {
    const c = ch.codePointAt(0) as number;
    if (allowed.includes(c)) continue;
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 || c === 0xfeff) return true;
  }
  return false;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value) as object | null);

/** `input` must be a plain object with only the `allowed` keys: anything else is refused by name. */
function strict(input: unknown, allowed: readonly string[]): Result<Record<string, unknown>, CirclesError> {
  if (!isPlainObject(input)) return invalid('body', 'a JSON object is required');
  for (const key of Object.keys(input)) if (!allowed.includes(key)) return invalid(key, `unknown field "${key.length > 40 ? `${key.slice(0, 40)}...` : key}"`);
  return ok(input);
}

/** 1 to 80 characters once trimmed, with no control characters. */
export function parseCircleName(raw: unknown): Result<string, CirclesError> {
  if (typeof raw !== 'string') return invalid('name', 'name must be text');
  const name = raw.trim();
  if (name === '' || length(name) > CIRCLE_NAME_MAX) return invalid('name', `name must be 1 to ${CIRCLE_NAME_MAX} characters`);
  if (hasControl(name)) return invalid('name', 'name must not contain control characters');
  return ok(name);
}

/** Optional: `undefined` is fine. Otherwise trimmed, at most 500 characters; new lines and tabs are allowed, other control characters are not. An empty one is "none". */
export function parseCircleDescription(raw: unknown): Result<string | undefined, CirclesError> {
  if (raw === undefined) return ok(undefined);
  if (typeof raw !== 'string') return invalid('description', 'description must be text');
  const text = raw.trim();
  if (length(text) > CIRCLE_DESCRIPTION_MAX) return invalid('description', `description must be at most ${CIRCLE_DESCRIPTION_MAX} characters`);
  if (hasControl(text, [0x0a, 0x09])) return invalid('description', 'description must not contain control characters');
  return ok(text === '' ? undefined : text);
}

export function parseRole(raw: unknown, field = 'role'): Result<CircleRole, CirclesError> {
  if (!isCircleRole(raw)) return invalid(field, 'role must be one of: owner, manager, member, observer');
  return ok(raw);
}

export function parseVisibility(raw: unknown): Result<CircleVisibility, CirclesError> {
  if (!isCircleVisibility(raw)) return invalid('visibility', 'visibility must be one of: individual (members see only their own entries), shared (members see everything)');
  return ok(raw);
}

/** Whether a circle repeats, and what goes with it (R-029 D4, D15): a weekday for `weekly`, and a first edition with an optional date for `yearly`. */
export interface ScheduleInput {
  readonly repeats?: CircleRepeats;
  readonly weekday?: Weekday;
  /** Yearly only: the label of the first edition, such as `2028`. */
  readonly firstEdition?: string;
  /** Yearly only, and optional: the first edition's day, in its year. */
  readonly firstDate?: string;
}
const SCHEDULE_FIELDS = ['repeats', 'weekday', 'firstEdition', 'firstDate'] as const;

/**
 * `repeats`, `weekday`, `firstEdition` and `firstDate` from a body, each refused by name when it does not go with the rest: a weekday with
 * `weekly` and only with it, a first edition (required) and a date (optional) with `yearly` and only with it. With `weekdayAlone`, a
 * weekday may come without `repeats` (changing a weekly circle's day; whether the circle is weekly is the store's to say).
 */
function parseSchedule(body: Record<string, unknown>, weekdayAlone: boolean): Result<ScheduleInput, CirclesError> {
  const { repeats, weekday, firstEdition, firstDate } = body;
  if (repeats !== undefined && !isCircleRepeats(repeats)) return invalid('repeats', `repeats must be one of: ${CIRCLE_REPEATS.join(', ')}`);
  if (weekday !== undefined && !isWeekday(weekday)) return invalid('weekday', `weekday must be one of: ${WEEKDAYS.join(', ')}`);
  const kind = repeats ?? (weekdayAlone && weekday !== undefined ? 'weekly' : 'no');
  if (kind === 'weekly' && weekday === undefined) return invalid('weekday', 'a circle that repeats weekly needs a weekday');
  if (kind !== 'weekly' && weekday !== undefined) return invalid('weekday', 'only a circle that repeats weekly has a weekday');
  if (kind !== 'yearly') {
    if (firstEdition !== undefined) return invalid('firstEdition', 'only a circle that repeats yearly is given a first edition');
    if (firstDate !== undefined) return invalid('firstDate', 'only a circle that repeats yearly is given a first date');
  } else {
    const labelProblem = firstEdition === undefined ? 'a circle that repeats yearly needs its first edition, such as "2028"' : editionLabelProblem({ repeats: 'yearly' }, firstEdition, 'firstEdition');
    if (labelProblem !== undefined) return invalid('firstEdition', labelProblem);
    const dateProblem = firstDate === undefined ? undefined : editionDateProblem({ repeats: 'yearly' }, firstEdition as string, firstDate, 'firstDate');
    if (dateProblem !== undefined) return invalid('firstDate', dateProblem);
  }
  return ok(Object.freeze({
    ...(repeats === undefined ? {} : { repeats: repeats as CircleRepeats }),
    ...(weekday === undefined ? {} : { weekday: weekday as Weekday }),
    ...(firstEdition === undefined ? {} : { firstEdition: firstEdition as string }),
    ...(firstDate === undefined ? {} : { firstDate: firstDate as string }),
  }));
}

export interface CreateCircleInput extends ScheduleInput {
  readonly name: string;
  readonly description?: string;
  readonly visibility?: CircleVisibility;
}
/**
 * `{ name, description?, visibility?, repeats?, weekday?, firstEdition?, firstDate? }`, nothing else. A visibility left out stays left
 * out: the default is the controller's. `repeats` left out is `no`.
 */
export function parseCreateCircle(input: unknown): Result<CreateCircleInput, CirclesError> {
  const body = strict(input, ['name', 'description', 'visibility', ...SCHEDULE_FIELDS]);
  if (!body.ok) return body;
  const name = parseCircleName(body.value.name);
  if (!name.ok) return name;
  const description = parseCircleDescription(body.value.description);
  if (!description.ok) return description;
  const visibility = body.value.visibility === undefined ? undefined : parseVisibility(body.value.visibility);
  if (visibility?.ok === false) return visibility;
  const schedule = parseSchedule(body.value, false);
  if (!schedule.ok) return schedule;
  return ok(Object.freeze({ name: name.value, ...(description.value === undefined ? {} : { description: description.value }), ...(visibility === undefined ? {} : { visibility: visibility.value }), ...schedule.value }));
}

export interface UpdateCircleInput extends ScheduleInput {
  readonly name?: string;
  /** `null` removes the description. */
  readonly description?: string | null;
  readonly visibility?: CircleVisibility;
}
/**
 * `{ name?, description?, visibility?, repeats?, weekday?, firstEdition?, firstDate? }` with at least one of the first five;
 * `description: null` (or empty) removes it. A weekday alone changes a weekly circle's day.
 */
export function parseUpdateCircle(input: unknown): Result<UpdateCircleInput, CirclesError> {
  const body = strict(input, ['name', 'description', 'visibility', ...SCHEDULE_FIELDS]);
  if (!body.ok) return body;
  if (body.value.name === undefined && body.value.description === undefined && body.value.visibility === undefined && body.value.repeats === undefined && body.value.weekday === undefined) {
    if (body.value.firstEdition !== undefined || body.value.firstDate !== undefined) return invalid('repeats', 'a first edition goes with repeats: yearly');
    return invalid('body', 'nothing to change: give a name, a description, a visibility, repeats or a weekday');
  }
  let name: string | undefined;
  if (body.value.name !== undefined) {
    const parsed = parseCircleName(body.value.name);
    if (!parsed.ok) return parsed;
    name = parsed.value;
  }
  let description: string | null | undefined;
  if (body.value.description === null) description = null;
  else if (body.value.description !== undefined) {
    const parsed = parseCircleDescription(body.value.description);
    if (!parsed.ok) return parsed;
    description = parsed.value ?? null;
  }
  const visibility = body.value.visibility === undefined ? undefined : parseVisibility(body.value.visibility);
  if (visibility?.ok === false) return visibility;
  const schedule = parseSchedule(body.value, true);
  if (!schedule.ok) return schedule;
  return ok(Object.freeze({ ...(name === undefined ? {} : { name }), ...(description === undefined ? {} : { description }), ...(visibility === undefined ? {} : { visibility: visibility.value }), ...schedule.value }));
}

export interface InviteInput {
  /** Lower-case. */
  readonly username: string;
  readonly role: CircleRole;
}
/** `{ username, role }`, nothing else. The username is only checked for shape: whether the account exists is never revealed. */
export function parseInvite(input: unknown): Result<InviteInput, CirclesError> {
  const body = strict(input, ['username', 'role']);
  if (!body.ok) return body;
  const username = parseUsername(body.value.username);
  if (!username.ok) return invalid('username', username.error.message);
  const role = parseRole(body.value.role);
  if (!role.ok) return role;
  return ok(Object.freeze({ username: username.value, role: role.value }));
}

/** `{ role }`, nothing else. */
export function parseRoleChange(input: unknown): Result<CircleRole, CirclesError> {
  const body = strict(input, ['role']);
  if (!body.ok) return body;
  return parseRole(body.value.role);
}

export interface CreateJoinLinkInput {
  readonly role: 'member' | 'observer';
  readonly days: number;
  readonly uses: number;
  readonly approval: boolean;
  readonly label: string;
}
/** The longest a link may live, in days (R-023 D4). */
export const MAX_JOIN_LINK_DAYS = 30;
/** The most uses a link may allow (R-023 D4). */
export const MAX_JOIN_LINK_USES = 100;
/**
 * `{ label, role?, days?, uses?, approval? }`, nothing else. The label is 1 to 80 characters once trimmed with no control characters;
 * the role is `member` or `observer` (default `observer`: a link never offers `owner` or `manager`), days 1 to 30 (default 7), uses
 * 1 to 100 (default 1, one-time) and approval a boolean (default `true`).
 */
export function parseCreateJoinLink(input: unknown): Result<CreateJoinLinkInput, CirclesError> {
  const body = strict(input, ['label', 'role', 'days', 'uses', 'approval']);
  if (!body.ok) return body;
  if (typeof body.value.label !== 'string') return invalid('label', 'label must be text');
  const label = body.value.label.trim();
  if (label === '' || length(label) > JOIN_LABEL_MAX) return invalid('label', `label must be 1 to ${JOIN_LABEL_MAX} characters`);
  if (hasControl(label)) return invalid('label', 'label must not contain control characters');
  const role = body.value.role === undefined ? 'observer' : body.value.role;
  if (role !== 'member' && role !== 'observer') return invalid('role', 'a join link can only offer member or observer');
  const days = body.value.days === undefined ? 7 : body.value.days;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > MAX_JOIN_LINK_DAYS) return invalid('days', `days must be a whole number from 1 to ${MAX_JOIN_LINK_DAYS}`);
  const uses = body.value.uses === undefined ? 1 : body.value.uses;
  if (typeof uses !== 'number' || !Number.isInteger(uses) || uses < 1 || uses > MAX_JOIN_LINK_USES) return invalid('uses', `uses must be a whole number from 1 to ${MAX_JOIN_LINK_USES}`);
  const approval = body.value.approval === undefined ? true : body.value.approval;
  if (typeof approval !== 'boolean') return invalid('approval', 'approval must be true or false');
  return ok(Object.freeze({ role, days, uses, approval, label }));
}

/** `{ token }`, nothing else. The token must be text; whether it is a link this service made is for the lookup to say. */
export function parseJoinToken(input: unknown): Result<string, CirclesError> {
  const body = strict(input, ['token']);
  if (!body.ok) return body;
  if (typeof body.value.token !== 'string') return invalid('token', 'token must be text');
  return ok(body.value.token);
}

/** `{ date }`: a real day in the edition's year, or `null` to clear it (R-029 D15). Whether the edition exists is the controller's. */
export function parseEditionDate(input: unknown, label: string): Result<string | null, CirclesError> {
  const body = strict(input, ['date']);
  if (!body.ok) return body;
  if (body.value.date === null) return ok(null);
  const problem = editionDateProblem({ repeats: 'yearly' }, label, body.value.date);
  return problem === undefined ? ok(body.value.date as string) : invalid('date', problem);
}
