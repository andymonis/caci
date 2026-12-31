import { isCurrentFact, isEditionOp, isMonthOp, isTypeOp, type ControllerError, type Controller, type EditionFiling, type PendingProposal, type ProposalSummary, type FactAudienceChoice, type FactEditionChoice, type FactTypeChoice, type FilingPeople, type Retyped } from '../app/index.js';
import { err, ok, type JsonValue, type Result, type StorageAdapter } from '../graph_store/index.js';
import { createRegistrationThrottle as createWindowLimiter, type Authenticated, type UserController } from '../users/index.js';
import { entryNameKey, isEntryHandle, newEntryHandle, parseEntryName, type EntryStore } from '../circles/index.js';
import { isOrganiser, parseScope, PERSONAL, WHOLE, type Provenance, type ResolvedScope, type ScopeResolver, type ScopesError, type Scope } from '../scopes/index.js';
import { createBrain, type BrainLimits, type BrainScope, type MineCategoryItemsPage, type MineCategoryPage, type MineItemDetail, type MineSummary } from './brain.js';
import { createBrowser, pageOf, type CategoryItemsPage, type CategoryPage, type GraphSummary, type ItemDetail, type ItemView, type PageInput, type Where } from './browse.js';
import { readApproval, type AudienceInput, type EditionInput, type TypeInput } from './audience-input.js';
import { caciError, type CaciError } from './errors.js';
import type { ResolutionScope, ResolutionStore } from '../resolutions/index.js';
import { readResolutionsPage, readResolveInput, readTypeInput } from './resolve.js';
import type { VerbEffect, Verbs } from './verbs.js';
import { isStandingPayment, listFacts, readFactListInput, type FactListView, type HiddenLookup, type RepeatsLookup } from './fact-list.js';
import { DEFAULT_SEARCH_RESULTS, MAX_SEARCH_RESULTS, searchFacts, type FactHit } from './search.js';
import { askedEditions, createStatusContext, whereOf, type CheckWindow, type FactKind, type ResolvedLookup, type ScopeEdition, type StatusContextLimits } from './status-context.js';
import type { UsageRecorder } from './usage-recorder.js';
import type { UsageScope } from '../usage/index.js';
import { capText, newLedgerId, SUMMARY_MAX, TITLE_MAX, type LedgerAction, type LedgerEntry, type LedgerScope, type LedgerStore } from '../ledger/index.js';
import type { FactType, Horizon, Llm } from '../llm/index.js';
import { horizonWindow, isDay, isIndexCategoryId, isTimeZone, localDay, type StatusEdition } from '../llm/index.js';

/** The longest note accepted: the categoriser's own limit, so a refusal here is clear and costs no model call. */
export const MAX_NOTE_CHARS = 8000;
const HOUR_MS = 60 * 60_000;
/** How many expired proposals are remembered, so that their owners can be told they expired. */
const REMEMBER_EXPIRED = 1000;

export interface CaciLimits {
  /** Proposals one account may have waiting at once. Default 10. */
  readonly maxPendingPerUser?: number;
  /** New proposals one account may start in an hour (each costs a model call). Default 30. */
  readonly proposalsPerHour?: number;
  /** Status requests one account may make in an hour (each costs a model call over a large prompt). Default 20. */
  readonly statusPerHour?: number;
}

export interface CaciControllerInit {
  /** Only `resolve` is used: a session token becomes a user and their graph. */
  readonly users: Pick<UserController, 'resolve'>;
  /** Where the graphs are: browsing reads the signed-in person's graph from here, through the public `query`. */
  readonly graphAdapter: StorageAdapter;
  /** The capture controller (`src/app/`), unchanged: it reads context, asks the model, holds the preview, and writes on approval. */
  readonly capture: Controller;
  /** Which model answers, for the person to see: `demo` or `anthropic`. Default `demo`. */
  readonly mode?: 'demo' | 'anthropic';
  /** The clock in milliseconds. Use the capture controller's clock too, so expiry agrees. */
  readonly clock?: () => number;
  readonly limits?: CaciLimits & BrainLimits & { readonly status?: StatusContextLimits };
  /** The LLM component, for status updates (R-011). Without it `status` is not available. */
  readonly llm?: Pick<Llm, 'status'>;
  /** Resolves a circle scope to its graph for the current member (R-009). Without it only the personal scope works. */
  readonly scopes?: ScopeResolver;
  /** The change log (R-014): after an approved write, what was added, removed and updated is recorded here. Without it nothing is recorded. */
  readonly ledger?: LedgerStore;
  /**
   * True to offer filing the words of the notes that existing facts came from (R-015, T-455), read from the change log and only for a
   * person who may read them there. Default false. The service sets it when the controls' `maxSourceChars` is over 0.
   */
  readonly sourceWords?: boolean;
  /** The predefined text a pulse sends (R-016 D21), read by the service from `controls/pulse.txt`; without it a pulse is not available. */
  readonly pulseText?: string;
  /** The server-held texts of the checks (R-018 D10): what each of the three checks asks. `pulse` here is the same as `pulseText`. */
  readonly checkTexts?: Readonly<Partial<Record<Check, string>>>;
  /** Who is who in the change log: only the display name and username of a user id are ever read from it. Without it entries carry no names. */
  readonly directory?: { get(id: string): Promise<{ readonly username: string; readonly displayName: string } | undefined> };
  /** Told, with one fixed sentence and no note text, when recording a change failed. The change itself stands. A throwing hook is ignored. */
  readonly onLedgerFailure?: (message: string) => void;
  /** Told, once for each stretch when it cannot be read, with one fixed sentence, that resolved facts could not be looked up (R-025 VR-NFR-03). The answer is made without the filter. */
  readonly onResolutionFailure?: (message: string) => void;
  /**
   * Usage metering (R-024): every model attempt of a note filed, a status or a check is recorded, charged to the session's user, with
   * no text. Never changes a call's result. Without it nothing is recorded.
   */
  readonly usage?: UsageRecorder;
  /** What a check (a pulse, coming-up or long-range) is recorded as: `check` for the apps, `agent-check` for an agent's pulse (R-024 D9). Default `check`. */
  readonly checkCapability?: 'check' | 'agent-check';
  /**
   * Who takes part in a circle (R-030 D11, D13), asked when a note is filed into one whose members see only their own entries, so that each
   * fact can be marked with who it is for. Never sent to a model. Without it, or when it fails, nothing can be filed into such a circle.
   */
  readonly people?: (circleId: string) => Promise<FilingPeople>;
  /**
   * The editions of circles that repeat (R-029): `filing` says how a circle repeats and the edition a note made now is in (`undefined`
   * for a circle that does not repeat); `start` makes a yearly edition when a note that needs it is approved, and does nothing when it
   * is there already. Without it every circle is filed as one that does not repeat.
   */
  readonly editions?: {
    readonly filing: (circleId: string, at: number, timeZone: string) => Promise<EditionFiling | undefined>;
    readonly start: (circleId: string, label: string, date?: string) => Promise<void>;
  };
  /** The entries of `individual` circles (R-030 D7), to name one, or make one, while approving a note. */
  readonly entries?: Pick<EntryStore, 'get' | 'findByName' | 'create'>;
  /** The vocabulary of verbs a person can apply to a fact (R-025 D9), read by the service from `controls/verbs.json`. Without it the verb operations are not available. */
  readonly verbs?: Verbs;
  /** Each person's private record of the facts they have dealt with (R-025 D16). Without it the verb operations are not available. */
  readonly resolutions?: ResolutionStore;
}

/** A proposal as a person is allowed to see it: the preview and what they would be approving, and nothing about the plumbing. */
export interface ProposalView {
  readonly id: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly mode: 'demo' | 'anthropic';
  /** The preview in plain words. */
  readonly text: string;
  readonly summary: ProposalSummary;
  /** The operations that approving would write. */
  readonly operations: readonly JsonValue[];
  /** The model's short reason, when it gave one. */
  readonly rationale?: string;
  /** Where it will be written, for a circle proposal (the circle's name and id). Absent for a personal one, as before R-009. */
  readonly scope?: Provenance;
  /**
   * Conflicts (R-027 D14, D15), numbered from 1: what the brain holds and what the note says. Approving without a choice keeps
   * the brain's value; `{ choices: [{ conflict, use: "new" }] }` writes the note's. Absent when there are none.
   */
  readonly conflicts?: readonly ConflictView[];
  /** What kind of thing each new fact is (R-031 D16), numbered from 1 in the order of the note. Approving may change it. */
  readonly types: readonly TypeView[];
  /** Who will see each new fact (R-030 D13), numbered from 1 in the order of the note. Only for a circle whose members see only their own entries. */
  readonly audiences?: readonly AudienceView[];
  /** Each new fact's level (R-029 D5, D7), numbered from 1 in the order of the note. Only for a circle that repeats. */
  readonly editions?: readonly EditionLevelView[];
  /** The yearly editions approving starts, by label (R-029 D7, ED-AC-09). Absent when it starts none. */
  readonly newEditions?: readonly string[];
  /** The editions a fact may be given instead, oldest first (R-029 D5). Only for a circle that repeats. */
  readonly editionOptions?: readonly string[];
  /** What approving closes for everyone (R-031 D14), numbered from 1. Approving it must say what to leave open: `{ leaveOpen: [1] }`, or `[]` to close them all. Absent when it closes nothing. */
  readonly closes?: readonly ClosingView[];
  /** What the note may settle, for a person who may not close it (R-031 D15): it stays open. Absent for none. */
  readonly maySettle?: readonly { readonly title: string; readonly summary: string }[];
}

/** One open fact that approving closes, as the person sees it before approving. */
export interface ClosingView {
  readonly closing: number;
  readonly title: string;
  readonly summary: string;
  /** It closes only if the note's value is chosen in a conflict. */
  readonly onlyWithNew?: true;
}

/** One new fact's type, as a person sees it before approving. */
export interface TypeView {
  readonly fact: number;
  readonly title: string;
  readonly summary: string;
  readonly type: FactType;
  /** For a payment: the money is still to be paid. */
  readonly open?: true;
}

/** One new fact's level, as the organiser sees it before approving. */
export interface EditionLevelView {
  readonly fact: number;
  readonly title: string;
  readonly summary: string;
  /** True of every edition until changed. */
  readonly standing?: true;
  /** For a standing fact: the day or month it starts. */
  readonly from?: string;
  /** For a fact about one edition: its label. */
  readonly edition?: string;
  /** The note did not name the edition: it was worked out from when the note was made. */
  readonly assumed?: true;
}

/** Who one new fact is for, as the organiser sees it before approving. */
export interface AudienceView {
  readonly fact: number;
  readonly title: string;
  readonly summary: string;
  readonly audience: 'everyone' | 'entry' | 'organisers';
  /** For `entry`: whose. */
  readonly entry?: { readonly handle: string; readonly name: string };
  /** The note names this person and no entry has the name, so the fact is for organisers unless an entry is made. */
  readonly unknownName?: string;
  /** The fact is held back to organisers because it names these people. */
  readonly names?: readonly string[];
}

/** One conflict as a person sees it. */
export interface ConflictView {
  readonly conflict: number;
  /** `confirmed`: the brain's value was confirmed. `restates`: the note repeats an earlier value. */
  readonly kind: 'confirmed' | 'restates';
  readonly current: { readonly title: string; readonly summary: string };
  readonly proposed: { readonly title: string; readonly summary: string };
}

/** Facts found by words (R-022). */
export interface SearchView {
  readonly items: readonly FactHit[];
  readonly scope?: Provenance;
}

