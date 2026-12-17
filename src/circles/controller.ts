import { createRegistrationThrottle as createWindowLimiter, hashToken, type Authenticated, type UserController, type UserStore } from '../users/index.js';
import { authorise, seesEveryone } from './authorise.js';
import { pageOf as pageOfRows } from './cursor.js';
import { isWellFormedJoinToken, newCircleId, newInvitationId, newJoinLinkId, newJoinRequestId, newJoinToken } from './ids.js';
import { circlesError, type CirclesError } from './errors.js';
import { err, ok, type Result } from './result.js';
import type { CirclePage, CircleStore, CircleSummary, Invitation, JoinLink, JoinRequest, Membership } from './store.js';
import type { Edition, EditionStore } from './editions.js';
import type { Circle, CircleRepeats, CircleRole, CircleVisibility, Weekday } from './types.js';
import { parseCreateCircle, parseCreateJoinLink, parseEditionDate, parseInvite, parseJoinToken, parseRoleChange, parseUpdateCircle } from './validate.js';

/** What a new circle is when its maker does not say (R-030 D4): the one that shows a member less. */
const DEFAULT_VISIBILITY: CircleVisibility = 'individual';

/** A circle as a signed-in member sees it: with their own role and how many people are in it. */
export interface CircleView {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  /** Who sees what in its brain (R-030): `individual` or `shared`. */
  readonly visibility: CircleVisibility;
  /** Whether its event repeats (R-029 D4): `no`, `weekly`, `monthly` or `yearly`. */
  readonly repeats: CircleRepeats;
  /** A weekly circle's day; no key otherwise. */
  readonly weekday?: Weekday;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** The caller's role in it. */
  readonly role: CircleRole;
  readonly memberCount: number;
}

/** One time of a circle's event (R-029 D6, D15): its label, and for a yearly one the date an organiser gave it. */
export interface EditionView {
  readonly label: string;
  readonly date?: string;
}

/** One person in a circle: names for people to recognise them by, never an email, a hash or a graph. */
export interface MemberView {
  readonly userId: string;
  readonly username?: string;
  readonly displayName?: string;
  readonly role: CircleRole;
  readonly joinedAt: number;
}

/** An open invitation as owners and managers of the circle see it. */
export interface InvitationView {
  readonly id: string;
  /** Who it is addressed to. */
  readonly username: string;
  readonly role: CircleRole;
  readonly invitedBy: { readonly userId: string; readonly displayName?: string };
  readonly createdAt: number;
  readonly expiresAt: number;
}

/** An invitation as the person it is addressed to sees it: enough to decide, nothing more. */
export interface MyInvitationView {
  readonly id: string;
  readonly circle: { readonly id: string; readonly name: string };
  readonly role: CircleRole;
  readonly invitedBy: { readonly displayName?: string };
  readonly createdAt: number;
  readonly expiresAt: number;
}

/** A join link as owners and managers see it: never the token (it cannot be recovered), never the hash. */
export interface JoinLinkView {
  readonly id: string;
  readonly role: 'member' | 'observer';
  readonly label: string;
  readonly createdBy: { readonly userId: string; readonly displayName?: string };
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly maxUses: number;
  readonly uses: number;
  readonly approval: boolean;
}
/** A new link: the token is here once and nowhere else. */
export interface CreatedJoinLink {
  readonly token: string;
  readonly link: JoinLinkView;
}
/** What someone holding a link may see before joining: the circle's name, the role offered and who made the link; nothing else. */
export interface JoinPreview {
  readonly circle: { readonly name: string };
  readonly role: 'member' | 'observer';
  readonly createdBy: { readonly displayName?: string };
}
/** What joining by a link did. `member` is someone who was already in (their role unchanged, no use counted). */
export type JoinResult =
  | { readonly state: 'joined' | 'member'; readonly circle: CircleView }
  | { readonly state: 'requested' | 'waiting'; readonly circle: { readonly name: string }; readonly role: 'member' | 'observer'; readonly expiresAt: number };
/** A waiting request as owners and managers see it: who asked by display name only (they are not a member, so nothing more), the role the link offered and when it lapses. */
export interface JoinRequestView {
  readonly id: string;
  readonly person: { readonly displayName?: string };
  readonly role: 'member' | 'observer';
  readonly createdAt: number;
  readonly expiresAt: number;
}
/** A person's own waiting request: the circle's name (no id), the role asked and when it lapses. */
export interface MyJoinRequestView {
  readonly id: string;
  readonly circle: { readonly name: string };
  readonly role: 'member' | 'observer';
  readonly createdAt: number;
  readonly expiresAt: number;
}
/** Who is asking, for the throttle on unknown links. */
export interface JoinContext {
  readonly clientKey?: string;
}

export interface PageRequest {
  readonly limit?: number;
  readonly cursor?: string | null;
}
export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export interface CircleControllerLimits {
  /** How many circles one person may be in. Default 20. */
  readonly maxCirclesPerUser?: number;
  /** How many people one circle may hold. Default 50. */
  readonly maxMembersPerCircle?: number;
  /** How many invitations one circle may have open. Default 50. */
  readonly maxOpenInvitationsPerCircle?: number;
  /** How many invitations one person may send in an hour. Default 30. */
  readonly invitationsPerHour?: number;
  /** How long an invitation stays open. Default 7. */
  readonly invitationDays?: number;
  /** How many live join links one circle may have (R-023). Default 20. */
  readonly maxLiveJoinLinksPerCircle?: number;
  /** How many join requests one circle may have waiting. Default 20. */
  readonly maxPendingJoinRequestsPerCircle?: number;
  /** How long a join request waits for approval. Default 7. */
  readonly joinRequestDays?: number;
  /** How many unknown join links one client may try in an hour. Default 30. */
  readonly joinMissesPerHour?: number;
}

