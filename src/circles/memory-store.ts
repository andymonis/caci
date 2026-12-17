import { circlesError, type CirclesError } from './errors.js';
import { normaliseCategories, SELF_GRANT } from './grants.js';
import { pageOf } from './cursor.js';
import { err, ok, type Result } from './result.js';
import type { AcceptLimits, CirclePage, CirclePatch, CircleRecord, CircleStore, CircleSummary, CreateCircleLimits, Grant, GrantLimits, Invitation, InvitationRecord, InviteLimits, JoinLink, JoinLinkLimits, JoinLinkRecord, JoinOutcome, JoinRequest, JoinRequestLimits, Listing, Membership, RemoveUserOutcome, RequestOutcome } from './store.js';
import { scheduleOf, scheduleProblem, type Circle, type CircleRole } from './types.js';

const copyCircle = (c: Circle): Circle => ({ ...c });
const copyMember = (m: Membership): Membership => ({ ...m });
const copyInvitation = (i: Invitation): Invitation => ({ ...i });
const copyGrant = (g: Grant): Grant => ({ ...g, categories: [...g.categories] });
const HASH = /^[0-9a-f]{64}$/;
const RANK: Readonly<Record<CircleRole, number>> = { owner: 0, manager: 1, member: 2, observer: 3 };
const notFound = (what: string): CirclesError => circlesError('NOT_FOUND', `no such ${what}`);

/**
 * The reference circle store: in memory, for tests and as the model the SQLite store must match.
 * Every method runs to completion without awaiting, so no two calls interleave and each is atomic.
 */
