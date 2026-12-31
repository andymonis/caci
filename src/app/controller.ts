import { err, ok, parseMutation, query, write, type GraphError, type GraphOptions, type JsonValue, type Mutation, type Result, type StorageAdapter, type WriteOutput } from '../graph_store/index.js';
import { canBeClosed, FACT_TYPES, isOpenFact, factEditionProblems, factTypeOf, isClosedFact, isDay, isFactType, type FactType, isIndexCategoryId, isTimeZone, localDay, type CategoriseOptions, type Llm, type LlmError, type OpenFact } from '../llm/index.js';
import { closingsOf, closingWrites, describeClosings, markHeldBack, replacerOf, replacingCloses, type Closing } from './closings.js';
import { readCandidatesAndHistory, openCandidate, readOpenFacts, wordsOf, type Candidate, type CandidateOptions, type EarlierFact, type OpenCandidate } from './candidates.js';
import { audienceKey, chooseAudiences, describeAudiences, takeFor, withAudiences, type FactAudienceChoice, type FilingPeople } from './audience.js';
import { describeConflicts, findConflicts, keepCurrent, proposedFacts } from './conflicts.js';
import { appError, type AppError } from './errors.js';
import { createItemIdGenerator, type ItemIdGenerator } from './ids.js';
import { normaliseInput, type Normalisers } from './normalise.js';
import { createPendingStore, type NewProposal, type PendingProposal } from './pending.js';
import { readCategories, readExisting } from './read-graph.js';
import { describeSummary, summarise } from './summary.js';
import { withMonthLinks } from './month-links.js';
import { isCurrentFact } from './fact-state.js';
import { closeOps, reopenOps, retypeOps, typesOf, withTypeLinks, withTypes, type FactTypeChoice } from './type-links.js';
import { describeEditions, editionOptions, editionsToStart, levelKey, sameLevel, takeEditions, withEditions, type EditionFiling, type FactEditionChoice } from './editions.js';

/** Errors keep the type of the component that produced them; `source` says which. */
export type ControllerError =
  | { readonly source: 'app'; readonly error: AppError }
  | { readonly source: 'graph'; readonly error: GraphError }
  | { readonly source: 'llm'; readonly error: LlmError };

export interface ControllerInit {
  readonly adapter: StorageAdapter;
  readonly llm: Llm;
  /** Makes the id of each note's item. Default: time-ordered ids like `note-...`. */
  readonly ids?: ItemIdGenerator;
  /** Makes the id of each proposal. Default: `prop-...`. */
  readonly proposalIds?: ItemIdGenerator;
  /** How picture and voice inputs become text. Text needs none. */
  readonly normalisers?: Normalisers;
  readonly graphOptions?: GraphOptions;
  /** The clock in milliseconds, for tests. */
  readonly now?: () => number;
  /** How long a proposal can wait for approval. Default 15 minutes. */
  readonly ttlMs?: number;
  /** Most proposals held at once. Default 100. */
  readonly maxPending?: number;
  /** Most categories shown to the model. Default 500. */
  readonly maxCategories?: number;
  /**
   * How existing notes that a new note might replace are found and offered to the model (R-014): `false` switches replacing off
   * (the service does this when the controls' `maxReplaces` is 0), an object tunes the search. Default: on, with the defaults.
   */
  readonly candidates?: CandidateOptions | false;
  /** Told, with a fixed sentence and no note text or ids, when something that must not fail an approval did (for example the tidy). Never throws into the caller. */
  readonly onWarning?: (message: string) => void;
}

