import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteCircleStore, createSqliteEditionStore, createSqliteEntryNoteStore, createSqliteEntryStore } from '../circles/sqlite/index.js';
import { createSqliteAdapter, GRAPH_APPLICATION_ID } from '../graph_store/adapters/sqlite/index.js';
import { query, type JsonObject, type NodesOutput, type SubgraphOutput } from '../graph_store/index.js';
import type { LedgerAction } from '../ledger/index.js';
import { createSqliteLedgerStore } from '../ledger/sqlite/index.js';
import { closingOf, factTypeOf, isOpenFact, type FactType } from '../llm/index.js';
import { circleGraphId } from '../scopes/index.js';
import { snapshotDatabase } from '../sqlite/snapshot.js';
import { userGraphId } from '../users/index.js';
import { createSqliteUserStore, USERS_APPLICATION_ID } from '../users/sqlite/index.js';

// Exporting one brain (R-017 D11, D12): a person's own or a circle's, as one JSON document. It never opens the live files for anything
// but the consistent copy it makes (`VACUUM INTO`, which reads in one transaction), so it is safe while the service runs; everything
// else is read from that copy in a temporary owner-only folder, which is removed afterwards, also on failure. The document holds the
// facts, categories, links, who wrote what (as usernames, never ids) and the change log with the words typed. For a circle whose members
// see only their own entries it also says who each fact is for, and holds the people taking part with their comments (R-030), which are
// in no graph. It holds no password, hash, session or email, and nothing of any other brain.

export const EXPORT_FORMAT = 'caci-brain-export';
export const EXPORT_VERSION = 1;
const PAGE = 200;
const MAX_PAGES = 10_000;

export type ExportTarget = { readonly kind: 'user'; readonly username: string } | { readonly kind: 'circle'; readonly circleId: string };

export interface ExportFact {
  readonly id: string;
  readonly title?: string;
  readonly summary?: string;
  readonly key?: string;
  /** What kind of thing it is (R-031 D7), and whether it is still to be done, answered or paid. */
  readonly type: FactType;
  readonly open?: true;
  /** The username of who entered it, when a circle's fact is stamped and the account still exists. */
  readonly author?: string;
  readonly at?: number;
  /** Set when a later fact replaced this one and the brain keeps it as an earlier version (R-027 D9): by which fact, and when. */
  /** Closed for everyone (R-031 D12): when, and the id of the fact that settled it. */
  readonly closed?: { readonly at?: number; readonly by?: string };
  readonly superseded?: { readonly by?: string; readonly at?: number };
  /** Who sees it in an individual circle, as stored (R-030 D8): `everyone`, `entry` (with the handle) or `organisers`. */
  readonly audience?: string;
  readonly entry?: string;
  /** In a circle that repeats (R-029): true of every edition until changed, perhaps from a day or month; or about one edition. */
  readonly standing?: true;
  readonly from?: string;
  readonly edition?: string;
  readonly categories: ReadonlyArray<{ readonly id: string; readonly weight: number }>;
}

export interface ExportEntry {
  readonly at: number;
  readonly action: LedgerAction;
  readonly kind: 'item' | 'category' | 'input';
  readonly subject?: string;
  readonly by?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly text?: string;
}

/** Someone taking part in an individual circle (R-030 D7), with the comments on their entry (D18). */
export interface ExportPerson {
  readonly handle: string;
  readonly name: string;
  /** The username of the account linked to it, if any. */
  readonly username?: string;
  readonly createdAt: number;
  readonly comments: ReadonlyArray<{ readonly at: number; readonly text: string; readonly by?: string }>;
}

export interface BrainExport {
  readonly format: typeof EXPORT_FORMAT;
  readonly version: typeof EXPORT_VERSION;
  readonly exportedAt: number;
  readonly brain: { readonly kind: 'personal' | 'circle'; readonly name: string; readonly circleId?: string; readonly visibility?: 'individual' | 'shared'; readonly repeats?: 'weekly' | 'monthly' | 'yearly'; readonly weekday?: string };
  /** A yearly circle's editions, oldest first, with their dates (R-029 D15). Absent for any other brain. */
  readonly editions?: ReadonlyArray<{ readonly label: string; readonly date?: string }>;
  readonly counts: { readonly facts: number; readonly categories: number; readonly links: number; readonly entries: number; readonly inputs: number; readonly people?: number; readonly comments?: number };
  readonly categories: ReadonlyArray<{ readonly id: string; readonly name?: string }>;
  readonly facts: readonly ExportFact[];
  readonly ledger: readonly ExportEntry[];
  /** Only for an individual circle. */
  readonly people?: readonly ExportPerson[];
}