/** The change log since a time (R-022). */
export interface ChangesView {
  readonly items: readonly LedgerEntryView[];
  readonly nextCursor: string | null;
  /** The time asked for, in milliseconds since 1970. */
  readonly since: number;
  readonly scope?: Provenance;
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** One line of the change log, as a person is allowed to see it (R-014): no graph id, no proposal id, no user id. */
export interface LedgerEntryView {
  readonly id: string;
  readonly at: number;
  readonly action: LedgerAction;
  readonly kind: 'item' | 'category' | 'input';
  /** The id of the note or category that changed (absent for an input, whose subject is an internal proposal id). */
  readonly subject?: string;
  /** What it was called; for a removal, the removed text. */
  readonly title?: string;
  readonly summary?: string;
  /** For an input (R-017): the update as sent. */
  readonly text?: string;
  /** Who made the change, when they can still be named. */
  readonly by?: { readonly username: string; readonly displayName: string };
}

/** Where one fact came from (R-017 D15 to D19): who entered it, when, and the words, as far as the change log still holds them. */
export interface SourceView {
  /** The brain it is in, for a circle. */
  readonly scope?: Provenance;
  /** What the fact says now, or said when it was removed. */
  readonly fact: { readonly title?: string; readonly summary?: string };
  /** True when the fact is in the brain now. */
  readonly current: boolean;
  /** True when a later change removed it (it was replaced, or tidied away). */
  readonly replacedLater: boolean;
  /** True when the words as typed are still in the change log. */
  readonly recorded: boolean;
  readonly enteredBy?: { readonly username: string; readonly displayName: string };
  /** When the fact was added, in milliseconds since 1970. */
  readonly at?: number;
  /** The update as typed, when it is still kept. */
  readonly words?: string;
  /** Plain words when something is not known. */
  readonly note?: string;
  /** Present when the person asking has resolved this fact (R-025 D11): which verb and when. Only the asker's own record is ever shown. */
  readonly resolvedByYou?: { readonly verb: string; readonly at: number };
}

/** What the page is told when the words are no longer there. */
export const SOURCE_NOT_KEPT = 'The words behind this fact are not kept: it was entered before they were recorded, or the change log no longer holds them.';

/** A page of the change log of one brain, newest first. */
export interface LedgerView {
  readonly items: readonly LedgerEntryView[];
  readonly nextCursor: string | null;
  /** Whose log it is, for a circle (absent for the personal one). */
  readonly scope?: Provenance;
}

/** The three checks (R-018 D10, D11) and the horizon each one looks over. */
export const CHECKS = Object.freeze(['pulse', 'coming-up', 'long-range'] as const);
export type Check = (typeof CHECKS)[number];
export const CHECK_HORIZON: Readonly<Record<Check, Horizon>> = Object.freeze({ pulse: 'week', 'coming-up': 'month', 'long-range': 'year' });

/** The longest request accepted for a status. */
export const MAX_STATUS_REQUEST_CHARS = 500;

/** A fact behind a point: its exact reference, and its words (one line each, empty when it has none), so a screen can say which fact a button means (R-025 A6). */
export interface StatusFact {
  readonly scope: Provenance;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** What kind of thing it is, and whether it is still to be done, answered or paid (R-031 D17). */
  readonly type: FactType;
  readonly open?: true;
  /** For a payment in a circle that repeats: it is about every edition, not one, so hiding it would hide every later one too (R-031 D32). */
  readonly standing?: true;
}

/** A status as a person is allowed to see it: the short answer, where each point came from, and nothing about the plumbing. */
export interface StatusView {
  readonly headline: string;
  readonly points: ReadonlyArray<{ readonly text: string; readonly sources: readonly Provenance[]; readonly facts: ReadonlyArray<StatusFact> }>;
  /** True when nothing relevant was found (and there are no points). */
  readonly nothing: boolean;
  readonly generatedAt: number;
  readonly mode: 'demo' | 'anthropic';
  /** How many notes the model was shown, and how many it was not (too many for one request: the newest were used). */
  readonly entriesUsed: number;
  readonly entriesLeftOut: number;
  /** Facts left out because the asker has resolved them (R-025 D11); not part of `entriesLeftOut`. */
  readonly entriesResolved: number;
  /** For a check (R-028 D8): dated facts left out because their date is outside the window. Absent for a typed request. */
  readonly entriesOutsideWindow?: number;
}

/** What approving a proposal reports: which proposal, how many operations were written, and what they were. */
export interface ApprovedView {
  readonly id: string;
  readonly applied: number;
  readonly summary: ProposalSummary;
  /** Categories removed afterwards because the notes this one replaced were the only ones in them (R-014). Absent when there were none. */
  readonly tidied?: readonly { readonly id: string; readonly name?: string }[];
  /** The open facts it closed for everyone (R-031 D13). Absent when there were none. */
  readonly closed?: readonly { readonly id: string; readonly title: string; readonly summary: string }[];
}

/** A fact reference from a stored scope and id. */
const factRefOf = (scope: ResolutionScope, id: string): FactRef => Object.freeze({ scope: Object.freeze(scope.kind === 'personal' ? { kind: 'personal' as const } : { kind: 'circle' as const, circleId: scope.circleId }), id });

/** A fact as a verb names it: the scope (a circle by id) and the fact's id (R-025 D12). */
export interface FactRef {
  readonly scope: { readonly kind: 'personal' } | { readonly kind: 'circle'; readonly circleId: string };
  readonly id: string;
}

/** What a verb did (R-025 D10): `hidden` is a resolution recorded for the person only, `deleted` is the fact removed from the brain, `closed` is finished for everyone (R-031 D12). */
export interface ResolvedView {
  readonly fact: FactRef;
  readonly verb: string;
  readonly effect: VerbEffect;
  readonly result: 'hidden' | 'deleted' | 'closed';
  /** For `closed` (R-031 TY-07): false when it was closed already, so nothing changed. */
  readonly changed?: boolean;
}

/** A closed fact opened again for everyone (R-031 D25); `changed` is false when it was open already. */
export interface ReopenedView {
  readonly fact: FactRef;
  readonly changed: boolean;
}

/** A filed fact's type after a correction (R-031 D16); `changed` is false when it was that already. */
export interface TypedView {
  readonly fact: FactRef;
  readonly type: FactType;
  readonly open?: true;
  readonly changed: boolean;
}

/** One of the person's own resolutions: ids, the verb and the time, never the fact's words (R-025 VR-NFR-01). */
export interface ResolutionView {
  readonly fact: FactRef;
  readonly verb: string;
  readonly at: number;
}

export interface ResolutionsView {
  readonly items: readonly ResolutionView[];
  /** Where to continue, or `null` when this was the last page. */
  readonly next: FactRef | null;
}

export interface CaciController {
  /**
   * Asks the model how to file a note, for the person the session belongs to, in **their** graph (taken
   * from the session: there is no way to name another). Holds the answer as a pending proposal owned by
   * them. Writes nothing.
   */
  propose(token: unknown, input: { readonly text: unknown; readonly scope?: unknown; readonly timeZone?: unknown }): Promise<Result<ProposalView, CaciError>>;
  /**
   * A pending proposal, for its owner only. Anyone else (another account, an admin, a made-up id) gets exactly
   * the answer a missing proposal gets. Its owner is told when it has expired.
   */
  get(token: unknown, proposalId: unknown): Promise<Result<ProposalView, CaciError>>;
  /**
   * Writes the owner's pending proposal to their graph, once. If the write fails nothing is changed and the
   * proposal stays pending, so it can be tried again or rejected. Approving twice, or twice at once, writes once.
   */
  /**
   * Writes the owner's pending proposal. `input` may be `{ choices: [{ conflict, use }] }` for a proposal with conflicts (R-027 D15), and
   * `{ audiences: [{ fact, audience, entry? or name? }] }` to say who a new fact is for (R-030 D13): a `name` no entry has makes one, and
   * `{ types: [{ fact, type, open? }] }` to say what kind of thing it is (R-031 D16). When a change of who or of the edition means
   * that changes what the note replaces or conflicts with, nothing is written and the answer is `PREVIEW_CHANGED`: `get` gives the new one.
   */
  approve(token: unknown, proposalId: unknown, input?: unknown): Promise<Result<ApprovedView, CaciError>>;
  /**
   * A short status, in a fixed format, for **the person who asks and nobody else**, from everything they can read
   * right now: their own brain and every circle brain they belong to (any role). Free text in (`text`, 1 to 500
   * characters; optional `timeZone`, an IANA name, default UTC). Writes nothing and keeps nothing.
   */
  status(token: unknown, input: { readonly text?: unknown; readonly timeZone?: unknown; readonly scope?: unknown; readonly pulse?: unknown; readonly check?: unknown }): Promise<Result<StatusView, CaciError>>;
  /** Which model files this person's notes: `demo` (nothing leaves the machine) or `anthropic` (the note and category names go to Anthropic). Nothing else is said. */
  mode(token: unknown): Promise<Result<{ readonly mode: 'demo' | 'anthropic' }, CaciError>>;
  /** The scopes the person may use, their own brain first: where each is, their role there and whether they may capture. */
  brainScopes(token: unknown): Promise<Result<{ readonly items: readonly BrainScope[] }, CaciError>>;
  /** My Brain: counts over the person's brain and every circle brain they may read, and for each on its own. */
  mineSummary(token: unknown): Promise<Result<MineSummary, CaciError>>;
  /** My Brain: the categories of every readable scope, each tagged with where it came from, in a fixed order, a page at a time. */
  mineCategories(token: unknown, page?: PageInput): Promise<Result<MineCategoryPage, CaciError>>;
  /**
   * My Brain: the items of one category. A category in My Brain is identified by **where it is and its id**:
   * `ref` is `{ scope, id }` and nothing else, and the scope is required. The caller must be able to read that scope.
   */
  mineCategoryItems(token: unknown, ref: unknown, page?: PageInput): Promise<Result<MineCategoryItemsPage, CaciError>>;
  /** My Brain: one item, identified by `{ scope, id }`, and the categories of that scope it is filed under. */
  mineItem(token: unknown, ref: unknown): Promise<Result<MineItemDetail, CaciError>>;
  /**
   * Counts of items, categories and links in the caller's graph, or (with a `scope`, R-009) in one circle's brain
   * the caller may read, in which case the answer names the circle. Every browse call below takes the same optional
   * trailing `scope`: omitted or personal is the caller's own brain exactly as before.
   */
  summary(token: unknown, scope?: unknown): Promise<Result<GraphSummary, CaciError>>;
  /** The caller's categories by id, a page at a time (`limit` 1 to 100, default 50), each with how many items are filed under it. */
  categories(token: unknown, page?: PageInput, scope?: unknown): Promise<Result<CategoryPage, CaciError>>;
  /** The items filed under one of the caller's categories. An id that is not one of theirs is `NOT_FOUND`, whatever other graphs hold. */
  categoryItems(token: unknown, categoryId: unknown, page?: PageInput, scope?: unknown): Promise<Result<CategoryItemsPage, CaciError>>;
  /** One of the caller's items, and the categories it is filed under. */
  item(token: unknown, itemId: unknown, scope?: unknown): Promise<Result<ItemDetail, CaciError>>;
  /**
   * The change log of one brain, newest first, a page at a time: the person's own (default) or a circle they may read (R-014). It is a
   * review log of what was added, removed and updated, not a history of the notes. A stranger gets the made-up-circle answer.
   */
  ledger(token: unknown, scope?: unknown, page?: PageInput): Promise<Result<LedgerView, CaciError>>;
  /**
   * What an `individual` circle's brain says about one entry (R-030): `{ circleId, handle }`, the current facts newest first, at most 100.
   * Read through the caller's own view: for a member an entry that is not theirs has none, exactly as a made-up one.
   */
  entryFacts(token: unknown, ref: { readonly circleId: unknown; readonly handle: unknown }): Promise<Result<{ readonly items: readonly ItemView[] }, CaciError>>;
  /** The facts of one brain that share words with some text, most relevant first, with when and who entered each where the brain says (R-022). `{ text, scope?, limit? }`. */
  searchFacts(token: unknown, input: unknown): Promise<Result<SearchView, CaciError>>;
  /** The change log newer than a time, newest first, a page at a time (R-022): `{ scope?, since, limit?, cursor? }`. A pull, so nothing is pushed. */
  changes(token: unknown, input: unknown): Promise<Result<ChangesView, CaciError>>;
  /** Where one fact came from (R-017): the change log's scope and not-found rules; `ref` is `{ scope?, id }`. */
  source(token: unknown, ref: unknown): Promise<Result<SourceView, CaciError>>;
  /**
   * Applies a verb to one fact for the signed-in person (R-025): `{ scope?, id, verb }`, an exact reference, never words. The fact must be
   * in the person's own brain or a circle they may read, or the answer is the one not-found. The effect is the verb's (`clear` hides a
   * circle fact for this person only and deletes it in the person's own brain; `remove` deletes it for everyone and is the brain owner's alone). Nothing is called outside CaCi.
   */
  resolveFact(token: unknown, input: unknown): Promise<Result<ResolvedView, CaciError>>;
  /** Takes back the person's own resolution of a fact (`{ scope?, id }`); with none it changes nothing and answers the same way. */
  unresolveFact(token: unknown, input: unknown): Promise<Result<{ readonly fact: FactRef }, CaciError>>;
  /**
   * Every fact of one type the person may read (R-031 D18): `{ type, scope?, all?, timeZone?, limit?, cursor? }`, for `task`, `question`,
   * `event` or `payment`. The scope is their own brain when left out, a circle, or `mine` for everything they can read. Open ones, and events
   * not over, unless `all`. Dated first, soonest first, then the newest. It asks no model and writes nothing.
   */
  factsByType(token: unknown, input: unknown): Promise<Result<FactListView, CaciError>>;
  /** Opens a closed fact again for everyone (R-031 D25), `{ scope?, id }`: an owner or a manager, or the person in their own brain. What settled it is left alone. */
  reopenFact(token: unknown, input: unknown): Promise<Result<ReopenedView, CaciError>>;
  /**
   * Corrects the type of a filed fact for everyone (R-031 D16): `{ scope?, id, type, open? }`. For an owner or a manager of the circle, or
   * the person in their own brain: another member is refused, after the read right, so a stranger gets the made-up-circle answer. Recorded
   * in the change log as `updated`.
   */
  setFactType(token: unknown, input: unknown): Promise<Result<TypedView, CaciError>>;
  /** The vocabulary of verbs (R-025 D9): name, effect and help line of each, with its button's label if it has one (A7), for a signed-in person, so a screen can offer them. No other file's text and no one's data. */
  verbs(token: unknown): Promise<Result<{ readonly items: readonly { readonly name: string; readonly effect: VerbEffect; readonly help: string; readonly label?: string }[] }, CaciError>>;
  /** One page of the person's own resolutions (`{ limit?, after? }`), in a fixed order. Nobody else's are ever listed. */
  resolutions(token: unknown, input?: unknown): Promise<Result<ResolutionsView, CaciError>>;
  /** Discards the owner's pending proposal. Nothing is written. */
  reject(token: unknown, proposalId: unknown): Promise<Result<{ readonly id: string }, CaciError>>;
}

interface Held {
  readonly userId: string;
  readonly expiresAt: number;
  /** Fixed when the proposal is made and never changed: where approving would write (a circle scope only). */
  readonly circle?: { readonly scope: Scope; readonly graphId: string; readonly provenance: Provenance };
  /** Entries an organiser asked for while approving (R-030 D12), by handle: made in the store just before the facts that point to them are written. */
  readonly newEntries: Map<string, string>;
}

const whole = (value: number | undefined, fallback: number, name: string): number => {
  const n = value ?? fallback;
  if (!Number.isSafeInteger(n) || n < 1) throw new TypeError(`createCaciController: ${name} must be a positive whole number`);
  return n;
};

/** How a pending proposal is shown: no prompt, no raw model output, no usage, no model name, no graph id. */
export function viewOf(proposal: PendingProposal, mode: 'demo' | 'anthropic', scope?: Provenance): ProposalView {
  return Object.freeze({
    id: proposal.id,
    createdAt: proposal.createdAt,
    expiresAt: proposal.expiresAt,
    mode,
    text: proposal.text,
    summary: proposal.summary,
    // the month links (R-028 D12) and the edition links (R-029 D12) are the system's index: the person sees the date and the level instead
    operations: proposal.mutation.ops.filter((op) => !isMonthOp(op) && !isEditionOp(op) && !isTypeOp(op)) as unknown as readonly JsonValue[],
    ...(proposal.rationale === undefined ? {} : { rationale: proposal.rationale }),
    ...(scope === undefined || scope.kind === 'personal' ? {} : { scope }),
    ...(proposal.conflicts === undefined || proposal.conflicts.length === 0
      ? {}
      : { conflicts: Object.freeze(proposal.conflicts.map((c, i) => Object.freeze({ conflict: i + 1, kind: c.kind, current: Object.freeze({ title: c.current.title, summary: c.current.summary }), proposed: Object.freeze({ title: c.proposed.title, summary: c.proposed.summary }) }))) }),
    ...(proposal.closes === undefined ? {} : { closes: Object.freeze(proposal.closes.map((c, i) => Object.freeze({ closing: i + 1, title: c.title, summary: c.summary, ...(c.onlyWithNew === true ? { onlyWithNew: true as const } : {}) }))) }),
    ...(proposal.maySettle === undefined ? {} : { maySettle: Object.freeze(proposal.maySettle.map((c) => Object.freeze({ title: c.title, summary: c.summary }))) }),
    types: Object.freeze(proposal.types.map((c, i) => typeView(proposal, c, i + 1))),
    ...(proposal.audiences === undefined ? {} : { audiences: Object.freeze(proposal.audiences.map((c, i) => audienceView(proposal, c, i + 1))) }),
    ...(proposal.editions === undefined ? {} : { editions: Object.freeze(proposal.editions.map((c, i) => editionView(proposal, c, i + 1))) }),
    ...(proposal.newEditions === undefined || proposal.newEditions.length === 0 ? {} : { newEditions: proposal.newEditions }),
    ...(proposal.editionOptions === undefined ? {} : { editionOptions: proposal.editionOptions }),
  });
}

function typeView(proposal: PendingProposal, c: FactTypeChoice, fact: number): TypeView {
  const added = [...proposal.summary.facts, ...(proposal.withNew?.summary.facts ?? [])].find((f) => f.id === c.item);
  return Object.freeze({ fact, title: added?.title ?? '', summary: added?.summary ?? '', type: c.type, ...(c.open === true ? { open: true as const } : {}) });
}

function editionView(proposal: PendingProposal, c: FactEditionChoice, fact: number): EditionLevelView {
  const added = [...proposal.summary.facts, ...(proposal.withNew?.summary.facts ?? [])].find((f) => f.id === c.item);
  return Object.freeze({
    fact,
    title: added?.title ?? '',
    summary: added?.summary ?? '',
    ...(c.standing === true ? { standing: true as const, ...(c.from === undefined ? {} : { from: c.from }) } : {}),
    ...(c.edition === undefined ? {} : { edition: c.edition }),
    ...(c.assumed === true ? { assumed: true as const } : {}),
  });
}

function audienceView(proposal: PendingProposal, c: FactAudienceChoice, fact: number): AudienceView {
  // a fact that a conflict leaves out is not in the summary, but it is in the proposal as the note made it
  const added = [...proposal.summary.facts, ...(proposal.withNew?.summary.facts ?? [])].find((f) => f.id === c.item);
  return Object.freeze({
    fact,
    title: added?.title ?? '',
    summary: added?.summary ?? '',
    audience: c.audience,
    ...(c.audience === 'entry' && c.entry !== undefined ? { entry: Object.freeze({ handle: c.entry, name: c.entryName ?? c.entry }) } : {}),
    ...(c.unknownName === undefined ? {} : { unknownName: c.unknownName }),
    ...(c.names === undefined ? {} : { names: c.names }),
  });
}

/** The words of the notes some facts came from, as the change log of one scope kept them (R-017); a fact it knows no words of is left out. */
function sourceWordsIn(ledger: LedgerStore, scope: LedgerScope): (ids: readonly string[]) => Promise<ReadonlyMap<string, string>> {
  return async (ids) => {
    const found = await Promise.all(ids.map(async (id) => [id, (await ledger.sourceOf(scope, id)).input?.text] as const));
    return new Map(found.flatMap(([id, text]) => (text === undefined ? [] : [[id, text] as const])));
  };
}

/** What a person was shown would change in the brain besides the new facts: what is replaced, and what conflicts. */
const consequences = (p: PendingProposal): string => JSON.stringify([p.summary.removed.map((x) => x.id), (p.closes ?? []).map((c) => c.id), (p.maySettle ?? []).map((c) => c.id), (p.conflicts ?? []).map((c) => [c.kind, c.current.id, c.proposed.id])]);

export function createCaciController(init: CaciControllerInit): CaciController {
  const { users, capture, graphAdapter } = init;
  if (users === undefined || capture === undefined || graphAdapter === undefined) throw new TypeError('createCaciController needs users, capture and graphAdapter');
  const browser = createBrowser(graphAdapter);
  const brain = createBrain(browser, init.limits);
  const mode = init.mode ?? 'demo';
  if (mode !== 'demo' && mode !== 'anthropic') throw new TypeError('createCaciController: mode must be demo or anthropic');
  const scopes = init.scopes;
  const clock = init.clock ?? Date.now;
  const maxPending = whole(init.limits?.maxPendingPerUser, 10, 'maxPendingPerUser');
  const perHour = whole(init.limits?.proposalsPerHour, 30, 'proposalsPerHour');
  const hourly = createWindowLimiter({ max: perHour, windowMs: HOUR_MS });
  const statusPerHour = whole(init.limits?.statusPerHour, 20, 'statusPerHour');
  const statusHourly = createWindowLimiter({ max: statusPerHour, windowMs: HOUR_MS });
  const statusContext = createStatusContext(graphAdapter, init.limits?.status);
  const statusLlm = init.llm;
  const pulseText = init.pulseText ?? init.checkTexts?.pulse;
  const checkTexts: Partial<Record<Check, string>> = { ...(init.checkTexts ?? {}), ...(pulseText === undefined ? {} : { pulse: pulseText }) };
  for (const [name, text] of Object.entries(checkTexts)) {
    if (!(CHECKS as readonly string[]).includes(name)) throw new TypeError(`checkTexts has an unknown check "${name}"`);
    if (typeof text !== 'string' || text.trim() === '' || [...text].length > MAX_STATUS_REQUEST_CHARS) throw new TypeError(`the ${name} text must be 1 to ${MAX_STATUS_REQUEST_CHARS} characters of text`);
  }
  /** Accounts with a status being made right now: one at a time each. */
  const making = new Set<string>();
  /** Every pending proposal with its owner. */
  const held = new Map<string, Held>();
  /** Places kept for proposals whose model call is still running, by owner: the place is taken before the call, not after it. */
  const reserved = new Map<number, string>();
  let reservations = 0;

  /** Expired proposals and their owners, oldest first, bounded. */
  const expiredOwners = new Map<string, string>();
  const sweep = (now: number): void => {
    for (const [id, h] of [...held]) {
      if (h.expiresAt > now) continue;
      held.delete(id);
      expiredOwners.set(id, h.userId);
      if (expiredOwners.size > REMEMBER_EXPIRED) expiredOwners.delete(expiredOwners.keys().next().value as string);
    }
  };
  const pendingOf = (userId: string): number[] => [...[...held.values()].filter((h) => h.userId === userId).map((h) => h.expiresAt), ...[...reserved.values()].filter((u) => u === userId).map(() => Number.POSITIVE_INFINITY)];

  async function whoIs(token: unknown): Promise<Result<Authenticated, CaciError>> {
    const me = await users.resolve(token);
    return me.ok ? ok(me.value) : err(caciError('UNAUTHENTICATED', 'not signed in'));
  }

  const notFound = (): CaciError => caciError('NOT_FOUND', 'no such proposal');
  const expired = (): CaciError => caciError('EXPIRED', 'that proposal has expired: make it again');

  /**
   * The owner's view of a proposal id. Everyone else, and every id that is not a proposal, gets the very
   * same `NOT_FOUND`, so nobody can tell a stranger's proposal from one that does not exist.
   */
  async function owned(token: unknown, proposalId: unknown): Promise<Result<{ userId: string; id: string; held: Held }, CaciError>> {
    const me = await whoIs(token);
    if (!me.ok) return me;
    const userId = me.value.user.id;
    sweep(clock());
    if (typeof proposalId !== 'string') return err(notFound());
    const h = held.get(proposalId);
    if (h !== undefined && h.userId === userId) return ok({ userId, id: proposalId, held: h });
    if (expiredOwners.get(proposalId) === userId) return err(expired());
    return err(notFound());
  }

  /** Records what an approved write changed. Never throws and never undoes the change: a failure only calls the hook. */
  async function recordChanges(userId: string, h: Held, done: { readonly proposal: PendingProposal; readonly tidied: ReadonlyArray<{ readonly id: string; readonly name?: string }>; readonly closed: ReadonlyArray<{ readonly id: string; readonly title: string; readonly summary: string }> }): Promise<void> {
    const ledger = init.ledger;
    if (ledger === undefined) return;
    try {
      const { proposal } = done;
      const scope: LedgerScope = h.circle === undefined || h.circle.scope.kind !== 'circle' ? { kind: 'personal', userId } : { kind: 'circle', circleId: h.circle.scope.circleId };
      const textOf = (partition: 'item' | 'category', id: string): { title?: string; summary?: string } => {
        const op = proposal.mutation.ops.find((o) => o.op === 'upsertNode' && o.partition === partition && o.id === id);
        const data = (op?.op === 'upsertNode' ? op.data : undefined) as Record<string, unknown> | undefined;
        const title = partition === 'item' ? data?.title : data?.name;
        return { ...(typeof title === 'string' ? { title: capText(title, TITLE_MAX) } : {}), ...(typeof data?.summary === 'string' ? { summary: capText(data.summary, SUMMARY_MAX) } : {}) };
      };
      const at = clock();
      // Oldest first: the words as sent (R-017), then the tidy, the removals and what was created; the newest-first listing then shows the
      // new note on top and the words directly under the group of changes they caused.
      const words = proposal.note;
      const parts: Array<Omit<LedgerEntry, 'id' | 'at' | 'scope' | 'actor' | 'proposalId'>> = [
        ...([...words].length > 8000 ? [] : [{ action: 'added' as const, kind: 'input' as const, subject: proposal.id, text: words }]),
        ...done.tidied.filter((c) => !isIndexCategoryId(c.id)).map((c) => ({ action: 'removed' as const, kind: 'category' as const, subject: c.id, ...(c.name === undefined ? {} : { title: capText(c.name, TITLE_MAX) }) })),
        ...proposal.summary.removed.map((r) => ({ action: 'superseded' as const, kind: 'item' as const, subject: r.id, title: r.title, summary: r.summary })),
        ...done.closed.map((c) => ({ action: 'closed' as const, kind: 'item' as const, subject: c.id, title: c.title, summary: c.summary })),
        ...proposal.summary.updatedCategories.map((id) => ({ action: 'updated' as const, kind: 'category' as const, subject: id, ...textOf('category', id) })),
        ...proposal.summary.newCategories.map((id) => ({ action: 'added' as const, kind: 'category' as const, subject: id, ...textOf('category', id) })),
        ...proposal.summary.newItems.map((id) => ({ action: 'added' as const, kind: 'item' as const, subject: id, ...textOf('item', id) })),
      ];
      const result = await ledger.append(parts.map((p, i) => ({ id: newLedgerId(), at: at + i, scope, actor: userId, proposalId: proposal.id, ...p })));
      if (!result.ok) reportLedger();
    } catch {
      reportLedger();
    }
  }
  /** Records a corrected type (R-031 D24) as `updated`, saying what it was and is. Like every record of a change, it never undoes the change. */
  async function recordRetype(where: { readonly userId: string; readonly scope: ResolutionScope }, done: Retyped): Promise<void> {
    const ledger = init.ledger;
    if (ledger === undefined) return;
    const words = (t: Retyped['to']): string => (t.type === 'payment' ? `payment (${t.open === true ? 'to be paid' : 'already paid'})` : t.type);
    try {
      const scope: LedgerScope = where.scope.kind === 'circle' ? { kind: 'circle', circleId: where.scope.circleId } : { kind: 'personal', userId: where.userId };
      const result = await ledger.append([{ id: newLedgerId(), at: clock(), scope, actor: where.userId, proposalId: `type-${newLedgerId()}`, action: 'updated', kind: 'item', subject: done.item.id, ...(done.item.title === undefined ? {} : { title: capText(done.item.title, TITLE_MAX) }), summary: `Type changed from ${words(done.from)} to ${words(done.to)}` }]);
      if (!result.ok) reportLedger();
    } catch {
      reportLedger();
    }
  }
  /**
   * Closes a fact for everyone, or opens it again (R-031 D5, D12, D25), and records who did: true when that changed anything. Only an organiser may,
   * which is checked after the read right and before the fact is looked for, so a member learns nothing of one they may not see.
   */
  async function setClosed(where: Where & { readonly userId: string; readonly scope: ResolutionScope; readonly organiser: boolean }, id: string, to: 'closed' | 'open', word: string): Promise<Result<boolean, CaciError>> {
    if (!where.organiser) return err(caciError('FORBIDDEN', to === 'closed' ? 'only an owner or a manager can mark a fact as done for everyone' : 'only an owner or a manager can open a fact again'));
    const there = await browser.hasItem(where, id);
    if (!there.ok) return there;
    const done = there.value ? await capture.setClosed(where.graphId, id, to) : ok(null);
    if (!done.ok) return done.error.source === 'app' && done.error.error.code === 'INVALID_INPUT' ? err(caciError('INVALID_INPUT', done.error.error.message, { field: 'id' })) : done;
    if (done.value === null) return err(caciError('NOT_FOUND', 'no such fact'));
    const { item, changed } = done.value;
    if (changed && init.ledger !== undefined) {
      try {
        const scope: LedgerScope = where.scope.kind === 'circle' ? { kind: 'circle', circleId: where.scope.circleId } : { kind: 'personal', userId: where.userId };
        const result = await init.ledger.append([{ id: newLedgerId(), at: clock(), scope, actor: where.userId, proposalId: `verb-${word}-${newLedgerId()}`, action: to === 'closed' ? 'closed' : 'reopened', kind: 'item', subject: item.id, ...(item.title === undefined ? {} : { title: capText(item.title, TITLE_MAX) }), ...(item.summary === undefined ? {} : { summary: capText(item.summary, SUMMARY_MAX) }) }]);
        if (!result.ok) reportLedger();
      } catch {
        reportLedger();
      }
    }
    return ok(changed);
  }
  function reportLedger(): void {
    try {
      init.onLedgerFailure?.('the change was made but could not be recorded in the change log');
    } catch {
      // a hook must never change what happens
    }
  }

  /** Deletes one fact for a person (R-025 D10) through the capture controller's write path, then records the removal in the change log and drops everyone's resolutions of it. */
  async function deleteFact(where: { userId: string; graphId: string; scope: ResolutionScope }, id: string, verb: string): Promise<Result<boolean, CaciError>> {
    const done = await capture.remove(where.graphId, id);
    if (!done.ok) return done;
    if (done.value === null) return ok(false);
    const { item, earlier, tidied } = done.value;
    try {
      for (const fact of [item, ...earlier]) await init.resolutions?.removeFact(where.scope, fact.id);
    } catch {
      // the daily clean removes what this could not
    }
    const ledger = init.ledger;
    if (ledger !== undefined) {
      try {
        const scope: LedgerScope = where.scope.kind === 'circle' ? { kind: 'circle', circleId: where.scope.circleId } : { kind: 'personal', userId: where.userId };
        const at = clock();
        const proposalId = `verb-${verb}-${newLedgerId()}`;
        const parts: Array<Omit<LedgerEntry, 'id' | 'at' | 'scope' | 'actor' | 'proposalId'>> = [
          ...tidied.filter((c) => !isIndexCategoryId(c.id)).map((c) => ({ action: 'removed' as const, kind: 'category' as const, subject: c.id, ...(c.name === undefined ? {} : { title: capText(c.name, TITLE_MAX) }) })),
          // the fact and its earlier versions (R-027 D12), each recorded with what it said
          ...[item, ...earlier].map((f) => ({ action: 'removed' as const, kind: 'item' as const, subject: f.id, ...(f.title === undefined ? {} : { title: capText(f.title, TITLE_MAX) }), ...(f.summary === undefined ? {} : { summary: capText(f.summary, SUMMARY_MAX) }) })),
        ];
        const result = await ledger.append(parts.map((p, i) => ({ id: newLedgerId(), at: at + i, scope, actor: where.userId, proposalId, ...p })));
        if (!result.ok) reportLedger();
      } catch {
        reportLedger();
      }
    }
    return ok(true);
  }

  /** Warns once per stretch of failure that resolved facts could not be read; a good read ends the stretch. A throwing hook is ignored. */
  let resolutionsDown = false;
  function reportResolutions(unavailable: boolean): void {
    if (!unavailable) {
      resolutionsDown = false;
      return;
    }
    if (resolutionsDown) return;
    resolutionsDown = true;
    try {
      init.onResolutionFailure?.('resolved facts could not be read, so this answer may include facts you have resolved');
    } catch {
      // a hook must never change what happens
    }
  }

  const noCircle = (): CaciError => caciError('NOT_FOUND', 'no such circle');
  const storage = (): CaciError => ({ source: 'graph', error: { code: 'STORAGE_ERROR', message: 'the service could not complete the request' } as never });

  /** A scope problem in this controller's words: a malformed scope names its field. */
  const scopeProblem = (e: ScopesError): CaciError => {
    if (e.code === 'INVALID_INPUT') return caciError('INVALID_INPUT', e.message, { field: e.field === undefined || e.field === 'scope' ? 'scope' : `scope.${e.field}` });
    if (e.code === 'UNAUTHENTICATED') return caciError('UNAUTHENTICATED', 'not signed in');
    if (e.code === 'NOT_FOUND') return noCircle();
    if (e.code === 'LIMIT_REACHED') return caciError('INVALID_INPUT', e.message, { field: 'scope' });
    return storage();
  };

  /**
   * A circle proposal may only be shown or written while its owner is still allowed to capture into that circle,
   * checked now, from the store. If not, the proposal is discarded (it can never be approved) and reads as missing.
   */
  async function stillAllowed(token: unknown, id: string, h: Held): Promise<CaciError | undefined> {
    const refused = await mayFileNow(token, id, h);
    return refused === undefined || refused.source !== 'caci' || refused.error.code !== 'NOT_FOUND' || h.circle === undefined ? refused : ((await readsOnly(token, h.circle.scope)) ?? refused);
  }

  /**
   * The plain answer for a person who may read this circle's brain but not file into it because its members see only their own entries
   * (R-030 D10); `undefined` for anyone else, who gets the one not-found. An observer of a shared circle is as before.
   */
  async function readsOnly(token: unknown, scope: Scope): Promise<CaciError | undefined> {
    const r = await scopes?.resolve(token, scope, 'read');
    return r?.ok === true && !r.value.whole ? caciError('FORBIDDEN', 'only an owner or a manager can file notes in this circle') : undefined;
  }

  /** Whether the person may close a fact for everyone where this proposal goes (R-031 D5), from their role now. */
  async function mayCloseNow(token: unknown, h: Held): Promise<Result<boolean, CaciError>> {
    if (h.circle === undefined) return ok(true);
    const r = await scopes?.resolve(token, h.circle.scope, 'capture');
    // cannot tell: refuse for now, or an owner's preview would lose its closings for a moment's failure
    if (r?.ok === false && r.error.code === 'STORAGE_ERROR') return err(storage());
    return ok(r?.ok === true && isOrganiser(r.value.role));
  }

  async function mayFileNow(token: unknown, id: string, h: Held): Promise<CaciError | undefined> {
    if (h.circle === undefined) return undefined;
    const r = scopes === undefined ? undefined : await scopes.resolve(token, h.circle.scope, 'capture');
    if (r?.ok === true) return undefined;
    if (r !== undefined && !r.ok && r.error.code === 'STORAGE_ERROR') return storage(); // cannot tell: keep it, refuse for now
    capture.reject(id);
    held.delete(id);
    return notFound();
  }

  /**
   * The graph a browse call reads: the caller's own (the session says which), or one circle's brain when the
   * caller is a current member in any reading role, checked now. Everything else is the one NOT_FOUND.
   */
  async function readable(token: unknown, scope: unknown): Promise<Result<Pick<ResolvedScope, 'graphId' | 'whole' | 'reader'> & { provenance: Provenance | undefined }, CaciError>> {
    const me = await whoIs(token);
    if (!me.ok) return me;
    const parsed = parseScope(scope);
    if (!parsed.ok) return err(scopeProblem(parsed.error));
    if (parsed.value.kind === 'personal') return ok({ graphId: me.value.graphId, provenance: undefined, ...WHOLE });
    if (scopes === undefined) return err(noCircle());
    const resolved = await scopes.resolve(token, parsed.value, 'read');
    if (!resolved.ok) return err(scopeProblem(resolved.error));
    return ok({ graphId: resolved.value.graphId, provenance: resolved.value.provenance, whole: resolved.value.whole, reader: resolved.value.reader });
  }

  /** Everything the person may read, their own brain first. Without a resolver that is just their own. */
  async function readableScopes(token: unknown): Promise<Result<readonly ResolvedScope[], CaciError>> {
    if (scopes !== undefined) {
      const r = await scopes.readable(token);
      return r.ok ? ok(r.value) : err(scopeProblem(r.error));
    }
    const me = await whoIs(token);
    if (!me.ok) return me;
    return ok([Object.freeze({ userId: me.value.user.id, scope: PERSONAL, graphId: me.value.graphId, provenance: Object.freeze({ kind: 'personal' as const }), ...WHOLE })]);
  }

  /** `{ scope, id }` as My Brain names a category or an item: both required, nothing else, and the scope readable now. */
  async function located(token: unknown, ref: unknown): Promise<Result<{ where: ResolvedScope; id: unknown }, CaciError>> {
    const me = await whoIs(token);
    if (!me.ok) return me;
    if (typeof ref !== 'object' || ref === null || Array.isArray(ref)) return err(caciError('INVALID_INPUT', 'name it as { scope, id }', { field: 'ref' }));
    for (const key of Object.keys(ref)) if (key !== 'scope' && key !== 'id') return err(caciError('INVALID_INPUT', `${key} is not accepted here`, { field: key }));
    const given = (ref as { scope?: unknown; id?: unknown }).scope;
    if (given === undefined) return err(caciError('INVALID_INPUT', 'say which scope it is in', { field: 'scope' }));
    const parsed = parseScope(given);
    if (!parsed.ok) return err(scopeProblem(parsed.error));
    if (parsed.value.kind === 'personal') {
      return ok({ where: Object.freeze({ userId: me.value.user.id, scope: PERSONAL, graphId: me.value.graphId, provenance: Object.freeze({ kind: 'personal' as const }), ...WHOLE }), id: (ref as { id?: unknown }).id });
    }
    if (scopes === undefined) return err(noCircle());
    const resolved = await scopes.resolve(token, parsed.value, 'read');
    return resolved.ok ? ok({ where: resolved.value, id: (ref as { id?: unknown }).id }) : err(scopeProblem(resolved.error));
  }

  /**
   * The brain a verb operation is about: the person's own (when no scope is given, or the personal scope), or one circle they may read,
   * checked now. A stranger, a non-member and a made-up circle all get the one not-found.
   */
  async function factScope(token: unknown, given: unknown): Promise<Result<Where & { userId: string; scope: ResolutionScope; owner: boolean; organiser: boolean }, CaciError>> {
    const me = await whoIs(token);
    if (!me.ok) return me;
    const userId = me.value.user.id;
    if (given === undefined) return ok({ userId, graphId: me.value.graphId, reader: WHOLE.reader, scope: Object.freeze({ kind: 'personal' as const }), owner: true, organiser: true });
    const parsed = parseScope(given);
    if (!parsed.ok) return err(scopeProblem(parsed.error));
    if (parsed.value.kind === 'personal') return ok({ userId, graphId: me.value.graphId, reader: WHOLE.reader, scope: Object.freeze({ kind: 'personal' as const }), owner: true, organiser: true });
    if (scopes === undefined) return err(noCircle());
    const resolved = await scopes.resolve(token, parsed.value, 'read');
    if (!resolved.ok) return err(scopeProblem(resolved.error));
    return ok({ userId, graphId: resolved.value.graphId, reader: resolved.value.reader, scope: Object.freeze({ kind: 'circle' as const, circleId: parsed.value.circleId }), owner: resolved.value.role === 'owner', organiser: isOrganiser(resolved.value.role) });
  }

  /** A browse result with the circle it came from (nothing is added for the personal brain). */
  const tag = <T extends object>(value: T, provenance: Provenance | undefined): T => (provenance === undefined ? value : Object.freeze({ ...value, scope: provenance }));

  /**
   * Changes who the new facts of a held proposal are for (R-030 D13), as the organiser says, and makes its preview again. `undefined` when it
   * may now be approved. If that changes what the note replaces or what it conflicts with, the person has not seen it yet: nothing is
   * written, and the answer is `PREVIEW_CHANGED` with the new preview held in place of the old one.
   */
  /** An organiser's levels for some new facts (R-029 D5): checked and applied by the capture controller, which writes nothing. */
  async function changeEditions(id: string, changes: readonly EditionInput[]): Promise<CaciError | undefined> {
    const before = capture.get(id);
    if (before === undefined) return expired();
    const facts = before.editions;
    const wrong = (message: string): CaciError => caciError('INVALID_INPUT', message, { field: 'editions' });
    if (facts === undefined) return wrong('this circle does not repeat, so its facts have no edition');
    const next = [];
    for (const c of changes) {
      const item = facts[c.fact - 1]?.item;
      if (item === undefined) return wrong(`fact must be a number from 1 to ${facts.length}`);
      next.push('standing' in c ? { item, standing: true as const, ...(c.from === undefined ? {} : { from: c.from }) } : { item, edition: c.edition });
    }
    const after = await capture.reviseEditions(id, next);
    if (!after.ok) return gone(after.error) ?? (after.error.source === 'app' && after.error.error.code === 'INVALID_INPUT' ? wrong(after.error.error.message) : after.error);
    return consequences(before) === consequences(after.value) ? undefined : caciError('PREVIEW_CHANGED', 'that changes what this note replaces or conflicts with: read the preview again, then approve');
  }

  /** A person's types for some new facts (R-031 D16): applied by the capture controller, which writes nothing. Making one open, or not, can change what the note closes. */
  async function changeTypes(id: string, changes: readonly TypeInput[]): Promise<CaciError | undefined> {
    const before = capture.get(id);
    if (before === undefined) return expired();
    const facts = before.types;
    const wrong = (message: string): CaciError => caciError('INVALID_INPUT', message, { field: 'types' });
    const next: FactTypeChoice[] = [];
    for (const c of changes) {
      const item = facts[c.fact - 1]?.item;
      if (item === undefined) return wrong(`fact must be a number from 1 to ${facts.length}`);
      next.push({ item, type: c.type, ...(c.open === true ? { open: true as const } : {}) });
    }
    const after = await capture.reviseTypes(id, next);
    if (!after.ok) return gone(after.error) ?? after.error;
    return consequences(before) === consequences(after.value) ? undefined : caciError('PREVIEW_CHANGED', 'that changes what this note replaces or closes: read the preview again, then approve');
  }

  async function changeAudiences(id: string, h: Held, changes: readonly AudienceInput[]): Promise<CaciError | undefined> {
    const before = capture.get(id);
    if (before === undefined) return expired();
    const facts = before.audiences;
    const circleId = h.circle?.scope.kind === 'circle' ? h.circle.scope.circleId : undefined;
    const wrong = (message: string): CaciError => caciError('INVALID_INPUT', message, { field: 'audiences' });
    if (facts === undefined || circleId === undefined) return wrong('everyone who can read this brain sees every fact in it');
    if (init.entries === undefined) return storage();
    const next: FactAudienceChoice[] = [];
    const made = new Map<string, string>(); // asked for in this call, kept only if all of it is good
    for (const c of changes) {
      const item = facts[c.fact - 1]?.item;
      if (item === undefined) return wrong(`fact must be a number from 1 to ${facts.length}`);
      if (c.audience !== 'entry') {
        next.push({ item, audience: c.audience });
        continue;
      }
      try {
        if (c.entry !== undefined) {
          const entry = isEntryHandle(c.entry) ? await init.entries.get(circleId, c.entry) : undefined;
          const asked = entry ?? (h.newEntries.has(c.entry) ? { handle: c.entry, name: h.newEntries.get(c.entry) as string } : undefined);
          if (asked === undefined) return wrong('no such entry in this circle');
          next.push({ item, audience: 'entry', entry: asked.handle, entryName: asked.name });
          continue;
        }
        const name = parseEntryName(c.name);
        if (!name.ok) return wrong(name.error.message);
        const there = await init.entries.findByName(circleId, name.value);
        const asked = [...h.newEntries, ...made].find(([, n]) => entryNameKey(n) === entryNameKey(name.value));
        const handle = there?.handle ?? asked?.[0] ?? newEntryHandle();
        if (there === undefined && asked === undefined) made.set(handle, name.value);
        next.push({ item, audience: 'entry', entry: handle, entryName: there?.name ?? asked?.[1] ?? name.value });
      } catch {
        return storage();
      }
    }
    const after = await capture.revise(id, next);
    if (!after.ok) return gone(after.error) ?? after.error;
    for (const [handle, name] of made) h.newEntries.set(handle, name);
    return consequences(before) === consequences(after.value) ? undefined : caciError('PREVIEW_CHANGED', 'that changes what this note replaces or conflicts with: read the preview again, then approve');
  }

  /**
   * Makes the new entries that the facts of a proposal point to, before the facts are written. Doing it again, after a write that failed,
   * makes none twice. If someone else made an entry with the name meanwhile, the facts are pointed at theirs and the preview made again.
   */
  async function makeEntries(id: string, h: Held): Promise<CaciError | undefined> {
    const circleId = h.circle?.scope.kind === 'circle' ? h.circle.scope.circleId : undefined;
    const audiences = capture.get(id)?.audiences ?? [];
    const wanted = [...h.newEntries].filter(([handle]) => audiences.some((a) => a.entry === handle));
    if (wanted.length === 0 || circleId === undefined || init.entries === undefined) return undefined;
    try {
      for (const [handle, name] of wanted) {
        const result = await init.entries.create({ circleId, handle, name, createdAt: clock() });
        if (result.ok) continue;
        if (result.error.code === 'LIMIT_REACHED') return caciError('LIMIT_REACHED', result.error.message);
        if (result.error.code !== 'CONFLICT') return storage();
        const holder = await init.entries.findByName(circleId, name);
        if (holder?.handle === handle) continue; // made by an earlier attempt
        if (holder === undefined) return storage();
        h.newEntries.delete(handle);
        const moved = await capture.revise(id, audiences.filter((a) => a.entry === handle).map((a) => ({ item: a.item, audience: 'entry' as const, entry: holder.handle, entryName: holder.name })));
        if (!moved.ok) return gone(moved.error) ?? moved.error;
        return caciError('PREVIEW_CHANGED', 'someone else has just made an entry with that name: read the preview again, then approve');
      }
      return undefined;
    } catch {
      return storage();
    }
  }

  /** The capture controller's own refusals for a proposal that is gone, in this controller's words. */
  const gone = (error: ControllerError): CaciError | undefined => {
    if (error.source !== 'app') return undefined;
    if (error.error.code === 'PROPOSAL_NOT_FOUND') return notFound();
    if (error.error.code === 'PROPOSAL_EXPIRED') return expired();
    if (error.error.code === 'PREVIEW_CHANGED') return caciError('PREVIEW_CHANGED', error.error.message);
    return undefined;
  };

  async function ledgerView(token: unknown, scope?: unknown, page?: PageInput): Promise<Result<LedgerView, CaciError>> {
      const me = await whoIs(token);
      if (!me.ok) return me;
      const store = init.ledger;
      if (store === undefined) return err(caciError('NOT_FOUND', 'the change log is not available'));
      const parsed = parseScope(scope);
      if (!parsed.ok) return err(scopeProblem(parsed.error));
      let which: LedgerScope;
      let provenance: Provenance | undefined;
      if (parsed.value.kind === 'personal') which = { kind: 'personal', userId: me.value.user.id };
      else {
        if (scopes === undefined) return err(noCircle());
        const resolved = await scopes.resolve(token, parsed.value, 'read');
        if (!resolved.ok) return err(scopeProblem(resolved.error));
        if (!resolved.value.whole) return err(noCircle()); // the words of a note can name several people, so the log is for organisers (R-030 D17)
        which = { kind: 'circle', circleId: parsed.value.circleId };
        provenance = resolved.value.provenance;
      }
      const paged = pageOf(page);
      if (!paged.ok) return paged;
      let listed;
      try {
        listed = await store.list(which, paged.value);
      } catch (cause) {
        if (cause instanceof RangeError) return err(caciError('INVALID_INPUT', 'cursor is not one this service gave for this request', { field: 'cursor' }));
        return err(storage());
      }
      const names = new Map<string, { username: string; displayName: string } | undefined>();
      const who = async (id: string) => {
        if (!names.has(id)) {
          try {
            const u = await init.directory?.get(id);
            names.set(id, u === undefined ? undefined : { username: u.username, displayName: u.displayName });
          } catch {
            names.set(id, undefined);
          }
        }
        return names.get(id);
      };
      const items: LedgerEntryView[] = [];
      for (const e of listed.items) {
        const by = await who(e.actor);
        items.push(Object.freeze({ id: e.id, at: e.at, action: e.action, kind: e.kind, ...(e.kind === 'input' ? {} : { subject: e.subject }), ...(e.title === undefined ? {} : { title: e.title }), ...(e.summary === undefined ? {} : { summary: e.summary }), ...(e.text === undefined ? {} : { text: e.text }), ...(by === undefined ? {} : { by: Object.freeze(by) }) }));
      }
      return ok(Object.freeze({ items: Object.freeze(items), nextCursor: listed.nextCursor, ...(provenance === undefined ? {} : { scope: provenance }) }));
    
  }

  /** The facts of one brain that share words with some text (R-022): most relevant first, with when and who where the brain says. */
  async function searchFactsOf(token: unknown, input: unknown): Promise<Result<SearchView, CaciError>> {
    const me = await whoIs(token);
    if (!me.ok) return me;
    if (typeof input !== 'object' || input === null || Array.isArray(input)) return err(caciError('INVALID_INPUT', 'name what to look for as { text }', { field: 'text' }));
    for (const key of Object.keys(input)) if (key !== 'text' && key !== 'scope' && key !== 'limit') return err(caciError('INVALID_INPUT', `${key.slice(0, 40)} is not accepted here`, { field: key }));
    const { text, scope, limit } = input as { text?: unknown; scope?: unknown; limit?: unknown };
    if (typeof text !== 'string' || text.trim() === '') return err(caciError('INVALID_INPUT', 'text must be some words to look for', { field: 'text' }));
    if ([...text].length > MAX_STATUS_REQUEST_CHARS) return err(caciError('INVALID_INPUT', `text is over the limit of ${MAX_STATUS_REQUEST_CHARS} characters`, { field: 'text' }));
    if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_RESULTS)) return err(caciError('INVALID_INPUT', `limit must be a whole number from 1 to ${MAX_SEARCH_RESULTS}`, { field: 'limit' }));
    const where = await readable(token, scope);
    if (!where.ok) return where;
    const found = await searchFacts(where.value.reader(graphAdapter), where.value.graphId, text, limit ?? DEFAULT_SEARCH_RESULTS, init.directory);
    if (!found.ok) return err(found.error);
    return ok(Object.freeze({ items: found.value, ...(where.value.provenance === undefined ? {} : { scope: where.value.provenance }) }));
  }

  /** The change log newer than a time (R-022): a pull for an agent. The change log's own scope rules, newest first, a page at a time. */
  async function changesOf(token: unknown, input: unknown): Promise<Result<ChangesView, CaciError>> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) return err(caciError('INVALID_INPUT', 'name the time as { since }', { field: 'since' }));
    for (const key of Object.keys(input)) if (!['scope', 'since', 'limit', 'cursor'].includes(key)) return err(caciError('INVALID_INPUT', `${key.slice(0, 40)} is not accepted here`, { field: key }));
    const { scope, since, limit, cursor } = input as { scope?: unknown; since?: unknown; limit?: unknown; cursor?: unknown };
    const sinceMs = typeof since === 'number' ? since : typeof since === 'string' && ISO_TIME.test(since) ? Date.parse(since) : Number.NaN;
    if (!Number.isSafeInteger(sinceMs) || sinceMs < 0) return err(caciError('INVALID_INPUT', 'since must be a time: milliseconds since 1970 or an ISO 8601 date and time', { field: 'since' }));
    const page = await ledgerView(token, scope, { ...(limit === undefined ? {} : { limit }), ...(cursor === undefined ? {} : { cursor }) } as PageInput);
    if (!page.ok) return page;
    const recent = page.value.items.filter((e) => e.at > sinceMs);
    const reachedOlder = recent.length < page.value.items.length; // newest first: once an old entry appears, nothing after it is newer
    return ok(Object.freeze({ items: Object.freeze(recent), nextCursor: reachedOlder ? null : page.value.nextCursor, since: sinceMs, ...(page.value.scope === undefined ? {} : { scope: page.value.scope }) }));
  }

  return {
    async status(token, input) {
      const me = await whoIs(token);
      if (!me.ok) return me;
      if (statusLlm === undefined) return err(caciError('NOT_FOUND', 'status updates are not available'));
      const userId = me.value.user.id;
      if (typeof input !== 'object' || input === null || Array.isArray(input)) return err(caciError('INVALID_INPUT', 'send { text }', { field: 'text' }));
      for (const key of Object.keys(input)) if (key !== 'text' && key !== 'timeZone' && key !== 'scope' && key !== 'pulse' && key !== 'check') return err(caciError('INVALID_INPUT', `${key} is not accepted here`, { field: key }));
      // a pulse (R-016 D21) is the predefined text for one circle: no text may come with it, the server supplies it
      const pulse = input.pulse;
      if (pulse !== undefined && typeof pulse !== 'boolean') return err(caciError('INVALID_INPUT', 'pulse must be true or false', { field: 'pulse' }));
      // a check (R-018 D11) is one of three predefined texts, each over its own horizon; the person may not send words with it
      const check = input.check;
      if (check !== undefined && !(typeof check === 'string' && (CHECKS as readonly string[]).includes(check))) return err(caciError('INVALID_INPUT', `check must be one of ${CHECKS.join(', ')}`, { field: 'check' }));
      if (check !== undefined && pulse !== undefined) return err(caciError('INVALID_INPUT', 'send a check or pulse, not both', { field: 'check' }));
      if (check !== undefined && input.text !== undefined) return err(caciError('INVALID_INPUT', 'a check takes no text', { field: 'text' }));
      if (pulse === true) {
        if (pulseText === undefined) return err(caciError('NOT_FOUND', 'pulse is not available'));
        if (input.text !== undefined) return err(caciError('INVALID_INPUT', 'a pulse takes no text', { field: 'text' }));
        if (input.scope === undefined) return err(caciError('INVALID_INPUT', 'a pulse needs a circle scope', { field: 'scope' }));
      }
      if (check !== undefined && checkTexts[check as Check] === undefined) return err(caciError('NOT_FOUND', `the ${check} check is not available`));
      const horizon: Horizon | undefined = check !== undefined ? CHECK_HORIZON[check as Check] : pulse === true ? 'week' : undefined;
      const asked = check !== undefined ? checkTexts[check as Check] : pulse === true ? pulseText : input.text;
      if (typeof asked !== 'string') return err(caciError('INVALID_INPUT', 'text must be text', { field: 'text' }));
      const text = asked.trim();
      if (text === '') return err(caciError('INVALID_INPUT', 'text must not be empty', { field: 'text' }));
      if ([...text].length > MAX_STATUS_REQUEST_CHARS) return err(caciError('INVALID_INPUT', `text is over the limit of ${MAX_STATUS_REQUEST_CHARS} characters`, { field: 'text' }));
      if (input.timeZone !== undefined && !isTimeZone(input.timeZone)) return err(caciError('INVALID_INPUT', 'timeZone must be a time zone name such as "Europe/London" or "UTC"', { field: 'timeZone' }));
      const timeZone = input.timeZone === undefined ? 'UTC' : (input.timeZone as string);

      // an optional scope narrows the context to one brain (R-016 D20): resolved now with the read right, so a stranger or a made-up
      // circle gets the one NOT_FOUND before anything is counted, read or asked
      let only: ResolvedScope | undefined;
      if (input.scope !== undefined) {
        const parsed = parseScope(input.scope);
        if (!parsed.ok) return err(scopeProblem(parsed.error));
        if (pulse === true && parsed.value.kind !== 'circle') return err(caciError('INVALID_INPUT', 'a pulse needs a circle scope', { field: 'scope' }));
        if (scopes === undefined) {
          if (parsed.value.kind !== 'personal') return err(noCircle());
          only = Object.freeze({ userId, scope: PERSONAL, graphId: me.value.graphId, provenance: Object.freeze({ kind: 'personal' as const }), ...WHOLE });
        } else {
          const resolved = await scopes.resolve(token, parsed.value, 'read');
          if (!resolved.ok) return err(scopeProblem(resolved.error));
          only = resolved.value;
        }
      }

      // one at a time per account, and an hourly limit: both are checked before anything is read or any model is asked, and a refusal is not counted
      if (making.has(userId)) return err(caciError('THROTTLED', 'a status for you is already being made: wait for it', { retryAfterMs: 5000 }));
      const wait = statusHourly.check(userId, clock());
      if (!wait.allowed) return err(caciError('THROTTLED', `you have asked for the most statuses allowed in an hour (${statusPerHour})`, { retryAfterMs: wait.retryAfterMs }));
      making.add(userId);
      try {
        const all = only === undefined ? await readableScopes(token) : ok([only] as readonly ResolvedScope[]);
        if (!all.ok) return all;
        const lookup: ResolvedLookup | undefined = init.resolutions === undefined ? undefined : async (r, ids) => new Set((await (init.resolutions as ResolutionStore).listFor(userId, r.scope.kind === 'personal' ? { kind: 'personal' } : { kind: 'circle', circleId: r.scope.circleId }, ids)).map((x) => x.factId));
        // a request in the person's own words is answered from the facts found for it (R-027 D18); a check reads the facts of its
        // window through the months, then the newest undated ones (R-028 D8, D9)
        let window: CheckWindow | undefined;
        if (horizon !== undefined) {
          const w = horizonWindow(clock(), timeZone, horizon);
          if (!w.ok) return err({ source: 'llm' as const, error: w.error });
          window = { fromDay: w.value.fromDay, toDay: w.value.toDay };
        }
        // R-029 D12: which scopes repeat, and the edition a request is about when it names none; one that cannot be read is answered as before
        const unsure = new Set<ResolvedScope>(); // whether it repeats could not be read
        const editions = await Promise.all(
          all.value.map(async (r) => {
            if (r.scope.kind !== 'circle' || init.editions === undefined) return undefined;
            const filing = await init.editions.filing(r.scope.circleId, clock(), timeZone).catch(() => (unsure.add(r), undefined));
            return filing === undefined ? undefined : ({ current: filing.current, repeats: filing.repeats, today: localDay(clock(), timeZone) } satisfies ScopeEdition);
          }),
        );
        const context = await statusContext.read(all.value, clock(), lookup, check === undefined && pulse !== true ? text : undefined, window, editions);
        if (!context.ok) return context;
        reportResolutions(context.value.resolutionsUnavailable);
        statusHourly.record(userId, clock()); // the model is about to be asked
        // metering (R-024): a typed request is `status`, a predefined one is a check; a circle scope is the circle's, anything else the person's
        const call = init.usage?.begin({ userId, capability: check !== undefined || pulse === true ? (init.checkCapability ?? 'check') : 'status', scope: only?.provenance.kind === 'circle' ? { kind: 'circle', circleId: only.provenance.circleId } : { kind: 'personal' } });
        let answered;
        try {
          // R-029 D11: each readable brain that repeats, and the editions the request is about, stated to the model
          const repeating: StatusEdition[] = all.value.flatMap((r, i) => {
            const e = editions[i];
            return e === undefined || e.repeats === undefined ? [] : [{ where: whereOf(r.provenance), repeats: e.repeats, asked: askedEditions(e, check === undefined && pulse !== true ? text : undefined) }];
          });
          answered = await statusLlm.status({ text, entries: context.value.entries, timeZone, ...(horizon === undefined ? {} : { horizon }), ...(repeating.length === 0 ? {} : { editions: repeating }), ...(context.value.open.length === 0 ? {} : { open: context.value.open }) }, call === undefined ? undefined : { trace: call.trace });
        } finally {
          await call?.done();
        }
        if (!answered.ok) return err({ source: 'llm' as const, error: answered.error });
        const provenance = context.value.provenance;
        const repeats = new Set(all.value.flatMap((r, i) => (r.scope.kind === 'circle' && (editions[i] !== undefined || unsure.has(r)) ? [r.scope.circleId] : [])));
        const points = answered.value.points.map((p) => {
          const seen = new Set<string>();
          const sources: Provenance[] = [];
          const factSeen = new Set<string>();
          const facts: StatusFact[] = [];
          for (const ref of p.refs) {
            const where = provenance[ref - 1];
            const factId = context.value.ids[ref - 1];
            if (where === undefined || factId === undefined) continue;
            const factKey = JSON.stringify([where.kind === 'personal' ? '' : where.circleId, factId]);
            if (!factSeen.has(factKey) && facts.length < 5) {
              factSeen.add(factKey);
              const kind = context.value.kinds[ref - 1] as FactKind;
              facts.push(Object.freeze({ scope: Object.freeze(where.kind === 'personal' ? { kind: 'personal' as const } : { kind: 'circle' as const, circleId: where.circleId, circleName: where.circleName }), id: factId, title: context.value.words[ref - 1]?.title ?? '', summary: context.value.words[ref - 1]?.summary ?? '', type: kind.type, ...(kind.open === true ? { open: true as const } : {}), ...(kind.closed === true ? { closed: true as const } : {}), ...(where.kind === 'circle' && isStandingPayment(kind, repeats.has(where.circleId)) ? { standing: true as const } : {}) }));
            }
            const key = where.kind === 'personal' ? 'personal' : `circle:${where.circleId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            sources.push(Object.freeze(where.kind === 'personal' ? { kind: 'personal' as const } : { kind: 'circle' as const, circleId: where.circleId, circleName: where.circleName }));
          }
          return Object.freeze({ text: p.text, sources: Object.freeze(sources), facts: Object.freeze(facts) });
        });
        return ok(
          Object.freeze({
            headline: answered.value.headline,
            points: Object.freeze(points),
            nothing: answered.value.nothing,
            generatedAt: clock(),
            mode,
            entriesUsed: context.value.entries.length,
            entriesLeftOut: context.value.entriesLeftOut,
            entriesResolved: context.value.entriesResolved,
            ...(window === undefined ? {} : { entriesOutsideWindow: context.value.entriesOutsideWindow }),
          }),
        );
      } finally {
        making.delete(userId);
      }
    },

    async mode(token) {
      const me = await whoIs(token);
      return me.ok ? ok(Object.freeze({ mode })) : me;
    },

    async mineCategoryItems(token, ref, page) {
      const at = await located(token, ref);
      return at.ok ? brain.categoryItems(at.value.where.userId, at.value.where, at.value.id, page) : at;
    },

    async mineItem(token, ref) {
      const at = await located(token, ref);
      return at.ok ? brain.item(at.value.where, at.value.id) : at;
    },

    async brainScopes(token) {
      const all = await readableScopes(token);
      return all.ok ? ok(Object.freeze({ items: brain.scopes(all.value) })) : all;
    },

    async mineSummary(token) {
      const all = await readableScopes(token);
      return all.ok ? brain.summary(all.value) : all;
    },

    async mineCategories(token, page) {
      const all = await readableScopes(token);
      return all.ok ? brain.categories((all.value[0] as ResolvedScope).userId, all.value, page) : all;
    },

    async summary(token, scope) {
      const where = await readable(token, scope);
      if (!where.ok) return where;
      const r = await browser.summary(where.value);
      return r.ok ? ok(tag(r.value, where.value.provenance)) : r;
    },

    async categories(token, page, scope) {
      const where = await readable(token, scope);
      if (!where.ok) return where;
      const r = await browser.categories(where.value, page);
      return r.ok ? ok(tag(r.value, where.value.provenance)) : r;
    },

    async categoryItems(token, categoryId, page, scope) {
      const where = await readable(token, scope);
      if (!where.ok) return where;
      const r = await browser.categoryItems(where.value, categoryId, page);
      return r.ok ? ok(tag(r.value, where.value.provenance)) : r;
    },

    async item(token, itemId, scope) {
      const where = await readable(token, scope);
      if (!where.ok) return where;
      const r = await browser.item(where.value, itemId);
      return r.ok ? ok(tag(r.value, where.value.provenance)) : r;
    },

    async entryFacts(token, ref) {
      const where = await readable(token, { kind: 'circle', circleId: ref?.circleId });
      if (!where.ok) return where.error.source === 'caci' && where.error.error.code === 'INVALID_INPUT' ? err(noCircle()) : where;
      if (!isEntryHandle(ref.handle)) return ok(Object.freeze({ items: Object.freeze([]) }));
      const r = await browser.entryFacts(where.value, ref.handle);
      return r.ok ? ok(Object.freeze({ items: r.value })) : r;
    },

    async get(token, proposalId) {
      const mine = await owned(token, proposalId);
      if (!mine.ok) return mine;
      const refused = await stillAllowed(token, mine.value.id, mine.value.held);
      if (refused !== undefined) return err(refused);
      const proposal = capture.get(mine.value.id);
      if (proposal === undefined) {
        held.delete(mine.value.id);
        return err(expired());
      }
      return ok(viewOf(proposal, mode, mine.value.held.circle?.provenance));
    },

    ledger: ledgerView,

    searchFacts: (token, input) => searchFactsOf(token, input),

    changes: (token, input) => changesOf(token, input),

    async resolveFact(token, input) {
      const me = await whoIs(token);
      if (!me.ok) return me;
      const { verbs, resolutions } = init;
      if (verbs === undefined || resolutions === undefined) return err(caciError('NOT_FOUND', 'verbs are not available'));
      const read = readResolveInput(input, true);
      if (!read.ok) return read;
      const verb = verbs.get(read.value.verb as string);
      if (verb === undefined) return err(caciError('INVALID_INPUT', `no such verb: the verbs are ${verbs.list.map((v) => v.name).join(', ')}`, { field: 'verb' }));
      const where = await factScope(token, read.value.scope);
      if (!where.ok) return where;
      // only the owner of a brain may delete a fact for everyone (R-025 D5): checked after the read right, so a stranger still gets not-found
      if (verb.effect === 'remove' && !where.value.owner) return err(caciError('FORBIDDEN', 'only the owner of this brain can remove a fact for everyone'));
      if (verb.effect === 'close') {
        const done = await setClosed(where.value, read.value.id, 'closed', verb.name);
        return done.ok ? ok(Object.freeze({ fact: factRefOf(where.value.scope, read.value.id), verb: verb.name, effect: verb.effect, result: 'closed' as const, changed: done.value })) : done;
      }
      const there = await browser.hasItem(where.value, read.value.id);
      if (!there.ok) return there;
      if (!there.value) return err(caciError('NOT_FOUND', 'no such fact'));
      const fact = factRefOf(where.value.scope, read.value.id);
      if (verb.effect === 'clear' && where.value.scope.kind === 'circle') {
        const set = await resolutions.set({ userId: where.value.userId, scope: where.value.scope, factId: read.value.id, verb: verb.name, at: clock() });
        if (!set.ok) return err(set.error.code === 'LIMIT_REACHED' ? caciError('LIMIT_REACHED', 'you have resolved the most facts allowed: take one back first') : set.error.code === 'INVALID_INPUT' ? caciError('INVALID_INPUT', 'that fact cannot be resolved', { field: 'id' }) : storage());
        return ok(Object.freeze({ fact, verb: verb.name, effect: verb.effect, result: 'hidden' as const }));
      }
      // `clear` in your own brain, and `remove` for an owner: the fact is deleted (a circle fact's resolutions go with it)
      const removed = await deleteFact(where.value, read.value.id, verb.name);
      if (!removed.ok) return removed;
      if (!removed.value) return err(caciError('NOT_FOUND', 'no such fact'));
      return ok(Object.freeze({ fact, verb: verb.name, effect: verb.effect, result: 'deleted' as const }));
    },

    async reopenFact(token, input) {
      const me = await whoIs(token);
      if (!me.ok) return me;
      const read = readResolveInput(input, false);
      if (!read.ok) return read;
      const where = await factScope(token, read.value.scope);
      if (!where.ok) return where;
      const done = await setClosed(where.value, read.value.id, 'open', 'reopen');
      return done.ok ? ok(Object.freeze({ fact: factRefOf(where.value.scope, read.value.id), changed: done.value })) : done;
    },

    async factsByType(token, input) {
      const me = await whoIs(token);
      if (!me.ok) return me;
      const read = readFactListInput(input);
      if (!read.ok) return read;
      const userId = me.value.user.id;
      const given = (input as { readonly scope?: unknown }).scope;
      let over: readonly ResolvedScope[];
      if (given === 'mine') {
        const all = await readableScopes(token);
        if (!all.ok) return all;
        over = all.value;
      } else {
        const parsed = given === undefined ? ok(PERSONAL) : parseScope(given);
        if (!parsed.ok) return err(scopeProblem(parsed.error));
        if (parsed.value.kind === 'personal') over = [{ userId, scope: PERSONAL, graphId: me.value.graphId, provenance: Object.freeze({ kind: 'personal' as const }), ...WHOLE }];
        else {
          if (scopes === undefined) return err(noCircle());
          const resolved = await scopes.resolve(token, parsed.value, 'read');
          if (!resolved.ok) return err(scopeProblem(resolved.error));
          over = [resolved.value];
        }
      }
      const { resolutions } = init;
      const hidden: HiddenLookup | undefined = resolutions === undefined ? undefined : async (r, ids) => {
        try {
          return new Set((await resolutions.listFor(userId, r.scope.kind === 'personal' ? { kind: 'personal' } : { kind: 'circle', circleId: r.scope.circleId }, ids)).map((x) => x.factId));
        } catch {
          return new Set(); // the list is still complete: it only cannot say which the person has hidden
        }
      };
      // R-031 D32: which circles repeat; one that cannot be read counts as one that does, so nothing is offered that would hide too much
      const repeats: RepeatsLookup | undefined = init.editions === undefined ? undefined : async (r) => {
        if (r.scope.kind !== 'circle') return false;
        return (init.editions as NonNullable<typeof init.editions>).filing(r.scope.circleId, clock(), read.value.timeZone).then((f) => f !== undefined, () => true);
      };
      return listFacts(graphAdapter, userId, over, read.value, clock(), hidden, repeats);
    },

    async setFactType(token, input) {
      const me = await whoIs(token);
      if (!me.ok) return me;
      const read = readTypeInput(input);
      if (!read.ok) return read;
      const where = await factScope(token, read.value.scope);
      if (!where.ok) return where;
      // for everyone, so the organisers' call (R-031 D5, D16): after the read right, and before the fact is looked for, so a member learns nothing of one they may not see
      if (!where.value.organiser) return err(caciError('FORBIDDEN', 'only an owner or a manager can change what kind of thing a fact is'));
      const there = await browser.hasItem(where.value, read.value.id);
      if (!there.ok) return there;
      const { type, open } = read.value;
      const done = there.value ? await capture.retype(where.value.graphId, read.value.id, { type, ...(open === true ? { open } : {}) }) : ok(null);
      if (!done.ok) return done;
      if (done.value === null) return err(caciError('NOT_FOUND', 'no such fact'));
      if (done.value.changed) await recordRetype(where.value, done.value);
      return ok(Object.freeze({ fact: factRefOf(where.value.scope, read.value.id), type, ...(open === true ? { open } : {}), changed: done.value.changed }));
    },

    async verbs(token) {
      const me = await whoIs(token);
      if (!me.ok) return me;
      if (init.verbs === undefined || init.resolutions === undefined) return err(caciError('NOT_FOUND', 'verbs are not available'));
      return ok(Object.freeze({ items: Object.freeze(init.verbs.list.map((v) => Object.freeze({ name: v.name, effect: v.effect, help: v.help, ...(v.label === undefined ? {} : { label: v.label }), ...(v.for === undefined ? {} : { for: v.for }) }))) }));
    },

    async unresolveFact(token, input) {
      const me = await whoIs(token);
      if (!me.ok) return me;
      if (init.verbs === undefined || init.resolutions === undefined) return err(caciError('NOT_FOUND', 'verbs are not available'));
      const read = readResolveInput(input, false);
      if (!read.ok) return read;
      const where = await factScope(token, read.value.scope);
      if (!where.ok) return where;
      try {
        await init.resolutions.remove(where.value.userId, where.value.scope, read.value.id);
      } catch (cause) {
        if (cause instanceof RangeError) return err(caciError('INVALID_INPUT', 'id must be the fact\'s id', { field: 'id' }));
        return err(storage());
      }
      return ok(Object.freeze({ fact: factRefOf(where.value.scope, read.value.id) }));
    },

    async resolutions(token, input) {
      const me = await whoIs(token);
      if (!me.ok) return me;
      if (init.verbs === undefined || init.resolutions === undefined) return err(caciError('NOT_FOUND', 'verbs are not available'));
      const page = readResolutionsPage(input);
      if (!page.ok) return page;
      try {
        const listed = await init.resolutions.list(me.value.user.id, { limit: page.value.limit, ...(page.value.after === undefined ? {} : { after: { scope: page.value.after.scope, factId: page.value.after.id } }) });
        const items = listed.items.map((r) => Object.freeze({ fact: factRefOf(r.scope, r.factId), verb: r.verb, at: r.at }));
        return ok(Object.freeze({ items: Object.freeze(items), next: listed.hasMore && items.length > 0 ? (items[items.length - 1] as ResolutionView).fact : null }));
      } catch {
        return err(storage());
      }
    },

    async source(token, ref) {
      const me = await whoIs(token);
      if (!me.ok) return me;
      const store = init.ledger;
      if (store === undefined) return err(caciError('NOT_FOUND', 'the change log is not available'));
      if (typeof ref !== 'object' || ref === null || Array.isArray(ref)) return err(caciError('INVALID_INPUT', 'name the fact as { scope, id }', { field: 'id' }));
      for (const key of Object.keys(ref)) if (key !== 'scope' && key !== 'id') return err(caciError('INVALID_INPUT', `${key} is not accepted here`, { field: key }));
      const given = (ref as { scope?: unknown; id?: unknown }).scope;
      const id = (ref as { id?: unknown }).id;
      const parsed = parseScope(given);
      if (!parsed.ok) return err(scopeProblem(parsed.error));
      let which: LedgerScope;
      let where: Where & { readonly provenance: Provenance | undefined };
      if (parsed.value.kind === 'personal') {
        which = { kind: 'personal', userId: me.value.user.id };
        where = { graphId: me.value.graphId, reader: WHOLE.reader, provenance: undefined };
      } else {
        if (scopes === undefined) return err(noCircle());
        const resolved = await scopes.resolve(token, parsed.value, 'read');
        if (!resolved.ok) return err(scopeProblem(resolved.error));
        if (!resolved.value.whole) return err(noCircle()); // the words of a note can name several people, so the log is for organisers (R-030 D17)
        which = { kind: 'circle', circleId: parsed.value.circleId };
        where = resolved.value;
      }
      if (typeof id !== 'string' || id === '' || [...id].length > 256) return err(caciError('INVALID_INPUT', 'id must be text of 1 to 256 characters', { field: 'id' }));
      let found;
      let current;
      try {
        found = await store.sourceOf(which, id);
        current = await browser.item(where, id);
      } catch {
        return err(storage());
      }
      if (!current.ok && !(current.error.source === 'caci' && current.error.error.code === 'NOT_FOUND')) return current;
      const there = current.ok;
      // a fact that is neither in the brain nor remembered by the log is not found, as in browse
      if (!there && found.added === undefined && found.removed === undefined) return err(caciError('NOT_FOUND', 'no such item'));
      const data = there ? current.value.item.data : undefined;
      const title = there ? (typeof data?.['title'] === 'string' ? data['title'] : undefined) : (found.removed?.title ?? undefined);
      const summary = there ? (typeof data?.['summary'] === 'string' ? data['summary'] : undefined) : (found.removed?.summary ?? undefined);
      let by: { username: string; displayName: string } | undefined;
      if (found.added !== undefined) {
        try {
          const u = await init.directory?.get(found.added.actor);
          if (u !== undefined) by = { username: u.username, displayName: u.displayName };
        } catch {
          by = undefined;
        }
      }
      const recorded = found.input?.text !== undefined;
      let mine;
      try {
        mine = await init.resolutions?.get(me.value.user.id, which.kind === 'personal' ? { kind: 'personal' } : { kind: 'circle', circleId: which.circleId }, id);
      } catch {
        mine = undefined;
      }
      return ok(
        Object.freeze({
          ...(where.provenance === undefined ? {} : { scope: where.provenance }),
          ...(mine === undefined ? {} : { resolvedByYou: Object.freeze({ verb: mine.verb, at: mine.at }) }),
          fact: Object.freeze({ ...(title === undefined ? {} : { title }), ...(summary === undefined ? {} : { summary }) }),
          // a superseded fact (R-027) is still in the brain, as an earlier version: not current, and replaced later even when the
          // log that said so has been purged
          current: there && isCurrentFact(data),
          replacedLater: found.removed !== undefined || (there && !isCurrentFact(data)),
          recorded,
          ...(by === undefined ? {} : { enteredBy: Object.freeze(by) }),
          ...(found.added === undefined ? {} : { at: found.added.at }),
          ...(recorded ? { words: found.input?.text as string } : { note: SOURCE_NOT_KEPT }),
        }),
      );
    },

    async approve(token, proposalId, input) {
      const mine = await owned(token, proposalId);
      if (!mine.ok) return mine;
      const given = readApproval(input);
      if (!given.ok) return given;
      const refused = await stillAllowed(token, mine.value.id, mine.value.held);
      if (refused !== undefined) return err(refused);
      // R-031 D14: nothing is closed unseen. A page that shows what a note closes says what to leave open, if only `[]`; one loaded before it could does not
      if (given.value.leaveOpen === undefined && (capture.get(mine.value.id)?.closes ?? []).length > 0) return err(caciError('INVALID_INPUT', 'this note would close something you have not been shown: reload the page and send it again', { field: 'leaveOpen' }));
      const leaveOpen = given.value.leaveOpen ?? [];
      // the types first (R-031 D16): if a change below makes the preview another one, it already shows them
      if (given.value.types.length > 0) {
        const changed = await changeTypes(mine.value.id, given.value.types);
        if (changed !== undefined) return err(changed);
      }
      if (given.value.audiences.length > 0) {
        const changed = await changeAudiences(mine.value.id, mine.value.held, given.value.audiences);
        if (changed !== undefined) return err(changed);
      }
      if (given.value.editions.length > 0) {
        const changed = await changeEditions(mine.value.id, given.value.editions);
        if (changed !== undefined) return err(changed);
      }
      // R-029 D15: a date for an edition this approval starts, a real day in its year; checked before anything is written
      const starting = capture.get(mine.value.id)?.newEditions ?? [];
      const dates = new Map<string, string>();
      for (const n of given.value.newEditions ?? []) {
        if (!starting.includes(n.edition)) return err(caciError('INVALID_INPUT', starting.length === 0 ? 'approving this note starts no edition' : `approving this note starts only the ${starting.join(' and ')} edition`, { field: 'newEditions' }));
        if (n.date !== undefined) {
          if (!isDay(n.date) || n.date.slice(0, 4) !== n.edition) return err(caciError('INVALID_INPUT', `the date of the ${n.edition} edition must be a day in ${n.edition}, like "${n.edition}-06-04"`, { field: 'newEditions' }));
          dates.set(n.edition, n.date);
        }
      }
      // everything that can be refused is refused before an entry is made
      const badOpen = capture.checkChoices(mine.value.id, [], leaveOpen);
      if (badOpen !== undefined) return err(caciError('INVALID_INPUT', badOpen.message, { field: 'leaveOpen' }));
      const problem = capture.checkChoices(mine.value.id, given.value.choices);
      if (problem !== undefined) return err(caciError('INVALID_INPUT', problem.message, { field: 'choices' }));
      // R-031 TY-03, TY-05: the role read again, and what it closes looked at again; the write itself looks once more, under the lock
      const may = await mayCloseNow(token, mine.value.held);
      if (!may.ok) return may;
      const checked = await capture.recheckClosings(mine.value.id, may.value, leaveOpen);
      // one that is gone or out of time is left to the approval below, which can tell which
      if (!checked.ok && !(checked.error.source === 'app' && checked.error.error.code === 'PROPOSAL_NOT_FOUND')) return err(gone(checked.error) ?? checked.error);
      const entriesFailed = await makeEntries(mine.value.id, mine.value.held);
      if (entriesFailed !== undefined) return err(entriesFailed);
      // R-029 D7, ED-AC-09: an edition the note starts is made only now, before its facts; making it again on a retry changes nothing
      const starts = capture.get(mine.value.id)?.newEditions ?? [];
      const circleId = (mine.value.held.circle?.provenance as { circleId?: string } | undefined)?.circleId;
      if (starts.length > 0) {
        if (init.editions === undefined || circleId === undefined) return err(storage());
        try {
          for (const label of starts) await init.editions.start(circleId, label, dates.get(label));
        } catch {
          return err(storage());
        }
      }
      const done = await capture.approve(mine.value.id, given.value.choices, leaveOpen);
      if (!done.ok && done.error.source === 'app' && done.error.error.code === 'INVALID_INPUT') return err(caciError('INVALID_INPUT', done.error.error.message, { field: 'choices' }));
      if (done.ok) {
        held.delete(mine.value.id);
        await recordChanges(mine.value.userId, mine.value.held, done.value);
        return ok(Object.freeze({ id: mine.value.id, applied: done.value.written.applied, summary: done.value.proposal.summary, ...(done.value.tidied.length === 0 ? {} : { tidied: done.value.tidied }), ...(done.value.closed.length === 0 ? {} : { closed: Object.freeze(done.value.closed.map((c) => Object.freeze({ id: c.id, title: c.title, summary: c.summary }))) }) }));
      }
      const reason = gone(done.error);
      if (reason !== undefined) {
        if (reason.source !== 'caci' || reason.error.code !== 'PREVIEW_CHANGED') held.delete(mine.value.id); // its new preview is still waiting
        return err(reason);
      }
      return done; // a failed write: the proposal is still pending, and is still counted
    },

    async reject(token, proposalId) {
      const mine = await owned(token, proposalId);
      if (!mine.ok) return mine;
      const done = capture.reject(mine.value.id);
      if (done.ok) {
        held.delete(mine.value.id);
        return ok(Object.freeze({ id: mine.value.id }));
      }
      const reason = gone(done.error);
      if (reason !== undefined) held.delete(mine.value.id);
      return err(reason ?? done.error);
    },

    async propose(token, input) {
      const me = await whoIs(token);
      if (!me.ok) return me;
      const userId = me.value.user.id;

      for (const key of Object.keys(input ?? {})) {
        if (key !== 'text' && key !== 'scope' && key !== 'timeZone') return err(caciError('INVALID_INPUT', `${key} is not accepted here`, { field: key }));
      }
      // R-028 D5: the person's zone gives the note's own date to the model; default UTC
      if (input?.timeZone !== undefined && !isTimeZone(input.timeZone)) return err(caciError('INVALID_INPUT', 'timeZone must be a time zone name such as "Europe/London" or "UTC"', { field: 'timeZone' }));
      const text = input?.text;
      if (typeof text !== 'string') return err(caciError('INVALID_INPUT', 'text must be text', { field: 'text' }));
      if (text.trim() === '') return err(caciError('INVALID_INPUT', 'text must not be empty', { field: 'text' }));
      if (text.length > MAX_NOTE_CHARS) return err(caciError('INVALID_INPUT', `text is over the limit of ${MAX_NOTE_CHARS} characters`, { field: 'text' }));

      const parsed = parseScope(input?.scope);
      if (!parsed.ok) return err(scopeProblem(parsed.error));
      // where the note will be written is decided here, once, and bound to the proposal: a circle needs a current member who may capture
      let graphId = me.value.graphId;
      let circle: Held['circle'];
      let people: FilingPeople | undefined;
      let edition: EditionFiling | undefined;
      let mayClose = true; // R-031 D5: in a circle only an owner or a manager closes a fact for everyone
      let reader: ResolvedScope['reader'] | undefined; // what this person may read of a circle (R-031 D23)
      // whose change log holds the words of the notes, when this person may read them: as for `source` (R-030 D17)
      let log: LedgerScope | undefined = { kind: 'personal', userId };
      if (parsed.value.kind === 'circle') {
        if (scopes === undefined) return err(noCircle());
        const resolved = await scopes.resolve(token, parsed.value, 'capture');
        if (!resolved.ok) return err((resolved.error.code === 'NOT_FOUND' ? await readsOnly(token, parsed.value) : undefined) ?? scopeProblem(resolved.error));
        graphId = resolved.value.graphId;
        reader = resolved.value.reader;
        mayClose = isOrganiser(resolved.value.role);
        circle = Object.freeze({ scope: resolved.value.scope, graphId, provenance: resolved.value.provenance });
        log = resolved.value.whole ? { kind: 'circle', circleId: parsed.value.circleId } : undefined;
        if (resolved.value.visibility !== 'shared') {
          // read before the model is asked: without the names nothing could be checked, so nothing is filed (R-030 D8)
          if (init.people === undefined) return err(storage());
          try {
            people = await init.people(parsed.value.circleId);
          } catch {
            return err(storage());
          }
        }
        // R-029 D7: how the circle repeats and this note's edition, worked out from now in the person's zone; read before the model is asked
        if (init.editions !== undefined) {
          try {
            edition = await init.editions.filing(parsed.value.circleId, clock(), typeof input.timeZone === 'string' ? input.timeZone : 'UTC');
          } catch {
            return err(storage());
          }
        }
      }

      const now = clock();
      sweep(now);
      const mine = pendingOf(userId);
      if (mine.length >= maxPending) {
        const soonest = Math.min(...mine);
        return err(caciError('TOO_MANY_PENDING', `you already have ${maxPending} proposals waiting: approve or reject one first`, Number.isFinite(soonest) ? { retryAfterMs: Math.max(1, soonest - now) } : {}));
      }
      const wait = hourly.check(userId, now);
      if (!wait.allowed) return err(caciError('THROTTLED', `you have made the most proposals allowed in an hour (${perHour})`, { retryAfterMs: wait.retryAfterMs }));

      // from here the model will be asked: count it, and keep a place before the first await so that simultaneous requests cannot slip past the limit
      hourly.record(userId, now);
      const reservation = ++reservations;
      reserved.set(reservation, userId);
      const usageScope: UsageScope = circle === undefined ? { kind: 'personal' } : { kind: 'circle', circleId: (circle.provenance as { circleId: string }).circleId };
      const call = init.usage?.begin({ userId, capability: 'categorise', scope: usageScope });
      const proposeOptions = { ...(circle === undefined ? {} : { stamp: { contributedBy: userId } }), ...(people === undefined ? {} : { people }), ...(reader === undefined ? {} : { reader }), ...(mayClose ? {} : { mayClose }), ...(call === undefined ? {} : { categorise: { trace: call.trace } }), ...(typeof input.timeZone === 'string' ? { timeZone: input.timeZone } : {}), ...(edition === undefined ? {} : { edition }), ...(init.sourceWords !== true || init.ledger === undefined || log === undefined ? {} : { wordsOf: sourceWordsIn(init.ledger, log) }) };
      try {
        let made;
        try {
          made = await capture.propose(graphId, { kind: 'text', text }, Object.keys(proposeOptions).length === 0 ? undefined : proposeOptions);
        } finally {
          await call?.done();
        }
        reserved.delete(reservation);
        if (!made.ok) return made;
        held.set(made.value.id, { userId, expiresAt: made.value.expiresAt, ...(circle === undefined ? {} : { circle }), newEntries: new Map() });
        return ok(viewOf(made.value, mode, circle?.provenance));
      } catch (cause) {
        reserved.delete(reservation);
        throw cause;
      }
    },
  };
}