export interface ProposeOptions {
  /** Passed on to `categorise` (model, tier, time limit, cancellation, limits). */
  readonly categorise?: CategoriseOptions;
  /**
   * Who is adding this note, to be recorded on the item it creates (`contributedBy`, and `contributedAt` from the
   * controller's clock). Set by trusted code after the model has answered; whatever the model put under those two
   * names, on any node, is removed first, so the model cannot set, replace or forge them.
   */
  readonly stamp?: { readonly contributedBy: string };
  /**
   * Given for a brain whose members see only their own entries (R-030): who takes part, so that each fact can be marked with who it is for.
   * The names are used here only and never sent to the model. Left out, no fact is marked and nothing is different.
   */
  readonly people?: FilingPeople;
  /** The person's time zone (an IANA name the caller has checked), for today's date in the prompt (R-028 D5). Default UTC. */
  readonly timeZone?: string;
  /**
   * Given for a brain that repeats (R-029): how, and this note's edition, so that each new fact is marked standing or with its
   * edition and linked to its index category. Left out, no fact is marked and nothing is different.
   */
  readonly edition?: EditionFiling;
  /**
   * Gives the words of the notes these existing facts came from (R-015, T-455), by fact id, so the model can judge what a correction
   * leaves alone. The caller answers only for a person who may read them. A fact it leaves out, or all of them when it fails, is
   * offered without words, as when this is left out.
   */
  readonly wordsOf?: (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  /** What the person filing may read (R-031 D21, D23): the open facts shown to the model are read through it. Left out, all of the brain. */
  readonly reader?: (adapter: StorageAdapter) => StorageAdapter;
  /** False for a person who may not close a fact for everyone (R-031 D5, D15): what the note settles is said, and left open. Default true. */
  readonly mayClose?: boolean;
}

/** What a successful approval returns. */
export interface Approved {
  /** The proposal that was applied; it is no longer held. */
  readonly proposal: PendingProposal;
  /** What `write` reported. */
  readonly written: WriteOutput;
  /** Categories removed afterwards because the notes this one replaced were the only ones in them (R-014 D9). Empty for none. */
  readonly tidied: readonly TidiedCategory[];
  /** The open facts it closed for everyone (R-031 D13). Empty for none. */
  readonly closed: readonly Closing[];
}

/** A category that was removed because it was left with no notes. */
export interface TidiedCategory {
  readonly id: string;
  readonly name?: string;
}

/** Today in the zone (R-028 D5), from the year 2000 on (a test clock in 1970 sends none, so its prompts are as before). */
function todayOf(ms: number, timeZone = 'UTC'): { today?: string } {
  const day = localDay(ms, timeZone);
  return isDay(day) && day >= '2000-01-01' ? { today: day } : {};
}

export interface Controller {
  /**
   * Asks the model how to file a note in a graph and holds the answer as a pending proposal.
   * Reads the graph; **writes nothing**.
   */
  propose(graphId: string, input: unknown, options?: ProposeOptions): Promise<Result<PendingProposal, ControllerError>>;
  /**
   * Applies a pending proposal with `write()`, once. The proposal is taken out before the write
   * starts, so a second (or simultaneous) approval finds nothing and writes nothing. If the write
   * fails nothing is changed (a mutation is all-or-nothing) and the proposal is put back, with its
   * original expiry, so it can be tried again or rejected. The preview was computed when the proposal
   * was made; the graph may have changed since, and the write is what decides.
   */
  /**
   * Writes a pending proposal. With conflicts (R-027 D15) the default keeps the current facts; `choices` may pick the note's new
   * value for any of them, by number from 1. A bad choice is `INVALID_INPUT` and leaves the proposal pending. What it closes (R-031 D13)
   * goes in the same write, but for the `leaveOpen` ones, by number from 1. When one of those has changed since the preview, nothing is
   * written and the answer is `PREVIEW_CHANGED`, with a new preview held in its place (TY-03).
   */
  approve(proposalId: string, choices?: readonly ConflictChoice[], leaveOpen?: readonly number[]): Promise<Result<Approved, ControllerError>>;
  /** What `approve` would refuse about these choices, without taking or writing anything; `undefined` when they are acceptable. */
  checkChoices(proposalId: string, choices: readonly ConflictChoice[], leaveOpen?: readonly number[]): AppError | undefined;
  /**
   * Checks what a pending proposal would close again, before it is approved: whether the person may still close (`mayClose`, R-031 D5, TY-05)
   * and whether any of it has changed. If so its preview is made again and the answer is `PREVIEW_CHANGED`. **Writes nothing.**
   */
  recheckClosings(proposalId: string, mayClose: boolean, leaveOpen?: readonly number[]): Promise<Result<PendingProposal, ControllerError>>;
  /**
   * Changes who some new facts of a pending proposal are for (R-030 D13) and makes its preview again, from what the model answered before:
   * what is replaced and what conflicts depends on it. The proposal keeps its id and its expiry. **Writes nothing** and asks no model.
   */
  revise(proposalId: string, audiences: readonly FactAudienceChoice[]): Promise<Result<PendingProposal, ControllerError>>;
  /**
   * Changes the level of some new facts of a pending proposal (R-029 D5, D7): standing (perhaps `from` a day or month) or an edition,
   * in this brain's form. A yearly edition must be one the brain has or one this proposal starts already. Makes the preview again, as
   * `revise` does: the editions it starts follow the facts. **Writes nothing** and asks no model.
   */
  reviseEditions(proposalId: string, editions: readonly FactEditionChoice[]): Promise<Result<PendingProposal, ControllerError>>;
  /**
   * Changes the type of some new facts of a pending proposal (R-031 D16), from the fixed list, `open` for a payment still to be paid. Makes
   * the preview again, as `revise` does, so the index follows the type. **Writes nothing** and asks no model.
   */
  reviseTypes(proposalId: string, types: readonly FactTypeChoice[]): Promise<Result<PendingProposal, ControllerError>>;
  /** Discards a pending proposal without writing anything. */
  reject(proposalId: string): Result<PendingProposal, ControllerError>;
  /** A held proposal, unless it is unknown or has expired. */
  get(proposalId: string): PendingProposal | undefined;
  /**
   * Deletes one fact (an item) from a graph on a person's say-so, not a model's (R-025 D10): the item and its links go in one write, then
   * categories it leaves empty are tidied as for a replacement. `null` when there is no such item. A failed write changes nothing.
   */
  remove(graphId: string, itemId: string): Promise<Result<Removed | null, ControllerError>>;
  /**
   * Gives one filed fact another type on a person's say-so (R-031 D16): its data and its index links in one write. `null` when there is no
   * such current fact (an earlier version is history). `changed` is false, and nothing is written, when it is that already.
   */
  retype(graphId: string, itemId: string, to: { readonly type: FactType; readonly open?: true }): Promise<Result<Retyped | null, ControllerError>>;
  /**
   * Closes one filed fact, or opens it again (`open`), on a person's say-so (R-031 D12, D25): its state and the open index in one write.
   * `null` when there is no such current fact; `INVALID_INPUT` for a kind that has no such state (a note, an event, money already paid).
   * `changed` is false, and nothing is written, when it is that already.
   */
  setClosed(graphId: string, itemId: string, to: 'closed' | 'open'): Promise<Result<Closed | null, ControllerError>>;
}

/** A fact that was asked to be closed or opened again: what it says, and whether that changed anything. */
export interface Closed {
  readonly item: RemovedFact;
  readonly changed: boolean;
}

/** A fact whose type was asked to change: what it was, and what it is now. */
export interface Retyped {
  readonly item: RemovedFact;
  readonly changed: boolean;
  readonly from: { readonly type: FactType; readonly open?: true };
  readonly to: { readonly type: FactType; readonly open?: true };
}

/** A person's choice for one conflict of a proposal (R-027 D15): `new` writes the note's value, `current` keeps the brain's. */
export interface ConflictChoice {
  readonly conflict: number;
  readonly use: 'new' | 'current';
}

/** A fact as it was when it was deleted: its id, and its title and summary for the change log. */
export interface RemovedFact {
  readonly id: string;
  readonly title?: string;
  readonly summary?: string;
}

/**
 * What `remove` deleted: the fact, its earlier versions (R-027 D12: the facts it superseded, and theirs), and the categories
 * tidied away.
 */
export interface Removed {
  readonly item: RemovedFact;
  readonly earlier: readonly RemovedFact[];
  readonly tidied: readonly TidiedCategory[];
}

/** At most this many earlier versions are deleted with a fact; a thread longer than this is cut (it would be very unusual). */
const MAX_THREAD = 200;

export const DEFAULT_CONTROLLER_OPTIONS = Object.freeze({ ttlMs: 15 * 60_000, maxPending: 100, maxCategories: 500 });

/** Categories read to rank for a note, and how many of the best-matching ones are read for candidates (R-027 D19). */
const CATEGORY_READ = 5000;
const MATCHED_CATEGORIES = 8;

const app = (error: AppError): Result<never, ControllerError> => err({ source: 'app', error });
const graph = (error: GraphError): Result<never, ControllerError> => err({ source: 'graph', error });
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

/** What the model answered, with what the controller found, before any of it is marked, replaced or dated. */
interface Draft extends Pick<NewProposal, 'id' | 'graphId' | 'itemId' | 'note' | 'rationale' | 'usage' | 'model' | 'attempts' | 'context'> {
  readonly asserted: boolean;
  readonly mutation: Mutation;
  readonly replaced: readonly Candidate[];
  /** Whether the person may close a fact for everyone (R-031 D5). */
  readonly mayClose: boolean;
  /** The open facts the model says this note settles (R-031 D13), as they were when it was asked. */
  readonly settles: readonly OpenCandidate[];
  readonly candidates: readonly Candidate[];
  readonly history: readonly EarlierFact[];
  /** How the brain repeats (R-029), when it does. */
  readonly edition?: EditionFiling;
  /** The yearly editions the note itself would start (R-029 D7): a person may move a fact to one of these, or one the brain has. */
  readonly offered?: readonly string[];
}

/** An open fact as the model is shown it: 40 of these stay well inside the prompt's limit. */
const OPEN_TEXT_CHARS = 200;
function openShown(f: OpenCandidate): OpenFact {
  const edition = f.level?.startsWith('edition:') === true ? f.level.slice('edition:'.length) : undefined;
  return { text: [...(f.summary || f.title)].slice(0, OPEN_TEXT_CHARS).join(''), type: f.type, ...(edition === undefined ? {} : { edition }) };
}

/** The ids of the items and categories a mutation touches, each once. */
function touched(mutation: Mutation): { items: string[]; categories: string[] } {
  const items = new Set<string>();
  const categories = new Set<string>();
  for (const op of mutation.ops) {
    if (op.op === 'upsertNode') (op.partition === 'item' ? items : categories).add(op.id);
    else if (op.op === 'link') {
      items.add(op.item);
      categories.add(op.category);
    }
  }
  return { items: [...items], categories: [...categories] };
}

/**
 * Builds the controller that connects input, the model and the graph. A missing adapter or model
 * component, or a bad setting, is a coding mistake and throws a `TypeError`; every call afterwards
 * returns a result.
 */
export function createController(init: ControllerInit): Controller {
  if (typeof init !== 'object' || init === null) throw new TypeError('createController: expected { adapter, llm }');
  if (typeof init.adapter?.transaction !== 'function') throw new TypeError('createController: `adapter` must be a StorageAdapter');
  if (typeof init.llm?.categorise !== 'function') throw new TypeError('createController: `llm` must come from createLlm()');
  const settings = { ...DEFAULT_CONTROLLER_OPTIONS, ...init };
  for (const key of ['ttlMs', 'maxPending', 'maxCategories'] as const) {
    if (!positive(settings[key])) throw new TypeError(`createController: ${key} must be a positive whole number`);
  }
  const now = init.now ?? Date.now;
  const itemIds = init.ids ?? createItemIdGenerator({ now });
  const proposalIds = init.proposalIds ?? createItemIdGenerator({ now, prefix: 'prop' });
  const store = createPendingStore({ now, ttlMs: settings.ttlMs, maxPending: settings.maxPending });
  const { adapter, llm, graphOptions } = init;
  /**
   * Runs one change of a brain at a time (R-031 TY-03): a change that reads a fact and then writes it must not have another between the two.
   * This process is the only one that writes the graphs, so its own order is enough.
   */
  const tails = new Map<string, Promise<unknown>>();
  function alone<T>(graphId: string, run: () => Promise<T>): Promise<T> {
    const mine = (tails.get(graphId) ?? Promise.resolve()).then(run);
    const tail = mine.then(() => undefined, () => undefined);
    tails.set(graphId, tail);
    void tail.then(() => {
      if (tails.get(graphId) === tail) tails.delete(graphId);
    });
    return mine;
  }
  /** What each held proposal was made from, for as long as the proposal itself is held. */
  const drafts = new WeakMap<PendingProposal, Draft>();
  const candidateOptions = init.candidates === false ? undefined : (init.candidates ?? {});

  /** The mutation with the two contribution fields removed from every upsert and then set on every item (fact) this proposal creates. */
  function stamped(mutation: Mutation, contributedBy: string, at: number): Mutation {
    const ops = mutation.ops.map((op) => {
      if (op.op !== 'upsertNode') return op;
      const data = { ...((op.data ?? {}) as Record<string, JsonValue>) };
      delete data.contributedBy;
      delete data.contributedAt;
      return { ...op, data: op.partition === 'item' ? { ...data, contributedBy, contributedAt: at } : data } as typeof op;
    });
    return { ...mutation, ops } as Mutation;
  }

  /**
   * The preview of a draft: the facts marked with who they are for, what they replace, their months and the conflicts. It depends only on
   * the draft, the audiences and the graph, so it can be made again when a person changes who a fact is for, without asking the model.
   */
  async function assemble(draft: Draft, audiences: readonly FactAudienceChoice[] | undefined, editions: readonly FactEditionChoice[] | undefined, types?: readonly FactTypeChoice[]): Promise<Result<NewProposal, ControllerError>> {
    const { graphId, asserted, candidates, history } = draft;
    const typed = types === undefined ? draft.mutation : withTypes(draft.mutation, types);
    let mutation = audiences === undefined ? typed : withAudiences(typed, audiences);
    // R-029 D5, D12: each new fact's level is written into it, with a link to its index category, by this code in the same write
    if (editions !== undefined) {
      const checked = parseMutation(withEditions(mutation, editions), graphOptions);
      if (!checked.ok) return graph(checked.error);
      mutation = checked.value;
    }
    const starts = editions === undefined || draft.edition === undefined ? [] : editionsToStart(editions, draft.edition);
    // The model named numbers; the ids come from what the controller found, and the changes to them are built here, never by
    // the model (the guard has already checked that each number is one of those shown, and that none is repeated). Since R-027
    // (D9) a replaced fact is kept, marked superseded, in the same atomic write: by the new fact with its key, else the first.
    // With audiences (R-030 D11) a fact replaces only one for the same people; the rest stay as they are, and the preview says so.
    const newFacts = mutation.ops.filter((op): op is Extract<typeof op, { op: 'upsertNode' }> => op.op === 'upsertNode' && op.partition === 'item');
    // In a brain that repeats (R-029 D8) a fact replaces only one at its own level: standing with standing, an edition with the same one.
    const forPeople = (c: Candidate) => newFacts.filter((f) => audienceKey(f.data) === c.audience);
    const forSame = (c: Candidate) => forPeople(c).filter((f) => sameLevel(c.level, levelKey(f.data)));
    // R-031 D15: an open fact replaced by one that is not open is closed, not made history, so it can be left open and opened again
    const settling = draft.replaced.filter((c) => replacingCloses(c, forSame(c)));
    const replaced = draft.replaced.filter((c) => forSame(c).length > 0 && !settling.includes(c));
    // a fact both settled and replaced by an open one stays open through that one (TY-06)
    const settled = closingsOf([...draft.settles.filter((c) => !replaced.some((r) => r.id === c.id)), ...settling], newFacts);
    const keptApart = draft.replaced.filter((c) => forPeople(c).length === 0);
    const keptLevel = draft.replaced.filter((c) => forPeople(c).length > 0 && forSame(c).length === 0);
    if (replaced.length > 0) {
      const at = now();
      const supersede = replaced.map((c) => ({
        op: 'upsertNode' as const,
        partition: 'item' as const,
        id: c.id,
        mode: 'merge' as const,
        data: { state: 'superseded', supersededBy: (replacerOf(c, forSame(c)) as { id: string }).id, supersededAt: at },
      }));
      const checked = parseMutation({ ...mutation, ops: [...mutation.ops, ...supersede] }, graphOptions);
      if (!checked.ok) return graph(checked.error);
      mutation = checked.value;
    }
    // R-028 D7: each dated fact is linked to its months, and each fact to the index of its type (R-031 D21), by this code, in the same write; the conflict versions below keep or
    // drop those links with their fact
    if (mutation.ops.some((op) => op.op === 'upsertNode' && op.partition === 'item')) {
      const dated = withTypeLinks(withMonthLinks(mutation), replaced.filter((c) => c.open === true).map((c) => c.id));
      if (dated !== mutation) {
        const checked = parseMutation(dated, graphOptions);
        if (!checked.ok) return graph(checked.error);
        mutation = checked.value;
      }
    }
    const existing = await readExisting(adapter, graphId, touched(mutation), graphOptions);
    if (!existing.ok) return graph(existing.error);
    const summary = summarise(mutation, existing.value, replaced);
    if (!summary.ok) return app(summary.error);

    // R-027 D5, D14, D15: a note that would overwrite a confirmed fact or bring back a superseded value is held two ways; the
    // default keeps the current fact, and the person may choose the new one when approving
    const conflicts = findConflicts({ facts: proposedFacts(mutation), replaced, candidates, history, asserted });
    let chosen = { mutation, summary: summary.value };
    if (conflicts.length > 0) {
      const kept = keepCurrent(mutation, conflicts);
      const keptSummary = summarise(kept, existing.value, replaced);
      if (!keptSummary.ok) return app(keptSummary.error);
      chosen = { mutation: kept, summary: keptSummary.value };
    }
    const closes = draft.mayClose ? markHeldBack(settled.closes, chosen.mutation) : [];
    const maySettle = draft.mayClose ? [] : settled.closes;

    const titleOf = (item: string): string => {
      const data = newFacts.find((f) => f.id === item)?.data as Record<string, unknown> | undefined;
      return typeof data?.['title'] === 'string' && data['title'].trim() !== '' ? data['title'].replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim() : item;
    };
    return ok({
      id: draft.id,
      graphId,
      itemId: draft.itemId,
      note: draft.note,
      mutation: chosen.mutation,
      ...(draft.rationale === undefined ? {} : { rationale: draft.rationale }),
      summary: chosen.summary,
      text:
        describeSummary(chosen.summary) +
        (asserted ? '\nMarked as confirmed (!): its facts replace what they replace without asking.' : '') +
        (audiences === undefined ? '' : `\n${describeAudiences(audiences, titleOf)}`) +
        (editions === undefined ? '' : `\n${describeEditions(editions, titleOf, starts)}`) +
        describeClosings(closes, maySettle, settled.otherEdition) +
        (keptApart.length === 0 ? '' : `\nNot replaced, because they are for other people than the new facts:\n${keptApart.map((c) => `  - ${c.summary.replace(/\s+/g, ' ').trim() || c.id}`).join('\n')}`) +
        (keptLevel.length === 0 ? '' : `\nNot replaced, because they are about another edition, or standing where the new facts are not (or the other way round):\n${keptLevel.map((c) => `  - ${c.summary.replace(/\s+/g, ' ').trim() || c.id}`).join('\n')}`) +
        (conflicts.length === 0 ? '' : `\n${describeConflicts(conflicts)}`),
      ...(conflicts.length === 0 ? {} : { conflicts: Object.freeze(conflicts), withNew: Object.freeze({ mutation, summary: summary.value }) }),
      ...(closes.length === 0 ? {} : { closes: Object.freeze(closes) }),
      ...(maySettle.length === 0 ? {} : { maySettle: Object.freeze(maySettle) }),
      types: Object.freeze(typesOf(mutation)),
      ...(audiences === undefined ? {} : { audiences: Object.freeze(audiences.map((c) => Object.freeze({ ...c }))) }),
      ...(editions === undefined ? {} : { editions: Object.freeze(editions.map((c) => Object.freeze({ ...c }))) }),
      ...(starts.length === 0 ? {} : { newEditions: Object.freeze(starts) }),
      ...(editions === undefined || draft.edition === undefined ? {} : { editionOptions: Object.freeze(editionOptions(draft.edition, draft.offered ?? [], editions)) }),
      usage: draft.usage,
      model: draft.model,
      attempts: draft.attempts,
      context: draft.context,
    });
  }

  async function propose(graphId: string, input: unknown, options?: ProposeOptions): Promise<Result<PendingProposal, ControllerError>> {
    try {
      // Refuse before any paid work if there is no room to hold the answer.
      if (options?.timeZone !== undefined && !isTimeZone(options.timeZone)) return app(appError('INVALID_INPUT', 'timeZone must be a time zone name such as "Europe/London" or "UTC"'));
      if (!store.hasRoom()) return app(appError('TOO_MANY_PENDING', 'too many proposals are waiting; approve, reject or let some expire first'));
      // The graph is read first: it is cheap, and a note should not be transcribed or sent to a model for a graph that is not there.
      const read = await readCategories(adapter, graphId, CATEGORY_READ, graphOptions);
      if (!read.ok) return graph(read.error);

      const note = await normaliseInput(input, init.normalisers);
      if (!note.ok) return app(note.error);
      // R-027 D6, D7: a note whose first character is `!` asserts its facts. The model gets the note without it; the facts are
      // marked confirmed and no conflict is raised. The note itself (kept for the change log) keeps the `!`.
      const asserted = /^\s*!/u.test(note.value);
      const forModel = asserted ? note.value.replace(/^\s*!\s*/u, '') : note.value;
      if (forModel.trim() === '') return app(appError('INVALID_INPUT', 'the note is empty'));

      // The notes this one might replace: found here, by the controller, from this graph only (R-014).
      // the categories whose names or ids share words with the note, best first (R-027 D19)
      const noteWords = wordsOf(forModel);
      // the month categories (R-028 D11) are the system's date index: never offered to the model, never matched
      const subjects = read.value.categories.filter((c) => !isIndexCategoryId(c.id));
      const matched = subjects
        .map((entry) => ({ id: entry.id, entry, score: [...wordsOf(`${typeof entry.data?.['name'] === 'string' ? entry.data['name'] : ''} ${entry.id.replace(/[-_]/g, ' ')}`)].filter((w) => noteWords.has(w)).length }))
        .filter((c) => c.score > 0)
        .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .slice(0, MATCHED_CATEGORIES);
      let counts: ReadonlyMap<string, number> = new Map();
      let candidates: Candidate[] = [];
      let history: EarlierFact[] = [];
      if (candidateOptions !== undefined) {
        const found = await readCandidatesAndHistory(adapter, graphId, forModel, candidateOptions, graphOptions, matched.map((c) => c.id));
        if (!found.ok) return graph(found.error);
        candidates = found.value.candidates;
        history = found.value.history;
        counts = found.value.counts;
      }
      // the category list the model sees (R-027 D19, R-021 A1): the categories the note's words match first, in order of how well
      // they match, with how many facts they hold; then the rest by id; at most `maxCategories`, so the alphabet never hides one
      // that matters
      const matchedIds = new Set(matched.map((c) => c.id));
      const ordered = [
        ...matched.map((c, rank) => ({ ...c.entry, rank, ...(counts.has(c.id) ? { linkCount: counts.get(c.id) as number } : {}) })),
        ...subjects.filter((c) => !matchedIds.has(c.id)),
      ];
      const shownCategories = ordered.slice(0, settings.maxCategories);
      const categoriesCapped = read.value.capped || ordered.length > settings.maxCategories;

      // what is still open here, which the note may settle though they share no word (R-031 D13, D21)
      const stillOpen = await readOpenFacts(options?.reader?.(adapter) ?? adapter, graphId, graphOptions);
      if (!stillOpen.ok) return graph(stillOpen.error);

      let words: ReadonlyMap<string, string> = new Map();
      if (options?.wordsOf !== undefined && candidates.length > 0) {
        try {
          words = await options.wordsOf(candidates.map((c) => c.id));
        } catch {
          words = new Map(); // they only help the model judge: without them the note is filed as before
        }
      }
      const wordsFor = (c: Candidate): { words?: string } => {
        const text = words.get(c.id);
        return text === undefined ? {} : { words: text };
      };

      const id = proposalIds();
      const itemId = itemIds();
      const proposed = await llm.categorise(
        { text: forModel, graphId, itemId, requestId: id, categories: shownCategories, existing: candidates.map((c) => ({ title: c.title, summary: c.summary, ...(c.key === undefined ? {} : { key: c.key }), ...wordsFor(c) })), ...(stillOpen.value.length === 0 ? {} : { open: stillOpen.value.map(openShown) }), ...todayOf(now(), options?.timeZone), ...(options?.people === undefined ? {} : { audiences: true }), ...(options?.edition === undefined ? {} : { edition: { repeats: options.edition.repeats, current: options.edition.current, ...(options.edition.weekday === undefined ? {} : { weekday: options.edition.weekday }) } }) },
        options?.categorise,
      );
      if (!proposed.ok) return err({ source: 'llm', error: proposed.error });

      const { rationale, usage, model, attempts } = proposed.value;
      let mutation = options?.stamp === undefined ? proposed.value.mutation : stamped(proposed.value.mutation, options.stamp.contributedBy, now());
      if (asserted) mutation = { ...mutation, ops: mutation.ops.map((op) => (op.op === 'upsertNode' && op.partition === 'item' ? { ...op, data: { ...((op.data ?? {}) as Record<string, JsonValue>), confirmed: true } } : op)) } as Mutation;
      let audiences: FactAudienceChoice[] | undefined;
      if (options?.people !== undefined) {
        const taken = takeFor(mutation);
        // a category that is there already keeps its name: renaming it could put a name in front of everyone who sees a fact in it
        const there = new Set(read.value.categories.map((c) => c.id));
        mutation = { ...taken.mutation, ops: taken.mutation.ops.filter((op) => !(op.op === 'upsertNode' && op.partition === 'category' && there.has(op.id))) };
        audiences = chooseAudiences(mutation, taken.said, options.people, new Map(read.value.categories.map((c) => [c.id, typeof c.data?.['name'] === 'string' ? c.data['name'] : ''])));
      }
      let editions: FactEditionChoice[] | undefined;
      if (options?.edition !== undefined) {
        const taken = takeEditions(mutation, options.edition);
        mutation = taken.mutation;
        editions = taken.choices;
      }
      const draft: Draft = {
        id, graphId, itemId, asserted, mutation, candidates, history,
        note: note.value,
        replaced: proposed.value.replaces.map((n) => candidates[n - 1] as Candidate),
        mayClose: options?.mayClose !== false,
        settles: proposed.value.closes.map((n) => stillOpen.value[n - 1] as OpenCandidate),
        ...(rationale === undefined ? {} : { rationale }),
        usage, model, attempts,
        context: { categoriesRead: shownCategories.length, capped: categoriesCapped },
        ...(options?.edition === undefined || editions === undefined ? {} : { edition: options.edition, offered: editionsToStart(editions, options.edition) }),
      };
      const built = await assemble(draft, audiences, editions);
      if (!built.ok) return built;
      const held = store.add(built.value);
      if (!held.ok) return app(held.error);
      drafts.set(held.value, draft);
      return ok(held.value);
    } catch {
      return app(appError('UNEXPECTED', 'propose failed unexpectedly'));
    }
  }

  async function revise(proposalId: string, changes: readonly FactAudienceChoice[]): Promise<Result<PendingProposal, ControllerError>> {
    try {
      const proposal = store.get(proposalId);
      const draft = proposal === undefined ? undefined : drafts.get(proposal);
      if (proposal === undefined || draft === undefined) return app(appError('PROPOSAL_NOT_FOUND', `no pending proposal ${proposalId}: it is unknown, or it was already approved or rejected`));
      const current = proposal.audiences;
      if (current === undefined) return app(appError('INVALID_INPUT', 'everyone who can read this brain sees every fact in it'));
      const changed = new Map(changes.map((c) => [c.item, c]));
      if ([...changed.keys()].some((item) => !current.some((c) => c.item === item))) return app(appError('INVALID_INPUT', 'that is not one of the new facts'));
      const built = await assemble(draft, current.map((c) => changed.get(c.item) ?? c), proposal.editions, proposal.types);
      if (!built.ok) return built;
      if (store.get(proposalId) !== proposal) return app(appError('PROPOSAL_NOT_FOUND', `no pending proposal ${proposalId}: it was approved, rejected or changed at the same moment`));
      const next: PendingProposal = Object.freeze({ ...built.value, createdAt: proposal.createdAt, expiresAt: proposal.expiresAt });
      store.restore(next);
      drafts.set(next, draft);
      return ok(next);
    } catch {
      return app(appError('UNEXPECTED', 'the proposal could not be changed; it is as it was'));
    }
  }

  async function reviseEditions(proposalId: string, changes: readonly FactEditionChoice[]): Promise<Result<PendingProposal, ControllerError>> {
    try {
      const proposal = store.get(proposalId);
      const draft = proposal === undefined ? undefined : drafts.get(proposal);
      if (proposal === undefined || draft === undefined) return app(appError('PROPOSAL_NOT_FOUND', `no pending proposal ${proposalId}: it is unknown, or it was already approved or rejected`));
      const current = proposal.editions;
      const filing = draft.edition;
      if (current === undefined || filing === undefined) return app(appError('INVALID_INPUT', 'this brain does not repeat, so its facts have no edition'));
      // what the brain has, and what this proposal already starts: a person may move a fact between those, never make up another year
      const allowed = new Set([...filing.known, ...(draft.offered ?? [])]);
      const changed = new Map<string, FactEditionChoice>();
      for (const c of changes) {
        if (!current.some((x) => x.item === c.item)) return app(appError('INVALID_INPUT', 'that is not one of the new facts'));
        const level: FactEditionChoice = c.standing === true ? { item: c.item, standing: true, ...(c.from === undefined ? {} : { from: c.from }) } : { item: c.item, edition: c.edition as string };
        const data = level.standing === true ? { standing: true, ...(level.from === undefined ? {} : { from: level.from }) } : { occurrence: level.edition };
        const problem = factEditionProblems('the fact', 'item', data, filing)[0];
        if (problem !== undefined) return app(appError('INVALID_INPUT', problem.replace('the fact: data.occurrence', 'the edition').replace('the fact: data.', 'the fact\'s ')));
        if (filing.repeats === 'yearly' && level.edition !== undefined && !allowed.has(level.edition)) return app(appError('INVALID_INPUT', `this circle has no ${level.edition} edition`));
        changed.set(c.item, level);
      }
      const built = await assemble(draft, proposal.audiences, current.map((c) => changed.get(c.item) ?? c), proposal.types);
      if (!built.ok) return built;
      if (store.get(proposalId) !== proposal) return app(appError('PROPOSAL_NOT_FOUND', `no pending proposal ${proposalId}: it was approved, rejected or changed at the same moment`));
      const next: PendingProposal = Object.freeze({ ...built.value, createdAt: proposal.createdAt, expiresAt: proposal.expiresAt });
      store.restore(next);
      drafts.set(next, draft);
      return ok(next);
    } catch {
      return app(appError('UNEXPECTED', 'the proposal could not be changed; it is as it was'));
    }
  }

  async function reviseTypes(proposalId: string, changes: readonly FactTypeChoice[]): Promise<Result<PendingProposal, ControllerError>> {
    try {
      const proposal = store.get(proposalId);
      const draft = proposal === undefined ? undefined : drafts.get(proposal);
      if (proposal === undefined || draft === undefined) return app(appError('PROPOSAL_NOT_FOUND', `no pending proposal ${proposalId}: it is unknown, or it was already approved or rejected`));
      const changed = new Map(changes.map((c) => [c.item, c]));
      for (const c of changed.values()) {
        if (!proposal.types.some((x) => x.item === c.item)) return app(appError('INVALID_INPUT', 'that is not one of the new facts'));
        if (!isFactType(c.type)) return app(appError('INVALID_INPUT', `type must be one of ${FACT_TYPES.join(', ')}`));
        if (c.open !== undefined && (c.open !== true || c.type !== 'payment')) return app(appError('INVALID_INPUT', 'open may only be true, and only for a payment'));
      }
      const built = await assemble(draft, proposal.audiences, proposal.editions, proposal.types.map((c) => changed.get(c.item) ?? c));
      if (!built.ok) return built;
      if (store.get(proposalId) !== proposal) return app(appError('PROPOSAL_NOT_FOUND', `no pending proposal ${proposalId}: it was approved, rejected or changed at the same moment`));
      const next: PendingProposal = Object.freeze({ ...built.value, createdAt: proposal.createdAt, expiresAt: proposal.expiresAt });
      store.restore(next);
      drafts.set(next, draft);
      return ok(next);
    } catch {
      return app(appError('UNEXPECTED', 'the proposal could not be changed; it is as it was'));
    }
  }

  const unavailable = (state: 'expired' | 'unknown', id: string): Result<never, ControllerError> =>
    state === 'expired'
      ? app(appError('PROPOSAL_EXPIRED', `proposal ${id} ran out of time before it was approved; ask for a new one`))
      : app(appError('PROPOSAL_NOT_FOUND', `no pending proposal ${id}: it is unknown, or it was already approved or rejected`));

  const warn = (message: string): void => {
    try {
      init.onWarning?.(message);
    } catch {
      // a warning hook must never change what happens
    }
  };

  /** The categories the given items are filed under, with their names (read before the items are deleted, while their links exist). */
  async function categoriesOf(graphId: string, itemIds: readonly string[]): Promise<Result<TidiedCategory[], GraphError>> {
    const out: TidiedCategory[] = [];
    let cursor: string | null = null;
    do {
      const r = await query(adapter, { version: 1, graphId, from: { partition: 'item', ids: [...itemIds] }, traverse: { depth: 1 }, filter: { partition: 'category' }, return: { shape: 'nodes', includeData: true }, page: { limit: 200, cursor } }, graphOptions);
      if (!r.ok) return r;
      if (!('nodes' in r.value)) return err({ code: 'STORAGE_ERROR', message: 'a categories listing did not return nodes' });
      for (const n of r.value.nodes) if (n.partition === 'category') out.push(typeof n.data?.name === 'string' ? { id: n.id, name: n.data.name } : { id: n.id });
      cursor = r.value.nextCursor;
    } while (cursor !== null && out.length < 1000);
    return ok(out);
  }

  /** Removes those categories that now hold no items. Idempotent; a category the new note links to has an item and stays. */
  async function tidy(graphId: string, candidates: readonly TidiedCategory[]): Promise<TidiedCategory[]> {
    const done: TidiedCategory[] = [];
    for (const category of candidates) {
      const counted = await query(adapter, { version: 1, graphId, from: { partition: 'category', ids: [category.id] }, traverse: { depth: 1 }, filter: { partition: 'item' }, return: { shape: 'count' } }, graphOptions);
      if (!counted.ok || !('count' in counted.value)) throw new Error('could not count');
      if (counted.value.count > 0) continue;
      const removed = await write(adapter, { version: 1, kind: 'mutation', graphId, createIfMissing: false, ops: [{ op: 'deleteNode', partition: 'category', id: category.id }] }, graphOptions);
      if (!removed.ok) throw new Error('could not remove');
      done.push(category);
    }
    return done;
  }

  /**
   * The version of a proposal with conflicts that the choices pick (R-027 D15): all kept current is the default, all new is the
   * note as proposed, and a mix is the note as proposed with the current fact kept wherever "new" was not chosen.
   */
  async function chosenVersion(proposal: PendingProposal, choices: readonly ConflictChoice[]): Promise<Result<PendingProposal, ControllerError>> {
    const conflicts = proposal.conflicts ?? [];
    const useNew = new Set(choices.filter((c) => c.use === 'new').map((c) => c.conflict));
    if (useNew.size === 0 || proposal.withNew === undefined) return ok(proposal);
    if (useNew.size === conflicts.length) return ok({ ...proposal, mutation: proposal.withNew.mutation, summary: proposal.withNew.summary });
    const mutation = keepCurrent(proposal.withNew.mutation, conflicts.filter((_, i) => !useNew.has(i + 1)));
    const existing = await readExisting(adapter, proposal.graphId, touched(mutation), graphOptions);
    if (!existing.ok) return graph(existing.error);
    const summary = summarise(mutation, existing.value, proposal.withNew.summary.removed);
    if (!summary.ok) return app(summary.error);
    return ok({ ...proposal, mutation, summary: summary.value });
  }

  /** Checks the choices against the proposal: each `{ conflict, use }` names one of its conflicts, by number from 1, once. */
  function checkChoices(proposal: PendingProposal, choices: readonly ConflictChoice[], leaveOpen: readonly number[] = []): AppError | undefined {
    const closings = proposal.closes?.length ?? 0;
    if (leaveOpen.some((k) => !Number.isSafeInteger(k) || k < 1 || k > closings)) return appError('INVALID_INPUT', closings === 0 ? 'this proposal closes nothing' : `leaveOpen must hold numbers from 1 to ${closings}`);
    const n = proposal.conflicts?.length ?? 0;
    const seen = new Set<number>();
    for (const c of choices) {
      if (!Number.isSafeInteger(c.conflict) || c.conflict < 1 || c.conflict > n) return appError('INVALID_INPUT', n === 0 ? 'this proposal has no conflicts to choose for' : `conflict must be a number from 1 to ${n}`);
      if (c.use !== 'new' && c.use !== 'current') return appError('INVALID_INPUT', 'use must be "new" or "current"');
      if (seen.has(c.conflict)) return appError('INVALID_INPUT', `conflict ${c.conflict} is chosen more than once`);
      seen.add(c.conflict);
    }
    return undefined;
  }

  /**
   * The open facts a proposal would close, or replace by another open one, that are not as they were when it was made: gone, closed, replaced
   * or worded otherwise since (TY-03). Those left open are not looked at.
   */
  async function changedSince(proposal: PendingProposal, draft: Draft, leaveOpen: readonly number[]): Promise<Result<Set<string>, GraphError>> {
    const closing = (proposal.closes ?? []).filter((_, i) => !leaveOpen.includes(i + 1)).map((c) => c.id);
    const marked = new Set(proposal.mutation.ops.filter((op) => op.op === 'upsertNode' && op.partition === 'item' && (op.data as Record<string, unknown> | undefined)?.['state'] === 'superseded').map((op) => (op as { id: string }).id));
    const replacing = draft.replaced.filter((c) => c.open === true && marked.has(c.id)).map((c) => c.id);
    const ids = [...new Set([...closing, ...replacing])];
    if (ids.length === 0) return ok(new Set());
    const r = await query(adapter, { version: 1, graphId: proposal.graphId, from: { partition: 'item', ids }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } }, graphOptions);
    if (!r.ok) return r;
    if (!('nodes' in r.value)) return err({ code: 'STORAGE_ERROR', message: 'a fact listing did not return nodes' });
    const nodes = new Map(r.value.nodes.map((n) => [n.id, n.data]));
    const changed = ids.filter((id) => {
      if (!nodes.has(id)) return closing.includes(id); // a replaced fact deleted since is simply not marked, as before
      const data = nodes.get(id);
      if (!isCurrentFact(data) || !isOpenFact(data)) return true;
      const was = draft.settles.find((c) => c.id === id) ?? draft.replaced.find((c) => c.id === id);
      const is = openCandidate(id, data);
      return was === undefined || was.title !== is.title || was.summary !== is.summary || was.level !== is.level;
    });
    return ok(new Set(changed));
  }

