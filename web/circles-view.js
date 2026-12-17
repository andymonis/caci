// The words and small decisions behind the home, circles and invitations screens (R-006). Pure: no page
// access, so every sentence can be tested exactly. `circles-pages.js` only puts them on the page.

import { ROLE_WORDS } from './permissions.js';
import { hashFor } from './router.js';

export const EMPTY_CIRCLES = 'You are not in any circle yet. Make one below, or ask someone to invite you.';
/** Who sees what in a circle (R-030), in one line, and what that means for the person reading it. */
export const VISIBILITY_TEXT = Object.freeze({ individual: 'Members see only their own entries.', shared: 'Members see everything.' });
export const PRIVACY_SHARED = "Being in a circle shares nothing of your own by itself: you choose what to share, below. Everyone in this circle can see everyone's username and display name.";
export const PRIVACY_ORGANISER = 'Only you and the other owners and managers see the people here, the notes about them and the change log. Each member sees what is for everyone and what is about their own entry.';
export const PRIVACY_MEMBER = 'You see what the organisers share with everyone and what is about your own entry. Other members do not see yours, and you do not see theirs.';
export const CLOSE_TEXT = 'Members will then see only what is for everyone and what is about them, and not who else is here. What is in the circle now will be seen by the owners and managers only, until it is filed again. This cannot be changed back. Change it?';

export const EMPTY_INVITATIONS = 'You have no open invitations.';