export interface CircleControllerInit {
  /** Only the session check is used. */
  readonly users: Pick<UserController, 'resolve'>;
  /** Only `get` is used, to put names to user ids; only a username and a display name are ever shown. */
  readonly directory: Pick<UserStore, 'get'>;
  readonly store: CircleStore;
  /** Where the editions of circles that repeat are kept (R-029). */
  readonly editions: EditionStore;
  readonly limits?: CircleControllerLimits;
  /** Milliseconds since 1970. */
  readonly clock?: () => number;
  /** Makes circle ids. Tests only. */
  readonly newCircleId?: () => string;
  /** Makes invitation ids. Tests only. */
  readonly newInvitationId?: () => string;
  /** Makes join link ids, join link tokens and join request ids. Tests only. */
  readonly newJoinLinkId?: () => string;
  readonly newJoinToken?: () => string;
  readonly newJoinRequestId?: () => string;
}

/**
 * Circles and their rosters (R-004). Every method takes the session token and acts only for the person
 * it belongs to; none takes a user id for the caller. Someone who is not a member of a circle gets
 * exactly the answer for a circle that does not exist. The caller's role is read from the store on
 * every request, so a demotion takes effect at once.
 */
export interface CircleController {
  create(token: unknown, input: unknown): Promise<Result<CircleView, CirclesError>>;
  get(token: unknown, circleId: unknown): Promise<Result<CircleView, CirclesError>>;
  /** The circles the caller is in, by id, a page at a time. */
  list(token: unknown, page?: PageRequest): Promise<Result<Page<CircleView>, CirclesError>>;
  /**
   * Owners and managers. `{ name?, description?, visibility?, repeats?, weekday?, firstEdition?, firstDate? }`; `description: null` removes
   * it. Only owners change the visibility (one way) and whether the circle repeats; that cannot change once it has editions, which its
   * facts are labelled by. Changing to `yearly` makes the first edition.
   */
  update(token: unknown, circleId: unknown, input: unknown): Promise<Result<CircleView, CirclesError>>;
  /**
   * The editions of a circle that repeats, oldest first (R-029 D17): for its owners and managers, and in a `shared` circle for everyone in
   * it. In an `individual` circle a member or observer is refused, as they are its people, because a date an organiser set may not be
   * announced yet.
   */
  editions(token: unknown, circleId: unknown): Promise<Result<{ readonly items: readonly EditionView[] }, CirclesError>>;
  /** Owners and managers, yearly circles only. `{ date }`, a real day in the edition's year, or `null` to clear it (D15). */
  setEditionDate(token: unknown, circleId: unknown, label: unknown, input: unknown): Promise<Result<EditionView, CirclesError>>;
  /** Owners only. Removes the circle, its members and its invitations. */
  delete(token: unknown, circleId: unknown): Promise<Result<true, CirclesError>>;
  members(token: unknown, circleId: unknown, page?: PageRequest): Promise<Result<Page<MemberView>, CirclesError>>;
  /** Anyone may leave, except the only owner (`LAST_OWNER`). */
  leave(token: unknown, circleId: unknown): Promise<Result<true, CirclesError>>;

  /**
   * Owners and managers invite a username with a role they may give. The answer is `{ invited: true }`
   * for every target (an account that exists, one that does not, a person already in, a repeat), and the
   * controller looks nobody up, so nothing here can be used to find out who has an account.
   */
  invite(token: unknown, circleId: unknown, input: unknown): Promise<Result<{ readonly invited: true }, CirclesError>>;
  /** The circle's open invitations (owners and managers). */
  invitations(token: unknown, circleId: unknown, page?: PageRequest): Promise<Result<Page<InvitationView>, CirclesError>>;
  /** Withdraws an open invitation of this circle, if the caller may give that role. */
  revokeInvitation(token: unknown, circleId: unknown, invitationId: unknown): Promise<Result<true, CirclesError>>;
  /** The open invitations addressed to the caller's username. */
  myInvitations(token: unknown, page?: PageRequest): Promise<Result<Page<MyInvitationView>, CirclesError>>;
  /** Joins the circle with the offered role. Anything but the caller's own open invitation is `NOT_FOUND`. */
  accept(token: unknown, invitationId: unknown): Promise<Result<CircleView, CirclesError>>;
  decline(token: unknown, invitationId: unknown): Promise<Result<true, CirclesError>>;

  /**
   * Owners and managers make a join link (R-023): `{ label, role?, days?, uses?, approval? }`, defaults observer, 7 days, one use,
   * approval on; never `owner` or `manager`. The token is in the answer once and nowhere else.
   */
  createJoinLink(token: unknown, circleId: unknown, input: unknown): Promise<Result<CreatedJoinLink, CirclesError>>;
  /** The circle's live links, without their tokens (owners and managers). */
  listJoinLinks(token: unknown, circleId: unknown, page?: PageRequest): Promise<Result<Page<JoinLinkView>, CirclesError>>;
  /** Removes one of this circle's links (owners and managers). */
  revokeJoinLink(token: unknown, circleId: unknown, linkId: unknown): Promise<Result<true, CirclesError>>;
  /** `{ token }`: the circle's name, the role offered and who made the link. A link that does not work, for any reason, is one `NOT_FOUND`. */
  previewJoin(token: unknown, input: unknown, context?: JoinContext): Promise<Result<JoinPreview, CirclesError>>;
  /**
   * `{ token }`: joins at once (a link that needs no approval) or asks to join (a link that does), as the link says. Someone already in
   * is told so and costs no use; someone already waiting is told so. A link that does not work is one `NOT_FOUND`.
   */
  join(token: unknown, input: unknown, context?: JoinContext): Promise<Result<JoinResult, CirclesError>>;