  const PREVIEW_CHANGED = appError('PREVIEW_CHANGED', 'something this note closes has changed: read the preview again, then approve');
  /** The preview made again without the facts in `without`, held in place of `proposal`. */
  async function previewAgain(proposal: PendingProposal, draft: Draft, without: ReadonlySet<string>, mayClose: boolean): Promise<Result<PendingProposal, ControllerError>> {
    const next: Draft = { ...draft, mayClose, settles: draft.settles.filter((c) => !without.has(c.id)), replaced: draft.replaced.filter((c) => !without.has(c.id)) };
    const built = await assemble(next, proposal.audiences, proposal.editions, proposal.types);
    if (!built.ok) return built;
    const again: PendingProposal = Object.freeze({ ...built.value, createdAt: proposal.createdAt, expiresAt: proposal.expiresAt });
    drafts.set(again, next);
    return ok(again);
  }

  async function recheckClosings(proposalId: string, mayClose: boolean, leaveOpen: readonly number[] = []): Promise<Result<PendingProposal, ControllerError>> {
    try {
      const proposal = store.get(proposalId);
      const draft = proposal === undefined ? undefined : drafts.get(proposal);
      if (proposal === undefined || draft === undefined) return app(appError('PROPOSAL_NOT_FOUND', `no pending proposal ${proposalId}: it is unknown, or it was already approved or rejected`));
      const changed = await changedSince(proposal, draft, leaveOpen);
      if (!changed.ok) return graph(changed.error);
      // the right to close can be lost since the preview; gained, it waits for the next note, as this preview showed none
      const may = draft.mayClose && mayClose;
      if (changed.value.size === 0 && (may === draft.mayClose || proposal.closes === undefined)) return ok(proposal);
      const again = await previewAgain(proposal, draft, changed.value, may);
      if (!again.ok) return again;
      if (store.get(proposalId) !== proposal) return app(appError('PROPOSAL_NOT_FOUND', `no pending proposal ${proposalId}: it was approved, rejected or changed at the same moment`));
      store.restore(again.value);
      return app(PREVIEW_CHANGED);
    } catch {
      return app(appError('UNEXPECTED', 'what the proposal closes could not be checked; it is as it was'));
    }
  }