const DAY_NAMES = Object.freeze({ monday: 'Mondays', tuesday: 'Tuesdays', wednesday: 'Wednesdays', thursday: 'Thursdays', friday: 'Fridays', saturday: 'Saturdays', sunday: 'Sundays' });
/** How a circle repeats, in words (R-029); empty for one that does not. */
export function repeatsText(circle) {
  if (circle.repeats === 'weekly') return `Repeats every week, on ${DAY_NAMES[circle.weekday] ?? 'its day'}. Each class is an edition, worked out from the day a note is made.`;
  if (circle.repeats === 'monthly') return 'Repeats every month. Each month is an edition, worked out from the day a note is made.';
  if (circle.repeats === 'yearly') return 'Repeats every year. Each year is an edition, listed below.';
  return '';
}
export const EDITIONS_HINT = 'A note is filed under the latest edition until 14 days after its date; after that, filing one starts the next edition, once it is approved. An edition without a date stays the latest until a note names a later one.';
export const EDITIONS_EMPTY = 'This circle has no editions yet.';
/** An edition's date in words, or that it has none. */
export function editionDateText(date) {
  if (typeof date !== 'string') return 'No date yet';
  const d = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  // made by hand, not by the locale, so it reads the same in every browser
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${days[d.getUTCDay()]} ${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const ROLE_NAMES = Object.freeze({ owner: 'Owner', manager: 'Manager', member: 'Member', observer: 'Observer' });
const TITLES = Object.freeze({ home: 'CaCi', circles: 'Circles – CaCi', circle: 'Circle – CaCi', invitations: 'Invitations – CaCi', status: 'Status – CaCi', capture: 'Capture – CaCi', brain: 'Brain – CaCi', ledger: 'Change log – CaCi' });

/** The name of a screen, or home for anything that is not one of the four (own keys only, so `toString` is not a screen). */
const screenOf = (route) => (route !== null && typeof route === 'object' && typeof route.name === 'string' && Object.hasOwn(TITLES, route.name) ? route.name : 'home');

/** The tab title for a screen. */
export const titleFor = (route) => TITLES[screenOf(route)];

/** The id of the main heading of a screen, which takes the focus when the screen changes. */
export const headingIdFor = (route) => `${screenOf(route)}-heading`;

/** Which navigation link is the current one (a circle belongs to the circles link). */
export const navFor = (route) => (screenOf(route) === 'circle' ? 'circles' : screenOf(route));

/** A date as `YYYY-MM-DD` (UTC), or nothing for a value that is not a time. */
export function formatDate(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0) return '';
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

export const roleName = (role) => (typeof role === 'string' && Object.hasOwn(ROLE_NAMES, role) ? ROLE_NAMES[role] : '');
export const peopleText = (n) => (n === 1 ? '1 person' : `${n} people`);

/** What a row of the circles list says. */
export function circleRow(circle) {
  return Object.freeze({
    name: circle.name,
    meta: `Your role: ${roleName(circle.role)} · ${peopleText(circle.memberCount)}`,
    href: hashFor({ name: 'circle', id: circle.id }),
    label: `Open the circle ${circle.name}`,
  });
}

/** What a row of the invitations list says. */
export function invitationRow(invitation) {
  const by = invitation.invitedBy && typeof invitation.invitedBy.displayName === 'string' && invitation.invitedBy.displayName !== '' ? invitation.invitedBy.displayName : 'someone';
  const ends = formatDate(invitation.expiresAt);
  return Object.freeze({
    circle: invitation.circle.name,
    meta: `You would be: ${roleName(invitation.role)}`,
    roleWords: typeof invitation.role === 'string' && Object.hasOwn(ROLE_WORDS, invitation.role) ? ROLE_WORDS[invitation.role] : '',
    from: `Invited by ${by}`,
    ends: ends === '' ? '' : `Ends ${ends}`,
    acceptLabel: `Accept the invitation to ${invitation.circle.name}`,
    declineLabel: `Decline the invitation to ${invitation.circle.name}`,
  });
}

/** The sentence about the invitation count: only a number the last answer gave. */
export function countText(invitations) {
  if (invitations.status === 'error') return `Could not check your invitations: ${invitations.error}`;
  if (invitations.count === null || invitations.status !== 'loaded') return 'Not checked yet.';
  if (invitations.atLeast) return `You have ${invitations.count} or more open invitations.`;
  if (invitations.count === 0) return EMPTY_INVITATIONS;
  return `You have ${invitations.count} open ${invitations.count === 1 ? 'invitation' : 'invitations'}.`;
}

// --- the circle screen ---

export const LEAVE_TEXT = 'Leave this circle? You will no longer see it or who is in it, and you need a new invitation to come back.';
export const DELETE_TEXT = 'Delete this circle? This removes the circle, its members and its invitations. It cannot be undone.';
export const NO_INVITATIONS_HERE = 'There are no open invitations.';

const nameOf = (person) => (typeof person.displayName === 'string' && person.displayName !== '' ? person.displayName : typeof person.username === 'string' && person.username !== '' ? person.username : 'Someone');

/** What a row of the roster says. `self` marks the signed-in person's own row. */
export function memberRow(member, self) {
  const joined = formatDate(member.joinedAt);
  const handle = typeof member.username === 'string' && member.username !== '' ? `@${member.username}` : '';
  return Object.freeze({
    name: self ? `${nameOf(member)} (you)` : nameOf(member),
    meta: [handle, roleName(member.role), joined === '' ? '' : `joined ${joined}`].filter((part) => part !== '').join(' · '),
    roleWords: typeof member.role === 'string' && Object.hasOwn(ROLE_WORDS, member.role) ? ROLE_WORDS[member.role] : '',
    removeText: `Remove ${nameOf(member)} from this circle? They will lose their place in it.`,
    saveLabel: `Save the role for ${nameOf(member)}`,
    removeLabel: `Remove ${nameOf(member)}`,
    roleLabel: `Role for ${nameOf(member)}`,
  });
}

/** What a row of the circle's open invitations says. */
export function circleInvitationRow(invitation) {
  const ends = formatDate(invitation.expiresAt);
  return Object.freeze({
    who: `For ${invitation.username}`,
    meta: `They would be: ${roleName(invitation.role)}`,
    from: `Invited by ${invitation.invitedBy && typeof invitation.invitedBy.displayName === 'string' && invitation.invitedBy.displayName !== '' ? invitation.invitedBy.displayName : 'someone'}`,
    ends: ends === '' ? '' : `Ends ${ends}`,
    withdrawLabel: `Withdraw the invitation for ${invitation.username}`,
  });
}

// "What you share" (R-008): the words for the sharing part of a circle's screen.

export const SHARE_NONE = 'Nothing shared';
export const SHARE_NOBODY = 'There is nobody else in this circle yet.';
export const SHARE_LOADING_MINE = 'Loading your categories…';
export const SHARE_NO_CATEGORIES = 'You have no categories yet: file a note first.';
export const SHARE_CAPPED = ' Only the first 1,000 of your categories are listed.';

const categoriesText = (n) => (n === 1 ? '1 category' : `${n} categories`);
const categoryName = (c) => (typeof c.name === 'string' && c.name !== '' ? c.name : c.id);

/** What a row of the other members says: who, and what is shared with them. */
export function shareRow(person) {
  const shared = Array.isArray(person.shared) ? person.shared : [];
  const who = nameOf(person);
  return Object.freeze({
    name: who,
    meta: shared.length === 0 ? SHARE_NONE : `Sharing ${categoriesText(shared.length)}: ${shared.map(categoryName).join(', ')}`,
    changeLabel: `Choose what to share with ${who}`,
    stopLabel: `Stop sharing with ${who}`,
    stopText: `Stop sharing with ${who}? They will no longer be able to read any of your categories.`,
    help: `Tick the categories ${who} may read. The items filed under them come with them.`,
    saveLabel: `Save what is shared with ${who}`,
    cancelLabel: `Cancel changing what is shared with ${who}`,
  });
}

/** One of my categories in the picker. */
export const choiceLabel = (category) => categoryName(category);

// "Shared with you" (R-008): the words for reading what other members share.

export const SHARED_NOBODY = 'Nobody has shared anything with you in this circle.';
export const SHARED_NO_CATEGORIES = 'None of the categories shared with you still exist.';

/** What a row of the people who have shared with you says. */
export function sharedPersonRow(person) {
  const who = nameOf(person);
  const count = person.categoryCount === 1 ? '1 category shared' : `${person.categoryCount} categories shared`;
  return Object.freeze({ name: who, meta: count, label: `Read what ${who} shares with you, ${count}` });
}

/** The heading and the read-only reminder above one person's shared brain. */
export function sharedOwnerWords(person) {
  const who = person === null ? 'Someone' : nameOf(person);
  return Object.freeze({
    heading: `Shared by ${who}`,
    readonly: `Read-only. You can see only the categories ${who} chose to share with you, and the items filed under them.`,
  });
}

// Join links (R-023): the words for the Join links and Waiting to join parts of a circle's screen, and for a person's own waiting
// requests on the Invitations screen.

export const JOIN_NOTE = "A join link lets anyone you give it to ask to join this circle, or join at once if you turn approval off. Whoever joins can then read everything this circle holds and see everyone's username and display name. A link is shown only once, when you make it, and anyone who has it can pass it on: give it only to people you would let in.";
export const JOIN_NO_LINKS = 'There are no live join links.';
export const JOIN_NO_REQUESTS = 'Nobody is waiting to join.';
export const JOIN_CREATED_WORDS = 'Copy this link now and send it to the people you want to join. It is not shown again and cannot be recovered: if you lose it, make another.';
export const MY_REQUESTS_NOTE = 'When you ask to join a circle with a link that needs approval, an owner or manager of that circle decides. Your waiting requests are listed here.';
export const MY_REQUESTS_NONE = 'You have no requests waiting.';

const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const personName = (person) => (person && typeof person.displayName === 'string' && person.displayName !== '' ? person.displayName : 'Someone');

/** The address a person opens to use a link: the user app's join screen, the token in the part of the address a server never sees. */
export const joinUrl = (origin, token) => `${typeof origin === 'string' ? origin : ''}/#/join/${token}`;

/** What a row of a circle's live links says. */
export function joinLinkRow(link) {
  const ends = formatDate(link.expiresAt);
  return Object.freeze({
    title: link.label,
    meta: [`Offers: ${roleName(link.role)}`, `${link.uses} of ${plural(link.maxUses, 'use', 'uses')} used`, link.approval ? 'each person needs approval' : 'joins at once', ends === '' ? '' : `ends ${ends}`].filter((part) => part !== '').join(' · '),
    revokeLabel: `Withdraw the link ${link.label}`,
    askText: `Withdraw the link "${link.label}"? It stops working at once. Requests already made stay waiting.`,
  });
}

/** What a row of the waiting requests says: who by display name only, the role asked, and when it was made and lapses. */
export function joinRequestRow(request) {
  const made = formatDate(request.createdAt);
  const lapses = formatDate(request.expiresAt);
  const name = personName(request.person);
  return Object.freeze({
    title: name,
    meta: [`Wants to join as: ${roleName(request.role)}`, made === '' ? '' : `asked ${made}`, lapses === '' ? '' : `lapses ${lapses}`].filter((part) => part !== '').join(' · '),
    approveLabel: `Approve ${name}`,
    declineLabel: `Decline ${name}`,
  });
}

/** What a row of a person's own waiting requests says: the circle by name, the role asked, and when it lapses. */
export function myRequestRow(request) {
  const made = formatDate(request.createdAt);
  const lapses = formatDate(request.expiresAt);
  return Object.freeze({
    title: request.circle.name,
    meta: [`You asked to join as: ${roleName(request.role)}`, made === '' ? '' : `asked ${made}`, lapses === '' ? '' : `lapses ${lapses}`].filter((part) => part !== '').join(' · '),
  });
}

// The join screen of the everyday app (R-023): what a person sees after opening a link they were sent.

export const JOIN_NO_LINK = 'This page needs a join link. Open the link you were sent.';
export const JOIN_SIGNED_OUT = 'You were sent a link to join a circle. Sign in, or create an account, to carry on.';
export const JOIN_WARNING = "If you join, you can read what the circle holds, and everyone in it can see your username and display name. An owner or manager may need to approve you first.";
export const JOIN_MISS = 'This link does not work: it may have been used up, have expired or have been withdrawn. If you already asked to join, your request is listed below.';
export const JOIN_MINE_NOTE = 'Your waiting requests. You are not told when one is decided: look at the circles in the menu.';

/** What the preview says: the circle by name, the role offered and who made the link. */
export function joinPreviewWords(preview) {
  const maker = preview.createdBy && typeof preview.createdBy.displayName === 'string' && preview.createdBy.displayName !== '' ? ` The link was made by ${preview.createdBy.displayName}.` : '';
  return `You have been invited to join the circle "${preview.circle.name}" as ${roleName(preview.role)}.${maker}`;
}

/** What each answer to joining says. `expiresAt` is when a waiting request lapses. */
export function joinResultWords(result) {
  const name = result.circle.name;
  const lapses = typeof result.expiresAt === 'number' && formatDate(result.expiresAt) !== '' ? ` It lapses on ${formatDate(result.expiresAt)}.` : '';
  if (result.state === 'joined') return `You are now a member of "${name}" as ${roleName(result.circle.role)}.`;
  if (result.state === 'member') return `You are already in "${name}" as ${roleName(result.circle.role)}. Nothing was changed.`;
  if (result.state === 'requested') return `Your request to join "${name}" as ${roleName(result.role)} has been sent. An owner or manager will decide.${lapses}`;
  if (result.state === 'waiting') return `Your request to join "${name}" is already waiting for an owner or manager.${lapses}`;
  return '';
}