  /** The circle's waiting join requests (owners and managers). */
  joinRequests(token: unknown, circleId: unknown, page?: PageRequest): Promise<Result<Page<JoinRequestView>, CirclesError>>;
  /**
   * Owners and managers approve a waiting request: the person becomes a member at the role the link offered. A full circle, or a person
   * already in the most circles allowed, is `LIMIT_REACHED` and leaves the request waiting. Returns the new member as the roster shows them.
   */
  approveJoin(token: unknown, circleId: unknown, requestId: unknown): Promise<Result<MemberView, CirclesError>>;
  /** Owners and managers refuse a waiting request. */
  declineJoin(token: unknown, circleId: unknown, requestId: unknown): Promise<Result<true, CirclesError>>;
  /** The caller's own waiting requests, across circles. */
  myJoinRequests(token: unknown, page?: PageRequest): Promise<Result<Page<MyJoinRequestView>, CirclesError>>;

  /**
   * Owners change anyone else's role to any role; managers only move a `member` or `observer` between those
   * two. Nobody changes their own role. `{ role }`. Returns the person as the roster shows them.
   */
  changeRole(token: unknown, circleId: unknown, userId: unknown, input: unknown): Promise<Result<MemberView, CirclesError>>;
  /** Owners remove anyone else but the last owner; managers only a `member` or `observer`. Leaving is `leave`. */
  removeMember(token: unknown, circleId: unknown, userId: unknown): Promise<Result<true, CirclesError>>;
}

export const DEFAULT_CIRCLE_LIMITS = Object.freeze({ maxCirclesPerUser: 20, maxMembersPerCircle: 50, maxOpenInvitationsPerCircle: 50, invitationsPerHour: 30, invitationDays: 7, maxBrainScopes: 25, maxLiveJoinLinksPerCircle: 20, maxPendingJoinRequestsPerCircle: 20, joinRequestDays: 7, joinMissesPerHour: 30 });
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
const ID_ATTEMPTS = 3;

const STORAGE = 'the circle service could not complete the request';
const notFound = (): CirclesError => circlesError('NOT_FOUND', 'no such circle');
const noMember = (): CirclesError => circlesError('NOT_FOUND', 'no such member');
const noJoinRequest = (): CirclesError => circlesError('NOT_FOUND', 'no such join request');
const noJoinLink = (): CirclesError => circlesError('NOT_FOUND', 'no such join link');
const noInvitation = (): CirclesError => circlesError('NOT_FOUND', 'no such invitation');
const INVITED = Object.freeze({ invited: true as const });
const forbidden = (): CirclesError => circlesError('FORBIDDEN', 'your role in this circle does not allow that');

function whole(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) throw new TypeError(`createCircleController: ${name} must be a positive whole number`);
  return value;
}