  async function approve(proposalId: string, choices: readonly ConflictChoice[] = [], leaveOpen: readonly number[] = []): Promise<Result<Approved, ControllerError>> {
    const peek = store.get(proposalId);
    if (peek !== undefined) {
      const bad = checkChoices(peek, choices, leaveOpen);
      if (bad !== undefined) return app(bad); // refused before anything is taken, so the proposal can be approved again
    }
    const taken = store.take(proposalId);
    if (taken.state !== 'found') return unavailable(taken.state, String(proposalId));
    const chosen = await chosenVersion(taken.proposal, choices).catch(() => app(appError('UNEXPECTED', 'approve failed unexpectedly')));
    if (!chosen.ok) {
      store.restore(taken.proposal);
      return chosen;
    }
    const proposal = chosen.value;
    return alone(proposal.graphId, () => apply(taken.proposal, proposal, leaveOpen));
  }

  /** Writes what was approved; `held` is put back when nothing was written. */
  async function apply(held: PendingProposal, proposal: PendingProposal, leaveOpen: readonly number[]): Promise<Result<Approved, ControllerError>> {
    try {
      // R-031 TY-03: under this graph's lock, so nothing can change what it closes between this look and the write
      const draft = drafts.get(held);
      if (draft !== undefined) {
        const changed = await changedSince(proposal, draft, leaveOpen);
        if (!changed.ok) {
          store.restore(held);
          return graph(changed.error);
        }
        if (changed.value.size > 0) {
          const again = await previewAgain(held, draft, changed.value, draft.mayClose);
          store.restore(again.ok ? again.value : held);
          return again.ok ? app(PREVIEW_CHANGED) : again;
        }
      }
      // A replaced fact is kept, superseded, with its links (R-027 D9), so no category is left empty and nothing is tidied.
      // A fact deleted since the preview (by a verb, or another approval) is not brought back: marking it would make a new,
      // empty, unlinked item, so only the facts that still exist are marked.
      let mutation = proposal.mutation;
      const marks = mutation.ops.filter((op) => op.op === 'upsertNode' && op.partition === 'item' && typeof op.data === 'object' && op.data !== null && op.data['state'] === 'superseded').map((op) => (op as { id: string }).id);
      if (marks.length > 0) {
        const there = await readExisting(adapter, proposal.graphId, { items: marks, categories: [] }, graphOptions);
        if (!there.ok) {
          store.restore(held);
          return graph(there.error);
        }
        const gone = new Set(marks.filter((id) => !there.value.items.includes(id)));
        if (gone.size > 0) mutation = { ...mutation, ops: mutation.ops.filter((op) => !(op.op === 'upsertNode' && op.partition === 'item' && gone.has(op.id) && typeof op.data === 'object' && op.data !== null && op.data['state'] === 'superseded')) };
      }
      const closing = closingWrites((proposal.closes ?? []).filter((_, i) => !leaveOpen.includes(i + 1)), mutation, now());
      if (closing.ops.length > 0) mutation = { ...mutation, ops: [...mutation.ops, ...closing.ops] };
      const written = await write(adapter, mutation, graphOptions);
      if (!written.ok) {
        store.restore(held);
        return graph(written.error);
      }
      return ok(Object.freeze({ proposal, written: written.value, tidied: Object.freeze([] as TidiedCategory[]), closed: Object.freeze(closing.closed) }));
    } catch {
      store.restore(held);
      return app(appError('UNEXPECTED', 'approve failed unexpectedly; the proposal was kept'));
    }
  }