export type ExportResult = { readonly ok: true; readonly value: BrainExport } | { readonly ok: false; readonly code: 'MISSING_DATABASE' | 'NOT_FOUND' | 'FAILED'; readonly message: string };

const refuse = (code: 'MISSING_DATABASE' | 'NOT_FOUND' | 'FAILED', message: string): ExportResult => ({ ok: false, code, message });
const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** Exports one brain from the data folder. Never throws; every failure is a fixed sentence (no path, SQL or note text). */
export async function exportBrain(options: { readonly dataDir: string; readonly target: ExportTarget; readonly now?: () => number }): Promise<ExportResult> {
  const now = options.now ?? Date.now;
  const graphsPath = join(options.dataDir, 'graphs.db');
  const usersPath = join(options.dataDir, 'users.db');
  for (const [file, path] of [['graphs.db', graphsPath], ['users.db', usersPath]] as const) {
    if (!existsSync(path)) return refuse('MISSING_DATABASE', `there is no ${file} in the data folder (nothing was created)`);
  }
  let temp: string | undefined;
  const closers: Array<() => unknown> = [];
  try {
    temp = mkdtempSync(join(tmpdir(), 'caci-export-'));
    const copy = join(temp, 'copy');
    mkdirSync(copy, { mode: 0o700 });
    const g = snapshotDatabase(graphsPath, join(copy, 'graphs.db'), { applicationIds: [GRAPH_APPLICATION_ID] });
    const u = snapshotDatabase(usersPath, join(copy, 'users.db'), { applicationIds: [USERS_APPLICATION_ID] });
    if (!g.ok || !u.ok) return refuse('FAILED', 'the databases could not be copied for reading');

    const graphs = createSqliteAdapter({ path: join(copy, 'graphs.db') });
    closers.push(() => graphs.close());
    const users = createSqliteUserStore({ path: join(copy, 'users.db') });
    closers.push(() => users.close());
    const circles = createSqliteCircleStore({ path: join(copy, 'users.db') });
    closers.push(() => circles.close());
    const entryStore = createSqliteEntryStore({ path: join(copy, 'users.db') });
    closers.push(() => entryStore.close());
    const commentStore = createSqliteEntryNoteStore({ path: join(copy, 'users.db') });
    closers.push(() => commentStore.close());
    const ledger = createSqliteLedgerStore({ path: join(copy, 'users.db') });
    closers.push(() => ledger.close());
    const editionStore = createSqliteEditionStore({ path: join(copy, 'users.db') });
    closers.push(() => editionStore.close());

    // who is being exported
    let graphId: string;
    let scope: { readonly kind: 'personal'; readonly userId: string } | { readonly kind: 'circle'; readonly circleId: string };
    let brain: BrainExport['brain'];
    if (options.target.kind === 'user') {
      const user = await users.getByUsername(options.target.username);
      if (user === undefined) return refuse('NOT_FOUND', 'there is no such user');
      graphId = userGraphId(user.id);
      scope = { kind: 'personal', userId: user.id };
      brain = { kind: 'personal', name: user.username };
    } else {
      const circle = await circles.getCircle(options.target.circleId);
      if (circle === undefined) return refuse('NOT_FOUND', 'there is no such circle');
      graphId = circleGraphId(circle.id);
      scope = { kind: 'circle', circleId: circle.id };
      brain = { kind: 'circle', name: circle.name, circleId: circle.id, visibility: circle.visibility, ...(circle.repeats === 'no' ? {} : { repeats: circle.repeats }), ...(circle.weekday === undefined ? {} : { weekday: circle.weekday }) };
    }
    // R-029: a yearly circle's editions, with the dates its organisers set
    const editions = brain.repeats === 'yearly' && scope.kind === 'circle' ? (await editionStore.list(scope.circleId)).map((e) => ({ label: e.label, ...(e.date === undefined ? {} : { date: e.date }) })) : undefined;

    const names = new Map<string, string | undefined>();
    const nameOf = async (id: string): Promise<string | undefined> => {
      if (!names.has(id)) names.set(id, (await users.get(id))?.username);
      return names.get(id);
    };

    // the graph, a page at a time
    const categories: Array<{ id: string; name?: string }> = [];
    const facts: ExportFact[] = [];
    const links = new Map<string, Array<{ id: string; weight: number }>>();
    const items = new Map<string, JsonObject | undefined>();
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await query(graphs, { version: 1, graphId, from: { all: true }, return: { shape: 'subgraph', includeData: true }, page: { limit: PAGE, ...(cursor === null ? {} : { cursor }) } });
      if (!r.ok) return refuse('FAILED', 'the brain could not be read');
      const out = r.value as SubgraphOutput & NodesOutput;
      for (const n of out.nodes) {
        if (n.partition === 'item') items.set(n.id, n.data);
        else categories.push({ id: n.id, ...(text(n.data?.['name']) === undefined ? {} : { name: text(n.data?.['name']) as string }) });
      }
      for (const e of out.edges) {
        const list = links.get(e.item) ?? [];
        list.push({ id: e.category, weight: e.weight });
        links.set(e.item, list);
      }
      cursor = out.nextCursor;
      if (cursor === null) break;
    }
    for (const [id, data] of items) {
      const by = typeof data?.['contributedBy'] === 'string' ? await nameOf(data['contributedBy']) : undefined;
      const at = data?.['contributedAt'];
      facts.push({
        id,
        ...(text(data?.['title']) === undefined ? {} : { title: text(data?.['title']) as string }),
        ...(text(data?.['summary']) === undefined ? {} : { summary: text(data?.['summary']) as string }),
        ...(text(data?.['key']) === undefined ? {} : { key: text(data?.['key']) as string }),
        type: factTypeOf(data),
        ...(isOpenFact(data) ? { open: true as const } : {}),
        ...(closingOf(data) === undefined ? {} : { closed: { ...closingOf(data) } }),
        ...(by === undefined ? {} : { author: by }),
        ...(typeof at === 'number' && Number.isSafeInteger(at) ? { at } : {}),
        ...(data?.['state'] === 'superseded'
          ? { superseded: { ...(typeof data['supersededBy'] === 'string' ? { by: data['supersededBy'] } : {}), ...(typeof data['supersededAt'] === 'number' && Number.isSafeInteger(data['supersededAt']) ? { at: data['supersededAt'] } : {}) } }
          : {}),
        ...(text(data?.['audience']) === undefined ? {} : { audience: text(data?.['audience']) as string }),
        ...(text(data?.['entry']) === undefined ? {} : { entry: text(data?.['entry']) as string }),
        ...(data?.['standing'] === true ? { standing: true as const, ...(text(data['from']) === undefined ? {} : { from: text(data['from']) as string }) } : {}),
        ...(text(data?.['edition']) === undefined ? {} : { edition: text(data?.['edition']) as string }),
        categories: links.get(id) ?? [], // the graph store lists a page's edges by item and then by category
      });
    }

    // the change log, newest first
    const entries: ExportEntry[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const listed = await ledger.list(scope, { limit: 100, cursor: after });
      for (const e of listed.items) {
        const by = await nameOf(e.actor);
        entries.push({
          at: e.at,
          action: e.action,
          kind: e.kind,
          ...(e.kind === 'input' ? {} : { subject: e.subject }),
          ...(by === undefined ? {} : { by }),
          ...(e.title === undefined ? {} : { title: e.title }),
          ...(e.summary === undefined ? {} : { summary: e.summary }),
          ...(e.text === undefined ? {} : { text: e.text }),
        });
      }
      after = listed.nextCursor;
      if (after === null) break;
    }

    // the people taking part, with what each wrote to the organisers: in users.db only, never in the graph
    let people: ExportPerson[] | undefined;
    if (brain.visibility === 'individual' && scope.kind === 'circle') {
      people = [];
      for (const e of await entryStore.list(scope.circleId)) {
        const username = e.userId === undefined ? undefined : await nameOf(e.userId);
        const comments: Array<ExportPerson['comments'][number]> = [];
        for (const n of await commentStore.list(scope.circleId, e.handle)) {
          const by = n.userId === undefined ? undefined : await nameOf(n.userId);
          comments.push({ at: n.at, text: n.text, ...(by === undefined ? {} : { by }) });
        }
        people.push({ handle: e.handle, name: e.name, ...(username === undefined ? {} : { username }), createdAt: e.createdAt, comments });
      }
    }

    const value: BrainExport = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: now(),
      brain,
      counts: { facts: facts.length, categories: categories.length, links: [...links.values()].reduce((n, l) => n + l.length, 0), entries: entries.length, inputs: entries.filter((e) => e.kind === 'input').length, ...(people === undefined ? {} : { people: people.length, comments: people.reduce((n, p) => n + p.comments.length, 0) }) },
      categories,
      facts,
      ledger: entries,
      ...(people === undefined ? {} : { people }),
      ...(editions === undefined ? {} : { editions }),
    };
    return { ok: true, value };
  } catch {
    return refuse('FAILED', 'the brain could not be exported');
  } finally {
    for (const close of closers.reverse()) {
      try {
        await close();
      } catch {
        // already closed, or nothing to do
      }
    }
    if (temp !== undefined) rmSync(temp, { recursive: true, force: true });
  }
}
