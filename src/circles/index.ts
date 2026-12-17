// The circle controller's building blocks (R-004): roles, ids, input checks and the permission
// table arrive first; the stores and the controller follow task by task. The component uses the
// users component only through its public entry point and has no way to read a graph.

export { CIRCLES_ERROR_CODES, circlesError } from './errors.js';
export type { CirclesError, CirclesErrorCode } from './errors.js';
export { CIRCLE_DESCRIPTION_MAX, CIRCLE_NAME_MAX, CIRCLE_REPEATS, CIRCLE_ROLES, CIRCLE_VISIBILITIES, isCircleRepeats, isCircleRole, isCircleVisibility, isWeekday, scheduleOf, scheduleProblem, WEEKDAYS } from './types.js';
export type { Circle, CircleRepeats, CircleRole, CircleSchedule, CircleVisibility, Weekday } from './types.js';
export { CIRCLE_ID_PATTERN, INVITATION_ID_PATTERN, isCircleId, isInvitationId, isJoinLinkId, isJoinRequestId, isWellFormedJoinToken, JOIN_LINK_ID_PATTERN, JOIN_REQUEST_ID_PATTERN, JOIN_TOKEN_PREFIX, newCircleId, newInvitationId, newJoinLinkId, newJoinRequestId, newJoinToken } from './ids.js';
export { MAX_JOIN_LINK_DAYS, MAX_JOIN_LINK_USES, parseCircleDescription, parseCircleName, parseCreateCircle, parseCreateJoinLink, parseInvite, parseJoinToken, parseRole, parseRoleChange, parseUpdateCircle, parseVisibility } from './validate.js';
export type { CreateCircleInput, CreateJoinLinkInput, InviteInput, UpdateCircleInput } from './validate.js';
export { authorise, CIRCLE_ACTIONS, seesEveryone } from './authorise.js';
export type { AuthoriseContext, CircleAction } from './authorise.js';
export type { Err, Ok, Result } from './result.js';
export { MAX_CATEGORY_ID, normaliseCategories } from './grants.js';
export { createMemoryCircleStore } from './memory-store.js';
export type { AcceptLimits, CirclePage, CirclePatch, CircleRecord, CircleStore, CircleSummary, CreateCircleLimits, Grant, GrantLimits, Invitation, InvitationRecord, InviteLimits, JoinLink, JoinLinkLimits, JoinLinkRecord, JoinLinkRole, JoinOutcome, JoinRequest, JoinRequestLimits, Listing, Membership, RemoveUserOutcome, RequestOutcome } from './store.js';
export { createCircleController, DEFAULT_CIRCLE_LIMITS, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from './controller.js';
export type { CircleController, CircleControllerInit, CircleControllerLimits, CircleView, CreatedJoinLink, InvitationView, JoinContext, JoinLinkView, JoinPreview, JoinRequestView, JoinResult, MyJoinRequestView, MemberView, MyInvitationView, Page, PageRequest } from './controller.js';
export { compareEntries, createMemoryEntryStore, DEFAULT_HANDLE_WORD, ENTRY_HANDLE_PATTERN, ENTRY_NAME_MAX, entryNameKey, HANDLE_WORD_PATTERN, isEntryHandle, MAX_ENTRIES_PER_CIRCLE, newEntryHandle, parseEntryName } from './entries.js';
export type { Entry, EntryStore } from './entries.js';
export { compareEditions, createMemoryEditionStore, editionDateProblem, editionLabelProblem, MAX_EDITIONS_PER_CIRCLE } from './editions.js';
export type { Edition, EditionStore } from './editions.js';
export { defaultEdition, EDITION_CURRENT_DAYS } from './default-edition.js';
export { createEditionFiling } from './edition-filing.js';
export type { CircleEditionFiling } from './edition-filing.js';
export type { DefaultEdition } from './default-edition.js';
export { createEntryController } from './entry-controller.js';
export type { EntryController, EntryControllerInit, EntryNoteView, EntryView } from './entry-controller.js';
export { createCirclePeople } from './people.js';
export type { CirclePeople } from './people.js';
export { createMemoryEntryNoteStore, ENTRY_NOTE_ID_PATTERN, ENTRY_NOTE_MAX, isEntryNoteId, MAX_NOTES_PER_ENTRY, newEntryNoteId, parseEntryNote } from './entry-notes.js';
export type { EntryNote, EntryNoteStore } from './entry-notes.js';