  function reject(proposalId: string): Result<PendingProposal, ControllerError> {
    const taken = store.take(proposalId);
    return taken.state === 'found' ? ok(taken.proposal) : unavailable(taken.state, String(proposalId));
  }

  async function remove(graphId: string, itemId: string): Promise<Result<Removed | null, ControllerError>> {
    try {
      const found = await query(adapter, { version: 1, graphId, from: { partition: 'item', ids: [itemId] }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } }, graphOptions);
      if (!found.ok) return graph(found.error);
      if (!('nodes' in found.value)) return app(appError('UNEXPECTED', 'a fact listing did not return nodes'));
      const node = found.value.nodes.find((n) => n.partition === 'item' && n.id === itemId);
      if (node === undefined) return ok(null);
      const earlier = await threadOf(graphId, itemId);
      if (!earlier.ok) return earlier;
      const ids = [itemId, ...earlier.value.map((e) => e.id)];
      let affected: TidiedCategory[] = [];
      const before = await categoriesOf(graphId, ids).catch(() => undefined);
      if (before?.ok === true) affected = before.value;
      else warn('could not read which categories the removed fact was in, so empty categories will not be tidied');
      const written = await write(adapter, { version: 1, kind: 'mutation', graphId, createIfMissing: false, ops: ids.map((id) => ({ op: 'deleteNode' as const, partition: 'item' as const, id })) }, graphOptions);
      if (!written.ok) return graph(written.error);
      let tidied: TidiedCategory[] = [];
      if (affected.length > 0) {
        try {
          tidied = await tidy(graphId, affected);
        } catch {
          warn('could not tidy the categories left empty by a removal; they will stay until the next replacement or by hand');
        }
      }
      const data = node.data as Record<string, unknown> | undefined;
      return ok(Object.freeze({ item: Object.freeze({ id: itemId, ...(typeof data?.title === 'string' ? { title: data.title } : {}), ...(typeof data?.summary === 'string' ? { summary: data.summary } : {}) }), earlier: Object.freeze(earlier.value), tidied: Object.freeze(tidied) }));
    } catch {
      return app(appError('UNEXPECTED', 'remove failed unexpectedly'));
    }
  }

  async function setClosed(graphId: string, itemId: string, to: 'closed' | 'open'): Promise<Result<Closed | null, ControllerError>> {
    try {
      const found = await query(adapter, { version: 1, graphId, from: { partition: 'item', ids: [itemId] }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } }, graphOptions);
      if (!found.ok) return graph(found.error);
      if (!('nodes' in found.value)) return app(appError('UNEXPECTED', 'a fact listing did not return nodes'));
      const node = found.value.nodes.find((n) => n.partition === 'item' && n.id === itemId);
      if (node === undefined || !isCurrentFact(node.data)) return ok(null);
      const data = (node.data ?? {}) as Record<string, unknown>;
      if (!canBeClosed(data)) return app(appError('INVALID_INPUT', 'only a task, a question or a payment that was asked for can be done or opened again'));
      const changed = isClosedFact(data) !== (to === 'closed');
      if (changed) {
        const written = await write(adapter, { version: 1, kind: 'mutation', graphId, createIfMissing: false, ops: to === 'closed' ? closeOps(itemId, now()) : reopenOps(itemId, data) }, graphOptions);
        if (!written.ok) return graph(written.error);
      }
      return ok(Object.freeze({ item: Object.freeze({ id: itemId, ...(typeof data['title'] === 'string' ? { title: data['title'] } : {}), ...(typeof data['summary'] === 'string' ? { summary: data['summary'] } : {}) }), changed }));
    } catch {
      return app(appError('UNEXPECTED', to === 'closed' ? 'the fact could not be closed' : 'the fact could not be opened again'));
    }
  }

  async function retype(graphId: string, itemId: string, to: { readonly type: FactType; readonly open?: true }): Promise<Result<Retyped | null, ControllerError>> {
    try {
      if (!isFactType(to.type) || (to.open !== undefined && (to.open !== true || to.type !== 'payment'))) return app(appError('INVALID_INPUT', 'the type must be one of the list, and only a payment can be open'));
      const found = await query(adapter, { version: 1, graphId, from: { partition: 'item', ids: [itemId] }, traverse: { depth: 0 }, return: { shape: 'nodes', includeData: true } }, graphOptions);
      if (!found.ok) return graph(found.error);
      if (!('nodes' in found.value)) return app(appError('UNEXPECTED', 'a fact listing did not return nodes'));
      const node = found.value.nodes.find((n) => n.partition === 'item' && n.id === itemId);
      if (node === undefined || !isCurrentFact(node.data)) return ok(null);
      const data = (node.data ?? {}) as Record<string, unknown>;
      const was = factTypeOf(data);
      const from = { type: was, ...(was === 'payment' && data['open'] === true ? { open: true as const } : {}) };
      const next = { type: to.type, ...(to.open === true ? { open: true as const } : {}) };
      const changed = from.type !== next.type || from.open !== next.open;
      if (changed) {
        const written = await write(adapter, { version: 1, kind: 'mutation', graphId, createIfMissing: false, ops: retypeOps(itemId, data, next) }, graphOptions);
        if (!written.ok) return graph(written.error);
      }
      return ok(Object.freeze({ item: Object.freeze({ id: itemId, ...(typeof data['title'] === 'string' ? { title: data['title'] } : {}), ...(typeof data['summary'] === 'string' ? { summary: data['summary'] } : {}) }), changed, from: Object.freeze(from), to: Object.freeze(next) }));
    } catch {
      return app(appError('UNEXPECTED', 'the type could not be changed'));
    }
  }

  /**
   * The earlier versions of a fact (R-027 D12): the facts marked superseded by it, and by those, followed through the categories
   * they share (a replaced fact keeps its links, and a replacement is filed under the same subject). Reads only.
   */
  async function threadOf(graphId: string, itemId: string): Promise<Result<RemovedFact[], ControllerError>> {
    const out: RemovedFact[] = [];
    const inThread = new Set([itemId]);
    let frontier = [itemId];
    while (frontier.length > 0 && out.length < MAX_THREAD) {
      const next: string[] = [];
      let cursor: string | null = null;
      do {
        const r = await query(adapter, { version: 1, graphId, from: { partition: 'item', ids: frontier }, traverse: { depth: 2 }, filter: { partition: 'item' }, return: { shape: 'nodes', includeData: true }, page: { limit: 1000, cursor, order: 'asc' } }, graphOptions);
        if (!r.ok) return graph(r.error);
        if (!('nodes' in r.value)) return app(appError('UNEXPECTED', 'a fact listing did not return nodes'));
        for (const n of r.value.nodes) {
          const d = n.data as Record<string, unknown> | undefined;
          if (inThread.has(n.id) || d?.['state'] !== 'superseded' || typeof d['supersededBy'] !== 'string' || !inThread.has(d['supersededBy'])) continue;
          if (out.length >= MAX_THREAD) break;
          inThread.add(n.id);
          next.push(n.id);
          out.push(Object.freeze({ id: n.id, ...(typeof d['title'] === 'string' ? { title: d['title'] } : {}), ...(typeof d['summary'] === 'string' ? { summary: d['summary'] } : {}) }));
        }
        cursor = r.value.nextCursor;
      } while (cursor !== null);
      frontier = next;
    }
    return ok(out);
  }

  const refusal = (proposalId: string, choices: readonly ConflictChoice[], leaveOpen?: readonly number[]): AppError | undefined => {
    const proposal = store.get(proposalId);
    return proposal === undefined ? undefined : checkChoices(proposal, choices, leaveOpen);
  };

  return Object.freeze({
    propose, approve, checkChoices: refusal, recheckClosings, revise, reviseEditions, reviseTypes, reject, get: (proposalId: string) => store.get(proposalId),
    remove: (graphId, itemId) => alone(graphId, () => remove(graphId, itemId)),
    retype: (graphId, itemId, to) => alone(graphId, () => retype(graphId, itemId, to)),
    setClosed: (graphId, itemId, to) => alone(graphId, () => setClosed(graphId, itemId, to)),
  } satisfies Controller);
}