export function createMemoryCircleStore(): CircleStore {
  const circles = new Map<string, Circle>();
  const members = new Map<string, Map<string, Membership>>();
  const invitations = new Map<string, Invitation>();
  const grants = new Map<string, Grant>();
  /** Join links by id, each with the hash it is found by (never given back). */
  const links = new Map<string, JoinLink & { readonly tokenHash: string }>();
  const liveLink = (l: JoinLink, now: number): boolean => now < l.expiresAt && l.uses < l.maxUses && circles.has(l.circleId);
  const linkOut = (l: JoinLink & { readonly tokenHash: string }): JoinLink => ({ id: l.id, circleId: l.circleId, role: l.role, label: l.label, createdBy: l.createdBy, createdAt: l.createdAt, expiresAt: l.expiresAt, maxUses: l.maxUses, uses: l.uses, approval: l.approval });
  const requests = new Map<string, JoinRequest>();
  const waiting = (r: JoinRequest, now: number): boolean => now < r.expiresAt && circles.has(r.circleId);
  const byHash = (tokenHash: string): (JoinLink & { readonly tokenHash: string }) | undefined => [...links.values()].find((l) => l.tokenHash === tokenHash);
  const grantKey = (circleId: string, ownerId: string, granteeId: string): string => `${circleId}|${ownerId}|${granteeId}`;

  const circlesOfUser = (userId: string): string[] => [...members.entries()].filter(([, m]) => m.has(userId)).map(([id]) => id).sort();
  const owners = (circleId: string): number => [...(members.get(circleId)?.values() ?? [])].filter((m) => m.role === 'owner').length;
  const isOpen = (i: Invitation, now: number): boolean => now < i.expiresAt;
  const dropCircle = (id: string): void => {
    circles.delete(id);
    members.delete(id);
    for (const [invitationId, i] of invitations) if (i.circleId === id) invitations.delete(invitationId);
    for (const [key, g] of grants) if (g.circleId === id) grants.delete(key);
    for (const [linkId, l] of links) if (l.circleId === id) links.delete(linkId);
    for (const [requestId, r] of requests) if (r.circleId === id) requests.delete(requestId);
  };
  /** A grant never outlives a membership: when a person goes from a circle, every grant they made or hold there goes too. */
  const dropGrantsOf = (circleId: string, userId: string): void => {
    for (const [key, g] of grants) if (g.circleId === circleId && (g.ownerId === userId || g.granteeId === userId)) grants.delete(key);
  };
  const page = <T>(rows: readonly T[], keyOf: (row: T) => string, p: CirclePage): Listing<T> => pageOf(rows, keyOf, p);

  return {
    createCircle: async (record: CircleRecord, ownerId: string, limits: CreateCircleLimits): Promise<Result<Circle, CirclesError>> => {
      if (circles.has(record.id)) return err(circlesError('CONFLICT', 'that circle id already exists', { field: 'id' }));
      const schedule = scheduleOf(record);
      const problem = scheduleProblem(schedule.repeats, schedule.weekday);
      if (problem !== undefined) return err(circlesError('INVALID_INPUT', problem, { field: 'weekday' }));
      if (circlesOfUser(ownerId).length >= limits.maxCirclesPerUser) return err(circlesError('LIMIT_REACHED', `a person may be in at most ${limits.maxCirclesPerUser} circles`));
      const circle: Circle = { id: record.id, name: record.name, ...(record.description === undefined ? {} : { description: record.description }), visibility: record.visibility, ...schedule, createdAt: record.createdAt, updatedAt: record.createdAt };
      circles.set(circle.id, circle);
      members.set(circle.id, new Map([[ownerId, { circleId: circle.id, userId: ownerId, role: 'owner', joinedAt: record.createdAt }]]));
      return ok(copyCircle(circle));
    },
    getCircle: async (id) => {
      const circle = circles.get(id);
      return circle === undefined ? undefined : copyCircle(circle);
    },
    updateCircle: async (id: string, patch: CirclePatch): Promise<Result<Circle, CirclesError>> => {
      const circle = circles.get(id);
      if (circle === undefined) return err(notFound('circle'));
      const description = patch.description === undefined ? circle.description : patch.description === null ? undefined : patch.description;
      const schedule = scheduleOf(patch, circle);
      const problem = scheduleProblem(schedule.repeats, schedule.weekday);
      if (problem !== undefined) return err(circlesError('INVALID_INPUT', problem, { field: 'weekday' }));
      const next: Circle = { id: circle.id, name: patch.name ?? circle.name, ...(description === undefined ? {} : { description }), visibility: patch.visibility ?? circle.visibility, ...schedule, createdAt: circle.createdAt, updatedAt: patch.updatedAt };
      circles.set(id, next);
      return ok(copyCircle(next));
    },
    deleteCircle: async (id) => {
      if (!circles.has(id)) return false;
      dropCircle(id);
      return true;
    },

    membershipOf: async (circleId, userId) => {
      const m = members.get(circleId)?.get(userId);
      return m === undefined ? undefined : copyMember(m);
    },
    listCirclesOf: async (userId, p) => {
      const rows: CircleSummary[] = circlesOfUser(userId).map((id) => {
        const m = members.get(id)?.get(userId) as Membership;
        return { circle: copyCircle(circles.get(id) as Circle), role: m.role, joinedAt: m.joinedAt, memberCount: members.get(id)?.size ?? 0 };
      });
      return page(rows, (r) => r.circle.id, p);
    },
    listCircleIds: async (p) => page([...circles.keys()].sort((a, b) => (a < b ? -1 : 1)), (id) => id, p),
    listMembers: async (circleId, p) => {
      const rows = [...(members.get(circleId)?.values() ?? [])].sort((a, b) => (a.userId < b.userId ? -1 : 1)).map(copyMember);
      return page(rows, (r) => r.userId, p);
    },

    changeRole: async (circleId: string, userId: string, role: CircleRole): Promise<Result<Membership, CirclesError>> => {
      const m = members.get(circleId)?.get(userId);
      if (m === undefined) return err(notFound('member'));
      if (m.role === 'owner' && role !== 'owner' && owners(circleId) === 1) return err(circlesError('LAST_OWNER', 'a circle must keep an owner'));
      const next: Membership = { ...m, role };
      members.get(circleId)?.set(userId, next);
      return ok(copyMember(next));
    },
    removeMember: async (circleId: string, userId: string): Promise<Result<boolean, CirclesError>> => {
      const m = members.get(circleId)?.get(userId);
      if (m === undefined) return ok(false);
      if (m.role === 'owner' && owners(circleId) === 1) return err(circlesError('LAST_OWNER', 'a circle must keep an owner'));
      members.get(circleId)?.delete(userId);
      dropGrantsOf(circleId, userId);
      return ok(true);
    },

    createInvitation: async (record: InvitationRecord, limits: InviteLimits, now: number): Promise<Result<Invitation, CirclesError>> => {
      if (!circles.has(record.circleId)) return err(notFound('circle'));
      for (const [id, i] of invitations) if (i.circleId === record.circleId && !isOpen(i, now)) invitations.delete(id);
      const username = record.username.toLowerCase();
      const same = [...invitations.values()].find((i) => i.circleId === record.circleId && i.username === username);
      if (same !== undefined) {
        const next: Invitation = { ...same, role: record.role, invitedBy: record.invitedBy, expiresAt: record.expiresAt };
        invitations.set(same.id, next);
        return ok(copyInvitation(next));
      }
      if (invitations.has(record.id)) return err(circlesError('CONFLICT', 'that invitation id already exists', { field: 'id' }));
      const open = [...invitations.values()].filter((i) => i.circleId === record.circleId).length;
      if (open >= limits.maxOpenInvitationsPerCircle) return err(circlesError('LIMIT_REACHED', `a circle may have at most ${limits.maxOpenInvitationsPerCircle} open invitations`));
      const invitation: Invitation = { ...record, username };
      invitations.set(invitation.id, invitation);
      return ok(copyInvitation(invitation));
    },
    getInvitation: async (id) => {
      const i = invitations.get(id);
      return i === undefined ? undefined : copyInvitation(i);
    },
    listInvitationsOfCircle: async (circleId, now, p) => {
      const rows = [...invitations.values()].filter((i) => i.circleId === circleId && isOpen(i, now)).sort((a, b) => (a.id < b.id ? -1 : 1)).map(copyInvitation);
      return page(rows, (r) => r.id, p);
    },
    listInvitationsFor: async (username, now, p) => {
      const name = username.toLowerCase();
      const rows = [...invitations.values()].filter((i) => i.username === name && isOpen(i, now)).sort((a, b) => (a.id < b.id ? -1 : 1)).map(copyInvitation);
      return page(rows, (r) => r.id, p);
    },
    revokeInvitation: async (invitationId, circleId, now) => {
      const i = invitations.get(invitationId);
      if (i === undefined || i.circleId !== circleId) return false;
      invitations.delete(invitationId);
      return isOpen(i, now);
    },
    declineInvitation: async (invitationId, username, now) => {
      const i = invitations.get(invitationId);
      if (i === undefined || i.username !== username.toLowerCase()) return false;
      invitations.delete(invitationId);
      return isOpen(i, now);
    },
    acceptInvitation: async (invitationId: string, userId: string, username: string, now: number, limits: AcceptLimits): Promise<Result<Membership, CirclesError>> => {
      const i = invitations.get(invitationId);
      if (i === undefined || i.username !== username.toLowerCase()) return err(notFound('invitation'));
      if (!isOpen(i, now) || !circles.has(i.circleId)) {
        invitations.delete(invitationId);
        return err(notFound('invitation'));
      }
      const here = members.get(i.circleId) as Map<string, Membership>;
      const existing = here.get(userId);
      if (existing !== undefined) {
        invitations.delete(invitationId);
        return ok(copyMember(existing));
      }
      if (here.size >= limits.maxMembersPerCircle) return err(circlesError('LIMIT_REACHED', `a circle may have at most ${limits.maxMembersPerCircle} people`));
      if (circlesOfUser(userId).length >= limits.maxCirclesPerUser) return err(circlesError('LIMIT_REACHED', `a person may be in at most ${limits.maxCirclesPerUser} circles`));
      const membership: Membership = { circleId: i.circleId, userId, role: i.role, joinedAt: now };
      here.set(userId, membership);
      invitations.delete(invitationId);
      return ok(copyMember(membership));
    },

    createJoinLink: async (record: JoinLinkRecord, limits: JoinLinkLimits, now: number): Promise<Result<JoinLink, CirclesError>> => {
      if (!circles.has(record.circleId)) return err(notFound('circle'));
      if (record.role !== 'member' && record.role !== 'observer') return err(circlesError('INVALID_INPUT', 'a join link can only offer member or observer', { field: 'role' }));
      if (typeof record.tokenHash !== 'string' || !HASH.test(record.tokenHash)) return err(circlesError('INVALID_INPUT', 'bad token hash', { field: 'tokenHash' }));
      if (!Number.isInteger(record.maxUses) || record.maxUses < 1 || record.maxUses > 100) return err(circlesError('INVALID_INPUT', 'a link allows 1 to 100 uses', { field: 'uses' }));
      for (const [id, l] of links) if (l.circleId === record.circleId && !liveLink(l, now)) links.delete(id);
      if (links.has(record.id) || byHash(record.tokenHash) !== undefined) return err(circlesError('CONFLICT', 'that join link already exists', { field: 'id' }));
      const live = [...links.values()].filter((l) => l.circleId === record.circleId).length;
      if (live >= limits.maxLiveLinksPerCircle) return err(circlesError('LIMIT_REACHED', `a circle may have at most ${limits.maxLiveLinksPerCircle} live join links`));
      const link = { id: record.id, circleId: record.circleId, tokenHash: record.tokenHash, role: record.role, label: record.label, createdBy: record.createdBy, createdAt: record.createdAt, expiresAt: record.expiresAt, maxUses: record.maxUses, uses: 0, approval: record.approval };
      links.set(link.id, link);
      return ok(linkOut(link));
    },
    getJoinLinkByHash: async (tokenHash, now) => {
      const l = typeof tokenHash === 'string' ? byHash(tokenHash) : undefined;
      return l === undefined || !liveLink(l, now) ? undefined : linkOut(l);
    },
    listJoinLinks: async (circleId, now, p) => page([...links.values()].filter((l) => l.circleId === circleId && liveLink(l, now)).sort((a, b) => (a.id < b.id ? -1 : 1)).map(linkOut), (r) => r.id, p),
    revokeJoinLink: async (linkId, circleId, now) => {
      const l = links.get(linkId);
      if (l === undefined || l.circleId !== circleId) return false;
      links.delete(linkId);
      return liveLink(l, now);
    },
    joinWithLink: async (tokenHash: string, userId: string, now: number, limits: AcceptLimits): Promise<Result<JoinOutcome, CirclesError>> => {
      const l = typeof tokenHash === 'string' ? byHash(tokenHash) : undefined;
      if (l === undefined || !liveLink(l, now)) return err(notFound('join link'));
      if (l.approval) return err(circlesError('CONFLICT', 'this join link needs approval'));
      const here = members.get(l.circleId) as Map<string, Membership>;
      const existing = here.get(userId);
      if (existing !== undefined) return ok({ membership: copyMember(existing), joined: false });
      if (here.size >= limits.maxMembersPerCircle) return err(circlesError('LIMIT_REACHED', `a circle may have at most ${limits.maxMembersPerCircle} people`));
      if (circlesOfUser(userId).length >= limits.maxCirclesPerUser) return err(circlesError('LIMIT_REACHED', `a person may be in at most ${limits.maxCirclesPerUser} circles`));
      const membership: Membership = { circleId: l.circleId, userId, role: l.role, joinedAt: now };
      here.set(userId, membership);
      links.set(l.id, { ...l, uses: l.uses + 1 });
      return ok({ membership: copyMember(membership), joined: true });
    },

    requestJoin: async (tokenHash: string, requestId: string, userId: string, now: number, limits: JoinRequestLimits): Promise<Result<RequestOutcome, CirclesError>> => {
      const l = typeof tokenHash === 'string' ? byHash(tokenHash) : undefined;
      if (l === undefined || !liveLink(l, now)) return err(notFound('join link'));
      if (!l.approval) return err(circlesError('CONFLICT', 'this join link does not need approval'));
      const here = members.get(l.circleId) as Map<string, Membership>;
      const existing = here.get(userId);
      if (existing !== undefined) return ok({ state: 'member', membership: copyMember(existing) });
      for (const [id, r] of requests) if (r.circleId === l.circleId && !waiting(r, now)) requests.delete(id);
      const earlier = [...requests.values()].find((r) => r.circleId === l.circleId && r.userId === userId);
      if (earlier !== undefined) return ok({ state: 'waiting', request: { ...earlier } });
      if (requests.has(requestId)) return err(circlesError('CONFLICT', 'that join request id already exists', { field: 'id' }));
      if ([...requests.values()].filter((r) => r.circleId === l.circleId).length >= limits.maxPendingPerCircle) return err(circlesError('LIMIT_REACHED', `a circle may have at most ${limits.maxPendingPerCircle} requests waiting`));
      const request: JoinRequest = { id: requestId, circleId: l.circleId, userId, role: l.role, createdAt: now, expiresAt: now + limits.ttlMs };
      requests.set(request.id, request);
      links.set(l.id, { ...l, uses: l.uses + 1 });
      return ok({ state: 'requested', request: { ...request } });
    },
    listJoinRequests: async (circleId, now, p) => page([...requests.values()].filter((r) => r.circleId === circleId && waiting(r, now)).sort((a, b) => (a.id < b.id ? -1 : 1)).map((r) => ({ ...r })), (r) => r.id, p),
    listJoinRequestsBy: async (userId, now, p) => page([...requests.values()].filter((r) => r.userId === userId && waiting(r, now)).sort((a, b) => (a.id < b.id ? -1 : 1)).map((r) => ({ ...r })), (r) => r.id, p),
    approveJoinRequest: async (requestId: string, circleId: string, now: number, limits: AcceptLimits): Promise<Result<Membership, CirclesError>> => {
      const r = requests.get(requestId);
      if (r === undefined || r.circleId !== circleId || !waiting(r, now)) return err(notFound('join request'));
      const here = members.get(circleId) as Map<string, Membership>;
      const existing = here.get(r.userId);
      if (existing !== undefined) {
        requests.delete(requestId);
        return ok(copyMember(existing));
      }
      if (here.size >= limits.maxMembersPerCircle) return err(circlesError('LIMIT_REACHED', `a circle may have at most ${limits.maxMembersPerCircle} people`));
      if (circlesOfUser(r.userId).length >= limits.maxCirclesPerUser) return err(circlesError('LIMIT_REACHED', `a person may be in at most ${limits.maxCirclesPerUser} circles`));
      const membership: Membership = { circleId, userId: r.userId, role: r.role, joinedAt: now };
      here.set(r.userId, membership);
      requests.delete(requestId);
      return ok(copyMember(membership));
    },
    declineJoinRequest: async (requestId, circleId, now) => {
      const r = requests.get(requestId);
      if (r === undefined || r.circleId !== circleId) return false;
      requests.delete(requestId);
      return waiting(r, now);
    },

    removeUser: async (userId: string, username: string): Promise<RemoveUserOutcome> => {
      const handedOver: string[] = [];
      const dissolved: string[] = [];
      const mine = circlesOfUser(userId);
      for (const circleId of mine) {
        const here = members.get(circleId) as Map<string, Membership>;
        const me = here.get(userId) as Membership;
        if (me.role === 'owner' && owners(circleId) === 1) {
          const heirs = [...here.values()].filter((m) => m.userId !== userId).sort((a, b) => RANK[a.role] - RANK[b.role] || a.joinedAt - b.joinedAt || (a.userId < b.userId ? -1 : 1));
          const heir = heirs[0];
          if (heir === undefined) {
            dropCircle(circleId);
            dissolved.push(circleId);
            continue;
          }
          here.set(heir.userId, { ...heir, role: 'owner' });
          handedOver.push(circleId);
        }
        here.delete(userId);
        dropGrantsOf(circleId, userId);
      }
      for (const [id, r] of requests) if (r.userId === userId) requests.delete(id);
      const name = username.toLowerCase();
      let removed = 0;
      for (const [id, i] of invitations) {
        if (i.username === name || i.invitedBy === userId) {
          invitations.delete(id);
          removed++;
        }
      }
      return { left: mine.length, handedOver, dissolved, invitationsRemoved: removed };
    },
    setGrant: async (circleId: string, ownerId: string, granteeId: string, categories: readonly string[], now: number, limits: GrantLimits): Promise<Result<Grant | undefined, CirclesError>> => {
      if (!circles.has(circleId)) return err(notFound('circle'));
      const here = members.get(circleId);
      if (here?.has(ownerId) !== true || here.has(granteeId) !== true) return err(notFound('member'));
      if (ownerId === granteeId) return err(SELF_GRANT());
      const normal = normaliseCategories(categories, limits.maxCategoriesPerGrant);
      if (!normal.ok) return normal;
      const set = normal.value;
      const key = grantKey(circleId, ownerId, granteeId);
      if (set.length === 0) {
        grants.delete(key);
        return ok(undefined);
      }
      const grant: Grant = { circleId, ownerId, granteeId, categories: set, updatedAt: now };
      grants.set(key, grant);
      return ok(copyGrant(grant));
    },
    getGrant: async (circleId, ownerId, granteeId) => {
      const g = grants.get(grantKey(circleId, ownerId, granteeId));
      return g === undefined ? undefined : copyGrant(g);
    },
    listGrantsBy: async (circleId, ownerId, p) => {
      const rows = [...grants.values()].filter((g) => g.circleId === circleId && g.ownerId === ownerId).sort((a, b) => (a.granteeId < b.granteeId ? -1 : 1)).map(copyGrant);
      return page(rows, (r) => r.granteeId, p);
    },
    listGrantsTo: async (circleId, granteeId, p) => {
      const rows = [...grants.values()].filter((g) => g.circleId === circleId && g.granteeId === granteeId).sort((a, b) => (a.ownerId < b.ownerId ? -1 : 1)).map(copyGrant);
      return page(rows, (r) => r.ownerId, p);
    },
    withdrawGrant: async (circleId, ownerId, granteeId) => grants.delete(grantKey(circleId, ownerId, granteeId)),
    purgeExpired: async (now) => {
      let removed = 0;
      for (const [id, i] of invitations) {
        if (!isOpen(i, now)) {
          invitations.delete(id);
          removed++;
        }
      }
      return removed;
    },
  };
}