export function createCircleController(init: CircleControllerInit): CircleController {
  if (typeof init?.users?.resolve !== 'function' || typeof init.directory?.get !== 'function' || init.store === undefined || init.editions === undefined) {
    throw new TypeError('createCircleController needs a user controller (resolve), a directory (get), a circle store and an edition store');
  }
  const { users, directory, store, editions } = init;
  const maxCircles = whole(init.limits?.maxCirclesPerUser, DEFAULT_CIRCLE_LIMITS.maxCirclesPerUser, 'maxCirclesPerUser');
  const maxMembers = whole(init.limits?.maxMembersPerCircle, DEFAULT_CIRCLE_LIMITS.maxMembersPerCircle, 'maxMembersPerCircle');
  const maxInvitations = whole(init.limits?.maxOpenInvitationsPerCircle, DEFAULT_CIRCLE_LIMITS.maxOpenInvitationsPerCircle, 'maxOpenInvitationsPerCircle');
  const perHour = whole(init.limits?.invitationsPerHour, DEFAULT_CIRCLE_LIMITS.invitationsPerHour, 'invitationsPerHour');
  const invitationDays = whole(init.limits?.invitationDays, DEFAULT_CIRCLE_LIMITS.invitationDays, 'invitationDays');
  const maxLinks = whole(init.limits?.maxLiveJoinLinksPerCircle, DEFAULT_CIRCLE_LIMITS.maxLiveJoinLinksPerCircle, 'maxLiveJoinLinksPerCircle');
  const maxPendingRequests = whole(init.limits?.maxPendingJoinRequestsPerCircle, DEFAULT_CIRCLE_LIMITS.maxPendingJoinRequestsPerCircle, 'maxPendingJoinRequestsPerCircle');
  const requestDays = whole(init.limits?.joinRequestDays, DEFAULT_CIRCLE_LIMITS.joinRequestDays, 'joinRequestDays');
  const joinMisses = whole(init.limits?.joinMissesPerHour, DEFAULT_CIRCLE_LIMITS.joinMissesPerHour, 'joinMissesPerHour');
  const hourly = createWindowLimiter({ max: perHour, windowMs: HOUR_MS });
  const missed = createWindowLimiter({ max: joinMisses, windowMs: HOUR_MS });
  const clock = init.clock ?? Date.now;
  const makeId = init.newCircleId ?? (() => newCircleId());
  const makeInvitationId = init.newInvitationId ?? (() => newInvitationId());
  const makeLinkId = init.newJoinLinkId ?? (() => newJoinLinkId());
  const makeJoinToken = init.newJoinToken ?? (() => newJoinToken());
  const makeRequestId = init.newJoinRequestId ?? (() => newJoinRequestId());
  const storageFailure = (): CirclesError => circlesError('STORAGE_ERROR', STORAGE);

  /** Runs `body`; anything it throws is a storage failure with a fixed message (never the thrown text). */
  async function guarded<T>(body: () => Promise<Result<T, CirclesError>>): Promise<Result<T, CirclesError>> {
    try {
      const result = await body();
      // a store's own storage failure may carry a path or a lock message: say the same fixed thing for all of them
      return result.ok || result.error.code !== 'STORAGE_ERROR' ? result : err(storageFailure());
    } catch {
      return err(storageFailure());
    }
  }

  interface Who {
    readonly id: string;
    readonly username: string;
  }
  async function whoIs(token: unknown): Promise<Result<Who, CirclesError>> {
    let resolved: Awaited<ReturnType<UserController['resolve']>>;
    try {
      resolved = await users.resolve(token);
    } catch {
      return err(storageFailure());
    }
    if (resolved.ok) {
      const { user } = resolved.value as Authenticated;
      return ok({ id: user.id, username: user.username });
    }
    return err(resolved.error.code === 'UNAUTHENTICATED' ? circlesError('UNAUTHENTICATED', 'not signed in') : storageFailure());
  }

  /** The caller and their membership of the circle, or the one answer for "no such circle". */
  async function member(token: unknown, circleId: unknown): Promise<Result<{ userId: string; circleId: string; role: CircleRole }, CirclesError>> {
    const who = await whoIs(token);
    if (!who.ok) return who;
    if (typeof circleId !== 'string' || circleId === '') return err(notFound());
    const membership = await store.membershipOf(circleId, who.value.id);
    if (membership === undefined) return err(notFound());
    return ok({ userId: who.value.id, circleId, role: membership.role });
  }

  async function allMembers(circleId: string): Promise<Membership[]> {
    const all: Membership[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 1000; guard++) {
      const page = await store.listMembers(circleId, { limit: MAX_PAGE_SIZE, cursor });
      all.push(...page.items);
      cursor = page.nextCursor;
      if (cursor === null) return all;
    }
    return all;
  }

  /** The people a person may know are in the circle: everyone, or (R-030 D17) its owners and managers and themselves. By user id. */
  async function peopleFor(circle: Circle, role: CircleRole, userId: string): Promise<Membership[]> {
    const all = await allMembers(circle.id);
    return seesEveryone(role, circle.visibility) ? all : all.filter((m) => m.role === 'owner' || m.role === 'manager' || m.userId === userId);
  }
  const countPeople = async (circle: Circle, role: CircleRole, userId: string): Promise<number> => (await peopleFor(circle, role, userId)).length;

  async function linkView(link: JoinLink): Promise<JoinLinkView> {
    const person = await directory.get(link.createdBy);
    return Object.freeze({ id: link.id, role: link.role, label: link.label, createdBy: Object.freeze({ userId: link.createdBy, ...(person === undefined ? {} : { displayName: person.displayName }) }), createdAt: link.createdAt, expiresAt: link.expiresAt, maxUses: link.maxUses, uses: link.uses, approval: link.approval });
  }
  /** One link lookup for preview and join: held back when this client has missed too often, and a miss is counted. */
  async function lookUp(rawToken: string, context: JoinContext | undefined, now: number): Promise<Result<{ hash: string; link: JoinLink }, CirclesError>> {
    const key = context?.clientKey ?? '';
    const wait = missed.check(key, now);
    if (!wait.allowed) return err(circlesError('THROTTLED', 'too many join links that do not work from this address: try again later', { retryAfterMs: wait.retryAfterMs }));
    const hash = isWellFormedJoinToken(rawToken) ? hashToken(rawToken) : undefined;
    const link = hash === undefined ? undefined : await store.getJoinLinkByHash(hash, now);
    if (hash === undefined || link === undefined) {
      missed.record(key, now);
      return err(noJoinLink());
    }
    return ok({ hash, link });
  }

  const LAST_OWNER = 'a circle must keep an owner: make someone else an owner first, or delete the circle';
  async function memberView(membership: Membership): Promise<MemberView> {
    const person = await directory.get(membership.userId);
    return Object.freeze({ userId: membership.userId, ...(person === undefined ? {} : { username: person.username, displayName: person.displayName }), role: membership.role, joinedAt: membership.joinedAt });
  }

  const view = (circle: Circle, role: CircleRole, memberCount: number): CircleView =>
    Object.freeze({ id: circle.id, name: circle.name, ...(circle.description === undefined ? {} : { description: circle.description }), visibility: circle.visibility, repeats: circle.repeats, ...(circle.weekday === undefined ? {} : { weekday: circle.weekday }), createdAt: circle.createdAt, updatedAt: circle.updatedAt, role, memberCount });
  const editionView = (e: Edition): EditionView => Object.freeze({ label: e.label, ...(e.date === undefined ? {} : { date: e.date }) });
  /** Makes a yearly circle's first edition; `false` when it could not, and then the caller undoes what it did. */
  const firstEdition = async (circleId: string, label: string, date: string | undefined, createdAt: number): Promise<boolean> => (await editions.create({ circleId, label, ...(date === undefined ? {} : { date }), createdAt })).ok;
  const summaryView = async (s: CircleSummary, userId: string): Promise<CircleView> => view(s.circle, s.role, seesEveryone(s.role, s.circle.visibility) ? s.memberCount : await countPeople(s.circle, s.role, userId));

  function pageOf(request: PageRequest | undefined): Result<CirclePage, CirclesError> {
    const limit = request?.limit ?? DEFAULT_PAGE_SIZE;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) return err(circlesError('INVALID_INPUT', `limit must be a whole number from 1 to ${MAX_PAGE_SIZE}`, { field: 'limit' }));
    const cursor = request?.cursor ?? null;
    if (cursor !== null && typeof cursor !== 'string') return err(circlesError('INVALID_INPUT', 'cursor must be text', { field: 'cursor' }));
    return ok({ limit, cursor });
  }
  const badCursor = (): CirclesError => circlesError('INVALID_INPUT', 'that cursor is not one this service gave', { field: 'cursor' });

  return {
    create: (token, input) =>
      guarded(async () => {
        const who = await whoIs(token);
        if (!who.ok) return who;
        const parsed = parseCreateCircle(input);
        if (!parsed.ok) return parsed;
        for (let attempt = 0; attempt < ID_ATTEMPTS; attempt++) {
          const createdAt = clock();
          const { repeats, weekday, firstEdition: label, firstDate } = parsed.value;
          const made = await store.createCircle({ id: makeId(), name: parsed.value.name, ...(parsed.value.description === undefined ? {} : { description: parsed.value.description }), visibility: parsed.value.visibility ?? DEFAULT_VISIBILITY, ...(repeats === undefined ? {} : { repeats }), ...(weekday === undefined ? {} : { weekday }), createdAt }, who.value.id, { maxCirclesPerUser: maxCircles });
          if (made.ok) {
            // a yearly circle is made with its first edition, or not at all (R-029 D15): the two stores are separate, so a failed second step undoes the first
            if (label !== undefined && !(await firstEdition(made.value.id, label, firstDate, createdAt))) {
              await store.deleteCircle(made.value.id);
              return err(storageFailure());
            }
            return ok(view(made.value, 'owner', 1));
          }
          if (made.error.code !== 'CONFLICT') return made;
        }
        return err(storageFailure());
      }),

    get: (token, circleId) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        const circle = await store.getCircle(m.value.circleId);
        if (circle === undefined) return err(notFound());
        return ok(view(circle, m.value.role, await countPeople(circle, m.value.role, m.value.userId)));
      }),

    list: (token, page) =>
      guarded(async () => {
        const who = await whoIs(token);
        if (!who.ok) return who;
        const p = pageOf(page);
        if (!p.ok) return p;
        try {
          const listed = await store.listCirclesOf(who.value.id, p.value);
          const items: CircleView[] = [];
          for (const s of listed.items) items.push(await summaryView(s, who.value.id));
          return ok(Object.freeze({ items: Object.freeze(items), nextCursor: listed.nextCursor }));
        } catch (cause) {
          if (cause instanceof RangeError) return err(badCursor());
          throw cause;
        }
      }),

    update: (token, circleId, input) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'updateCircle')) return err(forbidden());
        const parsed = parseUpdateCircle(input);
        if (!parsed.ok) return parsed;
        const { visibility, repeats, weekday, firstEdition: label, firstDate, ...rest } = parsed.value;
        const scheduling = repeats !== undefined || weekday !== undefined;
        if (visibility !== undefined && !authorise(m.value.role, 'changeVisibility')) return err(forbidden());
        if (scheduling && !authorise(m.value.role, 'changeRepeats')) return err(forbidden());
        const now = visibility !== undefined || scheduling ? await store.getCircle(m.value.circleId) : undefined;
        if ((visibility !== undefined || scheduling) && now === undefined) return err(notFound());
        // one way only (R-030 D19); saying `shared` about a shared circle changes nothing, and is never written
        if (visibility === 'shared' && now?.visibility !== 'shared') return err(circlesError('INVALID_INPUT', 'members of this circle see only their own entries: that cannot be changed to everything, because it would show everyone\'s entries at once', { field: 'visibility' }));
        const changesKind = repeats !== undefined && repeats !== now?.repeats;
        // its facts are labelled by its editions, so once it has one the kind stays (R-029 D6); saying the same kind again changes nothing
        if (changesKind && (await editions.latest(m.value.circleId)) !== undefined) return err(circlesError('INVALID_INPUT', 'this circle has editions, and its facts are labelled by them, so whether and how it repeats cannot change', { field: 'repeats' }));
        const at = clock();
        const updated = await store.updateCircle(m.value.circleId, { ...rest, ...(visibility === 'individual' ? { visibility } : {}), ...(changesKind ? { repeats } : {}), ...(weekday === undefined ? {} : { weekday }), updatedAt: at });
        if (!updated.ok) return updated.error.code === 'NOT_FOUND' ? err(notFound()) : updated;
        if (changesKind && label !== undefined && !(await firstEdition(m.value.circleId, label, firstDate, at))) {
          await store.updateCircle(m.value.circleId, { repeats: now?.repeats ?? 'no', ...(now?.weekday === undefined ? {} : { weekday: now.weekday }), updatedAt: at });
          return err(storageFailure());
        }
        return ok(view(updated.value, m.value.role, await countPeople(updated.value, m.value.role, m.value.userId)));
      }),

    editions: (token, circleId) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        const circle = await store.getCircle(m.value.circleId);
        if (circle === undefined) return err(notFound());
        if (!authorise(m.value.role, 'listEditions') || !seesEveryone(m.value.role, circle.visibility)) return err(forbidden());
        return ok(Object.freeze({ items: Object.freeze((await editions.list(circle.id)).map(editionView)) }));
      }),

    setEditionDate: (token, circleId, label, input) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'setEditionDate')) return err(forbidden());
        const edition = typeof label === 'string' ? await editions.get(m.value.circleId, label) : undefined;
        if (edition === undefined) return err(circlesError('NOT_FOUND', 'no such edition'));
        const circle = await store.getCircle(m.value.circleId);
        if (circle?.repeats !== 'yearly') return err(circlesError('INVALID_INPUT', 'only an edition of a circle that repeats yearly has a date', { field: 'date' }));
        const date = parseEditionDate(input, edition.label);
        if (!date.ok) return date;
        const set = await editions.setDate(m.value.circleId, edition.label, date.value);
        return set.ok ? ok(editionView(set.value)) : set;
      }),

    delete: (token, circleId) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'deleteCircle')) return err(forbidden());
        await store.deleteCircle(m.value.circleId);
        return ok(true as const);
      }),

    members: (token, circleId, page) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'listMembers')) return err(forbidden());
        const p = pageOf(page);
        if (!p.ok) return p;
        const circle = await store.getCircle(m.value.circleId);
        if (circle === undefined) return err(notFound());
        let listed: { items: readonly Membership[]; nextCursor: string | null };
        try {
          // paged after the filter, so neither a short page nor a cursor says that someone was left out
          listed = seesEveryone(m.value.role, circle.visibility) ? await store.listMembers(m.value.circleId, p.value) : pageOfRows(await peopleFor(circle, m.value.role, m.value.userId), (x) => x.userId, p.value);
        } catch (cause) {
          if (cause instanceof RangeError) return err(badCursor());
          throw cause;
        }
        const items: MemberView[] = [];
        for (const membership of listed.items) items.push(await memberView(membership));
        return ok(Object.freeze({ items: Object.freeze(items), nextCursor: listed.nextCursor }));
      }),

    leave: (token, circleId) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'leave')) return err(forbidden());
        const left = await store.removeMember(m.value.circleId, m.value.userId);
        if (!left.ok) {
          return err(left.error.code === 'LAST_OWNER' ? circlesError('LAST_OWNER', 'you are the only owner: make someone else an owner, or delete the circle') : left.error);
        }
        return ok(true as const);
      }),

    invite: (token, circleId, input) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        // owners and managers may invite at all; which roles they may give depends on the input, so that comes next
        if (!authorise(m.value.role, 'invite', { role: 'member' })) return err(forbidden());
        const parsed = parseInvite(input);
        if (!parsed.ok) return parsed;
        if (!authorise(m.value.role, 'invite', { role: parsed.value.role })) return err(forbidden());
        const now = clock();
        const wait = hourly.check(m.value.userId, now);
        if (!wait.allowed) return err(circlesError('THROTTLED', `you have sent the most invitations allowed in an hour (${perHour})`, { retryAfterMs: wait.retryAfterMs }));
        hourly.record(m.value.userId, now);
        // nobody is looked up: the invitation is stored for the name whether or not an account has it
        for (let attempt = 0; attempt < ID_ATTEMPTS; attempt++) {
          const made = await store.createInvitation(
            { id: makeInvitationId(), circleId: m.value.circleId, username: parsed.value.username, role: parsed.value.role, invitedBy: m.value.userId, createdAt: now, expiresAt: now + invitationDays * DAY_MS },
            { maxOpenInvitationsPerCircle: maxInvitations },
            now,
          );
          if (made.ok) return ok(INVITED);
          if (made.error.code === 'NOT_FOUND') return err(notFound());
          if (made.error.code !== 'CONFLICT') return made;
        }
        return err(storageFailure());
      }),

    invitations: (token, circleId, page) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'invite', { role: 'member' })) return err(forbidden());
        const p = pageOf(page);
        if (!p.ok) return p;
        let listed: { items: readonly Invitation[]; nextCursor: string | null };
        try {
          listed = await store.listInvitationsOfCircle(m.value.circleId, clock(), p.value);
        } catch (cause) {
          if (cause instanceof RangeError) return err(badCursor());
          throw cause;
        }
        const items: InvitationView[] = [];
        for (const i of listed.items) {
          const person = await directory.get(i.invitedBy);
          items.push(Object.freeze({ id: i.id, username: i.username, role: i.role, invitedBy: Object.freeze({ userId: i.invitedBy, ...(person === undefined ? {} : { displayName: person.displayName }) }), createdAt: i.createdAt, expiresAt: i.expiresAt }));
        }
        return ok(Object.freeze({ items: Object.freeze(items), nextCursor: listed.nextCursor }));
      }),

    revokeInvitation: (token, circleId, invitationId) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'revokeInvitation', { role: 'member' })) return err(forbidden());
        if (typeof invitationId !== 'string' || invitationId === '') return err(noInvitation());
        const invitation = await store.getInvitation(invitationId);
        if (invitation === undefined || invitation.circleId !== m.value.circleId) return err(noInvitation());
        if (!authorise(m.value.role, 'revokeInvitation', { role: invitation.role })) return err(forbidden());
        const revoked = await store.revokeInvitation(invitationId, m.value.circleId, clock());
        return revoked ? ok(true as const) : err(noInvitation());
      }),

    myInvitations: (token, page) =>
      guarded(async () => {
        const who = await whoIs(token);
        if (!who.ok) return who;
        const p = pageOf(page);
        if (!p.ok) return p;
        let listed: { items: readonly Invitation[]; nextCursor: string | null };
        try {
          listed = await store.listInvitationsFor(who.value.username, clock(), p.value);
        } catch (cause) {
          if (cause instanceof RangeError) return err(badCursor());
          throw cause;
        }
        const items: MyInvitationView[] = [];
        for (const i of listed.items) {
          const circle = await store.getCircle(i.circleId);
          if (circle === undefined) continue;
          const person = await directory.get(i.invitedBy);
          items.push(Object.freeze({ id: i.id, circle: Object.freeze({ id: circle.id, name: circle.name }), role: i.role, invitedBy: Object.freeze(person === undefined ? {} : { displayName: person.displayName }), createdAt: i.createdAt, expiresAt: i.expiresAt }));
        }
        return ok(Object.freeze({ items: Object.freeze(items), nextCursor: listed.nextCursor }));
      }),

    accept: (token, invitationId) =>
      guarded(async () => {
        const who = await whoIs(token);
        if (!who.ok) return who;
        if (typeof invitationId !== 'string' || invitationId === '') return err(noInvitation());
        const joined = await store.acceptInvitation(invitationId, who.value.id, who.value.username, clock(), { maxCirclesPerUser: maxCircles, maxMembersPerCircle: maxMembers });
        if (!joined.ok) return joined.error.code === 'NOT_FOUND' ? err(noInvitation()) : joined;
        const circle = await store.getCircle(joined.value.circleId);
        if (circle === undefined) return err(noInvitation());
        return ok(view(circle, joined.value.role, await countPeople(circle, joined.value.role, who.value.id)));
      }),

    decline: (token, invitationId) =>
      guarded(async () => {
        const who = await whoIs(token);
        if (!who.ok) return who;
        if (typeof invitationId !== 'string' || invitationId === '') return err(noInvitation());
        return (await store.declineInvitation(invitationId, who.value.username, clock())) ? ok(true as const) : err(noInvitation());
      }),

    createJoinLink: (token, circleId, input) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        // links offer only member and observer, so the right to invite (at member) is the right to make one
        if (!authorise(m.value.role, 'invite', { role: 'member' })) return err(forbidden());
        const parsed = parseCreateJoinLink(input);
        if (!parsed.ok) return parsed;
        const now = clock();
        for (let attempt = 0; attempt < ID_ATTEMPTS; attempt++) {
          const secret = makeJoinToken();
          const made = await store.createJoinLink(
            { id: makeLinkId(), circleId: m.value.circleId, tokenHash: hashToken(secret), role: parsed.value.role, label: parsed.value.label, createdBy: m.value.userId, createdAt: now, expiresAt: now + parsed.value.days * DAY_MS, maxUses: parsed.value.uses, approval: parsed.value.approval },
            { maxLiveLinksPerCircle: maxLinks },
            now,
          );
          if (made.ok) return ok(Object.freeze({ token: secret, link: await linkView(made.value) }));
          if (made.error.code !== 'CONFLICT') return made;
        }
        return err(storageFailure());
      }),

    listJoinLinks: (token, circleId, page) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'invite', { role: 'member' })) return err(forbidden());
        const p = pageOf(page);
        if (!p.ok) return p;
        let listed: { items: readonly JoinLink[]; nextCursor: string | null };
        try {
          listed = await store.listJoinLinks(m.value.circleId, clock(), p.value);
        } catch (cause) {
          if (cause instanceof RangeError) return err(badCursor());
          throw cause;
        }
        const items: JoinLinkView[] = [];
        for (const link of listed.items) items.push(await linkView(link));
        return ok(Object.freeze({ items: Object.freeze(items), nextCursor: listed.nextCursor }));
      }),

    revokeJoinLink: (token, circleId, linkId) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'revokeInvitation', { role: 'member' })) return err(forbidden());
        if (typeof linkId !== 'string' || linkId === '') return err(noJoinLink());
        return (await store.revokeJoinLink(linkId, m.value.circleId, clock())) ? ok(true as const) : err(noJoinLink());
      }),

    previewJoin: (token, input, context) =>
      guarded(async () => {
        const who = await whoIs(token);
        if (!who.ok) return who;
        const parsed = parseJoinToken(input);
        if (!parsed.ok) return parsed;
        const found = await lookUp(parsed.value, context, clock());
        if (!found.ok) return found;
        const circle = await store.getCircle(found.value.link.circleId);
        if (circle === undefined) return err(noJoinLink());
        const person = await directory.get(found.value.link.createdBy);
        return ok(Object.freeze({ circle: Object.freeze({ name: circle.name }), role: found.value.link.role, createdBy: Object.freeze(person === undefined ? {} : { displayName: person.displayName }) }));
      }),

    join: (token, input, context) =>
      guarded(async () => {
        const who = await whoIs(token);
        if (!who.ok) return who;
        const parsed = parseJoinToken(input);
        if (!parsed.ok) return parsed;
        const now = clock();
        const found = await lookUp(parsed.value, context, now);
        if (!found.ok) return found;
        const { hash, link } = found.value;
        const showMember = async (membership: Membership, state: 'joined' | 'member'): Promise<Result<JoinResult, CirclesError>> => {
          const circle = await store.getCircle(membership.circleId);
          if (circle === undefined) return err(noJoinLink());
          return ok(Object.freeze({ state, circle: view(circle, membership.role, await countPeople(circle, membership.role, membership.userId)) }));
        };
        if (!link.approval) {
          const joined = await store.joinWithLink(hash, who.value.id, now, { maxCirclesPerUser: maxCircles, maxMembersPerCircle: maxMembers });
          if (!joined.ok) {
            if (joined.error.code === 'NOT_FOUND') missed.record(context?.clientKey ?? '', now);
            return joined.error.code === 'NOT_FOUND' ? err(noJoinLink()) : joined;
          }
          return showMember(joined.value.membership, joined.value.joined ? 'joined' : 'member');
        }
        for (let attempt = 0; attempt < ID_ATTEMPTS; attempt++) {
          const asked = await store.requestJoin(hash, makeRequestId(), who.value.id, now, { maxPendingPerCircle: maxPendingRequests, ttlMs: requestDays * DAY_MS });
          if (!asked.ok) {
            if (asked.error.code === 'CONFLICT') continue;
            if (asked.error.code === 'NOT_FOUND') missed.record(context?.clientKey ?? '', now);
            return asked.error.code === 'NOT_FOUND' ? err(noJoinLink()) : asked;
          }
          if (asked.value.state === 'member') return showMember(asked.value.membership, 'member');
          const circle = await store.getCircle(link.circleId);
          if (circle === undefined) return err(noJoinLink());
          return ok(Object.freeze({ state: asked.value.state, circle: Object.freeze({ name: circle.name }), role: asked.value.request.role, expiresAt: asked.value.request.expiresAt }));
        }
        return err(storageFailure());
      }),

    joinRequests: (token, circleId, page) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'invite', { role: 'member' })) return err(forbidden());
        const p = pageOf(page);
        if (!p.ok) return p;
        let listed: { items: readonly JoinRequest[]; nextCursor: string | null };
        try {
          listed = await store.listJoinRequests(m.value.circleId, clock(), p.value);
        } catch (cause) {
          if (cause instanceof RangeError) return err(badCursor());
          throw cause;
        }
        const items: JoinRequestView[] = [];
        for (const r of listed.items) {
          const person = await directory.get(r.userId);
          items.push(Object.freeze({ id: r.id, person: Object.freeze(person === undefined ? {} : { displayName: person.displayName }), role: r.role, createdAt: r.createdAt, expiresAt: r.expiresAt }));
        }
        return ok(Object.freeze({ items: Object.freeze(items), nextCursor: listed.nextCursor }));
      }),

    approveJoin: (token, circleId, requestId) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'invite', { role: 'member' })) return err(forbidden());
        if (typeof requestId !== 'string' || requestId === '') return err(noJoinRequest());
        const approved = await store.approveJoinRequest(requestId, m.value.circleId, clock(), { maxCirclesPerUser: maxCircles, maxMembersPerCircle: maxMembers });
        if (!approved.ok) return approved; // the store's own not-found says 'no such join request' (the conformance suite pins it)
        return ok(await memberView(approved.value));
      }),

    declineJoin: (token, circleId, requestId) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'invite', { role: 'member' })) return err(forbidden());
        if (typeof requestId !== 'string' || requestId === '') return err(noJoinRequest());
        return (await store.declineJoinRequest(requestId, m.value.circleId, clock())) ? ok(true as const) : err(noJoinRequest());
      }),

    myJoinRequests: (token, page) =>
      guarded(async () => {
        const who = await whoIs(token);
        if (!who.ok) return who;
        const p = pageOf(page);
        if (!p.ok) return p;
        let listed: { items: readonly JoinRequest[]; nextCursor: string | null };
        try {
          listed = await store.listJoinRequestsBy(who.value.id, clock(), p.value);
        } catch (cause) {
          if (cause instanceof RangeError) return err(badCursor());
          throw cause;
        }
        const items: MyJoinRequestView[] = [];
        for (const r of listed.items) {
          const circle = await store.getCircle(r.circleId);
          if (circle === undefined) continue;
          items.push(Object.freeze({ id: r.id, circle: Object.freeze({ name: circle.name }), role: r.role, createdAt: r.createdAt, expiresAt: r.expiresAt }));
        }
        return ok(Object.freeze({ items: Object.freeze(items), nextCursor: listed.nextCursor }));
      }),

    changeRole: (token, circleId, userId, input) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        // owners and managers may change roles at all; which changes depends on who and to what, so that comes next
        if (!authorise(m.value.role, 'changeRole', { target: 'member', role: 'member', self: false })) return err(forbidden());
        const parsed = parseRoleChange(input);
        if (!parsed.ok) return parsed;
        if (typeof userId !== 'string' || userId === '') return err(noMember());
        const target = await store.membershipOf(m.value.circleId, userId);
        if (target === undefined) return err(noMember());
        if (userId === m.value.userId) return err(circlesError('FORBIDDEN', 'nobody changes their own role: ask another owner'));
        if (!authorise(m.value.role, 'changeRole', { target: target.role, role: parsed.value, self: false })) return err(forbidden());
        const changed = await store.changeRole(m.value.circleId, userId, parsed.value);
        if (!changed.ok) {
          if (changed.error.code === 'LAST_OWNER') return err(circlesError('LAST_OWNER', LAST_OWNER));
          return changed.error.code === 'NOT_FOUND' ? err(noMember()) : changed;
        }
        return ok(await memberView(changed.value));
      }),

    removeMember: (token, circleId, userId) =>
      guarded(async () => {
        const m = await member(token, circleId);
        if (!m.ok) return m;
        if (!authorise(m.value.role, 'removeMember', { target: 'member', self: false })) return err(forbidden());
        if (typeof userId !== 'string' || userId === '') return err(noMember());
        const target = await store.membershipOf(m.value.circleId, userId);
        if (target === undefined) return err(noMember());
        if (userId === m.value.userId) return err(circlesError('FORBIDDEN', 'to leave a circle, leave it; nobody removes themselves'));
        if (!authorise(m.value.role, 'removeMember', { target: target.role, self: false })) return err(forbidden());
        const removed = await store.removeMember(m.value.circleId, userId);
        if (!removed.ok) return removed.error.code === 'LAST_OWNER' ? err(circlesError('LAST_OWNER', LAST_OWNER)) : removed;
        return removed.value ? ok(true as const) : err(noMember());
      }),
  };
}
