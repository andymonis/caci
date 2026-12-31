import type { Db } from '../../sqlite/db.js';
import { prepareSchema, type Migration, type PrepareResult } from '../../sqlite/prepare.js';

/** The schema version this component writes, recorded with `PRAGMA user_version`. */
export const USERS_SCHEMA_VERSION = 18;

/** "CaUs": says "this is a CaCi user database" in the file header, so it is never mistaken for the graph database (or any other). */
export const USERS_APPLICATION_ID = 0x43615573;

/**
 * Version 1. The username is stored already lower-cased and the database checks it, so a plain
 * `UNIQUE` is a case-insensitive uniqueness without a collation. `WITHOUT ROWID` keeps the table in
 * primary key order.
 */
const V1: Migration = Object.freeze({
  to: 1,
  creates: Object.freeze(['users']),
  sql: Object.freeze([
    `CREATE TABLE users (
       id TEXT NOT NULL PRIMARY KEY,
       username TEXT NOT NULL UNIQUE CHECK (username <> '' AND username = lower(username)),
       display_name TEXT NOT NULL,
       email TEXT,
       role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
       password_hash TEXT NOT NULL,
       created_at INTEGER NOT NULL,
       updated_at INTEGER NOT NULL
     ) WITHOUT ROWID`,
    'CREATE INDEX users_by_role ON users (role)',
  ]),
});

/**
 * Version 2: sessions. Only the SHA-256 of a token is stored. A trigger removes a user's sessions
 * when the user goes, so no store has to remember to; sessions deliberately have no foreign key,
 * so the session store works without a user row (the controller is what knows about users).
 */
const V2: Migration = Object.freeze({
  to: 2,
  creates: Object.freeze(['sessions']),
  sql: Object.freeze([
    `CREATE TABLE sessions (
       token_hash TEXT NOT NULL PRIMARY KEY,
       user_id TEXT NOT NULL,
       created_at INTEGER NOT NULL,
       last_used_at INTEGER NOT NULL
     ) WITHOUT ROWID`,
    'CREATE INDEX sessions_by_user ON sessions (user_id, last_used_at)',
    `CREATE TRIGGER sessions_end_with_user AFTER DELETE ON users
     BEGIN
       DELETE FROM sessions WHERE user_id = old.id;
     END`,
  ]),
});

/**
 * Version 3: circles (R-004). They live in this file, beside the accounts, so that deleting an
 * account can remove its memberships in the same transaction. Memberships and invitations belong to
 * a circle and go with it (`ON DELETE CASCADE`); they deliberately have no foreign key to `users`,
 * so the circle store works without a user row (the controller is what knows about users).
 * Invitation names are stored lower-cased and the database checks it, as for usernames. All ids are
 * plain ASCII, so SQLite's binary text order is the code-unit order the stores promise.
 */
const V3: Migration = Object.freeze({
  to: 3,
  creates: Object.freeze(['circles', 'circle_members', 'circle_invitations']),
  sql: Object.freeze([
    `CREATE TABLE circles (
       id TEXT NOT NULL PRIMARY KEY,
       name TEXT NOT NULL,
       description TEXT,
       created_at INTEGER NOT NULL,
       updated_at INTEGER NOT NULL
     ) WITHOUT ROWID`,
    `CREATE TABLE circle_members (
       circle_id TEXT NOT NULL REFERENCES circles (id) ON DELETE CASCADE,
       user_id TEXT NOT NULL,
       role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'member', 'observer')),
       joined_at INTEGER NOT NULL,
       PRIMARY KEY (circle_id, user_id)
     ) WITHOUT ROWID`,
    'CREATE INDEX circle_members_by_user ON circle_members (user_id, circle_id)',
    `CREATE TABLE circle_invitations (
       id TEXT NOT NULL PRIMARY KEY,
       circle_id TEXT NOT NULL REFERENCES circles (id) ON DELETE CASCADE,
       username TEXT NOT NULL CHECK (username <> '' AND username = lower(username)),
       role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'member', 'observer')),
       invited_by TEXT NOT NULL,
       created_at INTEGER NOT NULL,
       expires_at INTEGER NOT NULL,
       UNIQUE (circle_id, username)
     ) WITHOUT ROWID`,
    'CREATE INDEX circle_invitations_by_name ON circle_invitations (username, id)',
    'CREATE INDEX circle_invitations_by_inviter ON circle_invitations (invited_by)',
    'CREATE INDEX circle_invitations_by_expiry ON circle_invitations (expires_at)',
  ]),
});

/**
 * Version 4: when an account is deleted, whoever deletes it, its place in every circle goes with it
 * in the same transaction. This is the same thing as the circle store's `removeUser` (the two are
 * tested against each other): a circle the person solely owned passes to its longest-standing
 * manager, else member, else observer (the earliest join, then the lowest user id) or, if nobody
 * else is in it, ceases to exist; their memberships go; and so do the invitations addressed to their
 * username or sent by them. The steps run in this order, and the order matters: the heir is chosen
 * while the person is still a member, and the circle is dissolved while they are still its only one.
 */
const V4: Migration = Object.freeze({
  to: 4,
  creates: Object.freeze([]),
  sql: Object.freeze([
    `CREATE TRIGGER circles_leave_with_user AFTER DELETE ON users
     BEGIN
       UPDATE circle_members SET role = 'owner'
        WHERE (circle_id, user_id) IN (
          SELECT m.circle_id,
                 (SELECT h.user_id FROM circle_members h
                   WHERE h.circle_id = m.circle_id AND h.user_id <> old.id
                   ORDER BY CASE h.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, h.joined_at, h.user_id
                   LIMIT 1)
            FROM circle_members m
           WHERE m.user_id = old.id AND m.role = 'owner'
             AND (SELECT count(*) FROM circle_members o WHERE o.circle_id = m.circle_id AND o.role = 'owner') = 1);
       DELETE FROM circles
        WHERE id IN (SELECT circle_id FROM circle_members WHERE user_id = old.id)
          AND NOT EXISTS (SELECT 1 FROM circle_members o WHERE o.circle_id = circles.id AND o.user_id <> old.id);
       DELETE FROM circle_members WHERE user_id = old.id;
       DELETE FROM circle_invitations WHERE username = old.username OR invited_by = old.id;
     END`,
  ]),
});

/**
 * Version 5 (R-008): what one person shares with one other member of a circle. One row per pair, holding the
 * categories as a JSON array (JSON text keeps any category id exactly, even one with a lone surrogate, which a
 * plain text column would not), so replacing a grant is one statement. The row goes with its circle (the cascade)
 * and, in a trigger, with either person's membership row, so **a grant never outlives a membership**, whoever
 * deletes the membership: leaving, removal, or the account-deletion trigger of version 4. Like memberships,
 * grants have no foreign key to `users`.
 */
const V5: Migration = Object.freeze({
  to: 5,
  creates: Object.freeze(['circle_grants']),
  sql: Object.freeze([
    `CREATE TABLE circle_grants (
       circle_id TEXT NOT NULL REFERENCES circles (id) ON DELETE CASCADE,
       owner_id TEXT NOT NULL,
       grantee_id TEXT NOT NULL,
       categories TEXT NOT NULL CHECK (json_valid(categories) AND json_array_length(categories) > 0),
       updated_at INTEGER NOT NULL,
       PRIMARY KEY (circle_id, owner_id, grantee_id),
       CHECK (owner_id <> grantee_id)
     ) WITHOUT ROWID`,
    'CREATE INDEX circle_grants_by_grantee ON circle_grants (circle_id, grantee_id, owner_id)',
    `CREATE TRIGGER circle_grants_end_with_member AFTER DELETE ON circle_members
     BEGIN
       DELETE FROM circle_grants WHERE circle_id = old.circle_id AND (owner_id = old.user_id OR grantee_id = old.user_id);
     END`,
  ]),
});

/**
 * Version 6: the change log (R-014). One row per change to a brain: when, which scope (a person's own brain or one circle's),
 * who, what happened, and for a removal what the thing was called. The text columns hold JSON text, so any id or title is kept
 * exactly (a lone surrogate included, which a plain text column would not). Entries go with their circle (a trigger on the
 * circle row) and a person's own entries go with their account (a trigger on the user row), so deleting either, by any route,
 * leaves no entries behind. Like memberships, entries have no foreign key to `users`.
 */
const V6: Migration = Object.freeze({
  to: 6,
  creates: Object.freeze(['ledger']),
  sql: Object.freeze([
    `CREATE TABLE ledger (
       id TEXT NOT NULL PRIMARY KEY,
       at INTEGER NOT NULL CHECK (at >= 0),
       scope_kind TEXT NOT NULL CHECK (scope_kind IN ('personal', 'circle')),
       scope_id TEXT NOT NULL,
       actor TEXT NOT NULL,
       action TEXT NOT NULL CHECK (action IN ('added', 'updated', 'removed')),
       kind TEXT NOT NULL CHECK (kind IN ('item', 'category')),
       subject TEXT NOT NULL CHECK (json_valid(subject)),
       title TEXT CHECK (title IS NULL OR json_valid(title)),
       summary TEXT CHECK (summary IS NULL OR json_valid(summary)),
       proposal_id TEXT NOT NULL
     ) WITHOUT ROWID`,
    'CREATE INDEX ledger_by_scope ON ledger (scope_kind, scope_id, at DESC, id DESC)',
    'CREATE INDEX ledger_by_time ON ledger (at)',
    `CREATE TRIGGER ledger_ends_with_circle AFTER DELETE ON circles
     BEGIN
       DELETE FROM ledger WHERE scope_kind = 'circle' AND scope_id = old.id;
     END`,
    `CREATE TRIGGER ledger_ends_with_user AFTER DELETE ON users
     BEGIN
       DELETE FROM ledger WHERE scope_kind = 'personal' AND scope_id = old.id;
     END`,
  ]),
});

/**
 * Version 7: the text of an update as sent (R-017). The ledger gains the kind `input` and a `text` column. SQLite cannot change a
 * CHECK, so the table is rebuilt: the two triggers that refer to it are dropped first (renaming a table while a trigger names a
 * table that no longer exists is an error), the rows are copied unchanged, and the indexes and triggers are made again.
 */
const V7: Migration = Object.freeze({
  to: 7,
  creates: Object.freeze([]),
  sql: Object.freeze([
    'DROP TRIGGER ledger_ends_with_circle',
    'DROP TRIGGER ledger_ends_with_user',
    `CREATE TABLE ledger_v7 (
       id TEXT NOT NULL PRIMARY KEY,
       at INTEGER NOT NULL CHECK (at >= 0),
       scope_kind TEXT NOT NULL CHECK (scope_kind IN ('personal', 'circle')),
       scope_id TEXT NOT NULL,
       actor TEXT NOT NULL,
       action TEXT NOT NULL CHECK (action IN ('added', 'updated', 'removed')),
       kind TEXT NOT NULL CHECK (kind IN ('item', 'category', 'input')),
       subject TEXT NOT NULL CHECK (json_valid(subject)),
       title TEXT CHECK (title IS NULL OR json_valid(title)),
       summary TEXT CHECK (summary IS NULL OR json_valid(summary)),
       text TEXT CHECK (text IS NULL OR json_valid(text)),
       proposal_id TEXT NOT NULL,
       CHECK ((kind = 'input') = (text IS NOT NULL))
     ) WITHOUT ROWID`,
    'INSERT INTO ledger_v7 (id, at, scope_kind, scope_id, actor, action, kind, subject, title, summary, proposal_id) SELECT id, at, scope_kind, scope_id, actor, action, kind, subject, title, summary, proposal_id FROM ledger',
    'DROP TABLE ledger',
    'ALTER TABLE ledger_v7 RENAME TO ledger',
    'CREATE INDEX ledger_by_scope ON ledger (scope_kind, scope_id, at DESC, id DESC)',
    'CREATE INDEX ledger_by_time ON ledger (at)',
    `CREATE TRIGGER ledger_ends_with_circle AFTER DELETE ON circles
     BEGIN
       DELETE FROM ledger WHERE scope_kind = 'circle' AND scope_id = old.id;
     END`,
    `CREATE TRIGGER ledger_ends_with_user AFTER DELETE ON users
     BEGIN
       DELETE FROM ledger WHERE scope_kind = 'personal' AND scope_id = old.id;
     END`,
  ]),
});

/**
 * Version 8: agent tokens (R-022). Only the SHA-256 of a token is stored, as for sessions. The scopes are a JSON array (checked to
 * be valid JSON; their shape is the store's rule). A trigger removes a person's tokens when the user row goes, whoever deletes it;
 * like sessions, tokens have no foreign key, so the store works without a user row.
 */
const V8: Migration = Object.freeze({
  to: 8,
  creates: Object.freeze(['agent_tokens']),
  sql: Object.freeze([
    `CREATE TABLE agent_tokens (
       token_hash TEXT NOT NULL PRIMARY KEY,
       id TEXT NOT NULL UNIQUE,
       user_id TEXT NOT NULL,
       name TEXT NOT NULL CHECK (name <> ''),
       scopes TEXT NOT NULL CHECK (json_valid(scopes) AND json_type(scopes) = 'array'),
       checks INTEGER NOT NULL CHECK (checks IN (0, 1)),
       created_at INTEGER NOT NULL,
       expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
       last_used_at INTEGER
     ) WITHOUT ROWID`,
    'CREATE INDEX agent_tokens_by_user ON agent_tokens (user_id, created_at DESC, id DESC)',
    'CREATE INDEX agent_tokens_by_expiry ON agent_tokens (expires_at)',
    `CREATE TRIGGER agent_tokens_end_with_user AFTER DELETE ON users
     BEGIN
       DELETE FROM agent_tokens WHERE user_id = old.id;
     END`,
  ]),
});

/**
 * Version 9: join links and join requests (R-023). Only the SHA-256 of a link's token is stored. Both tables belong to their circle
 * with `ON DELETE CASCADE`. They have no foreign key to `users`, so the stores work without a user row; a trigger removes a person's
 * waiting requests when their user row goes, whoever deletes it. A request copies the link's role and has no reference to the link,
 * so revoking a link leaves the requests already made.
 */
const V9: Migration = Object.freeze({
  to: 9,
  creates: Object.freeze(['circle_join_links', 'circle_join_requests']),
  sql: Object.freeze([
    `CREATE TABLE circle_join_links (
       id TEXT NOT NULL PRIMARY KEY,
       circle_id TEXT NOT NULL REFERENCES circles (id) ON DELETE CASCADE,
       token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
       role TEXT NOT NULL CHECK (role IN ('member', 'observer')),
       label TEXT NOT NULL,
       created_by TEXT NOT NULL,
       created_at INTEGER NOT NULL,
       expires_at INTEGER NOT NULL,
       max_uses INTEGER NOT NULL CHECK (max_uses BETWEEN 1 AND 100),
       uses INTEGER NOT NULL DEFAULT 0 CHECK (uses >= 0 AND uses <= max_uses),
       approval INTEGER NOT NULL CHECK (approval IN (0, 1))
     ) WITHOUT ROWID`,
    'CREATE INDEX circle_join_links_by_circle ON circle_join_links (circle_id, id)',
    `CREATE TABLE circle_join_requests (
       id TEXT NOT NULL PRIMARY KEY,
       circle_id TEXT NOT NULL REFERENCES circles (id) ON DELETE CASCADE,
       user_id TEXT NOT NULL,
       role TEXT NOT NULL CHECK (role IN ('member', 'observer')),
       created_at INTEGER NOT NULL,
       expires_at INTEGER NOT NULL,
       UNIQUE (circle_id, user_id)
     ) WITHOUT ROWID`,
    'CREATE INDEX circle_join_requests_by_user ON circle_join_requests (user_id, id)',
    `CREATE TRIGGER circle_join_requests_end_with_user AFTER DELETE ON users
     BEGIN
       DELETE FROM circle_join_requests WHERE user_id = old.id;
     END`,
  ]),
});

/**
 * Version 10: usage metering (R-024). One row per model attempt. There is no column that could hold text (D8). `user_id` is null
 * once the account is gone: a trigger clears it when the user row goes, whoever deletes it, and the rest of the row stays (D11).
 * The day is not stored: reports group by the UTC date of `at`. A circle scope has the circle's id; a personal one has none.
 * The table has no foreign key, so the store works without a user row or a circle row.
 */
const V10: Migration = Object.freeze({
  to: 10,
  creates: Object.freeze(['usage']),
  sql: Object.freeze([
    `CREATE TABLE usage (
       id INTEGER PRIMARY KEY,
       at INTEGER NOT NULL CHECK (at >= 0),
       user_id TEXT CHECK (user_id IS NULL OR (length(user_id) = 17 AND substr(user_id, 1, 1) = 'u')),
       capability TEXT NOT NULL CHECK (capability IN ('categorise', 'status', 'check', 'agent-check')),
       scope_kind TEXT NOT NULL CHECK (scope_kind IN ('personal', 'circle')),
       scope_id TEXT NOT NULL,
       model TEXT NOT NULL CHECK (model <> ''),
       attempt INTEGER NOT NULL CHECK (attempt IN (1, 2)),
       input_tokens INTEGER NOT NULL CHECK (input_tokens BETWEEN 0 AND 1000000000),
       output_tokens INTEGER NOT NULL CHECK (output_tokens BETWEEN 0 AND 1000000000),
       cache_read_tokens INTEGER NOT NULL CHECK (cache_read_tokens >= 0),
       cache_creation_tokens INTEGER NOT NULL CHECK (cache_creation_tokens >= 0),
       result TEXT NOT NULL CHECK (result IN ('ok', 'rejected', 'timeout', 'rate_limited', 'refused', 'bad_output', 'model_error', 'config', 'cancelled')),
       latency_ms INTEGER NOT NULL CHECK (latency_ms BETWEEN 0 AND 86400000),
       CHECK (cache_read_tokens + cache_creation_tokens <= input_tokens),
       CHECK ((scope_kind = 'personal' AND scope_id = '') OR (scope_kind = 'circle' AND scope_id <> ''))
     )`,
    'CREATE INDEX usage_by_time ON usage (at)',
    'CREATE INDEX usage_by_user ON usage (user_id)',
    `CREATE TRIGGER usage_clears_user AFTER DELETE ON users
     BEGIN
       UPDATE usage SET user_id = NULL WHERE user_id = old.id;
     END`,
  ]),
});

/**
 * Version 11: fact resolutions (R-025). One row per person per fact: "I have dealt with this". There is no column that could hold
 * text from the fact (VR-NFR-01): only ids, the verb and the time. A person's rows go when their user row goes and a circle's rows
 * go when the circle goes, whoever deletes it, by trigger. The table has no foreign key (the fact lives in another database), so the
 * store works without a user row or a circle row. The cap of 2,000 per person is enforced by the store, in its write transaction.
 */
const V11: Migration = Object.freeze({
  to: 11,
  creates: Object.freeze(['fact_resolutions']),
  sql: Object.freeze([
    `CREATE TABLE fact_resolutions (
       user_id TEXT NOT NULL CHECK (length(user_id) = 17 AND substr(user_id, 1, 1) = 'u'),
       scope_kind TEXT NOT NULL CHECK (scope_kind IN ('personal', 'circle')),
       scope_id TEXT NOT NULL,
       fact_id TEXT NOT NULL CHECK (length(fact_id) BETWEEN 1 AND 256),
       verb TEXT NOT NULL CHECK (length(verb) BETWEEN 1 AND 20 AND verb NOT GLOB '*[^a-z0-9-]*'),
       at INTEGER NOT NULL CHECK (at >= 0),
       PRIMARY KEY (user_id, scope_kind, scope_id, fact_id),
       CHECK ((scope_kind = 'personal' AND scope_id = '') OR (scope_kind = 'circle' AND length(scope_id) = 17 AND substr(scope_id, 1, 1) = 'c'))
     ) WITHOUT ROWID`,
    'CREATE INDEX fact_resolutions_by_fact ON fact_resolutions (scope_kind, scope_id, fact_id)',
    `CREATE TRIGGER fact_resolutions_clear_user AFTER DELETE ON users
     BEGIN
       DELETE FROM fact_resolutions WHERE user_id = old.id;
     END`,
    `CREATE TRIGGER fact_resolutions_clear_circle AFTER DELETE ON circles
     BEGIN
       DELETE FROM fact_resolutions WHERE scope_kind = 'circle' AND scope_id = old.id;
     END`,
  ]),
});

/**
 * Version 12: the agent token's resolve flag (R-025 D13). A token made before this has the flag off, so nothing an agent may do
 * changes for an existing key: it can still only read. The flag allows the three verb tools and nothing that edits a circle brain.
 */
const V12: Migration = Object.freeze({
  to: 12,
  sql: Object.freeze(['ALTER TABLE agent_tokens ADD COLUMN resolve INTEGER NOT NULL DEFAULT 0 CHECK (resolve IN (0, 1))']),
});

/**
 * Version 13: the ledger action `superseded` (R-027 D13), for a fact a later fact replaced and the brain keeps as an earlier
 * version. SQLite cannot change a CHECK, so the table is rebuilt as in version 7: the triggers that name it are dropped first,
 * the rows are copied unchanged, and the indexes and triggers are made again.
 */
const V13: Migration = Object.freeze({
  to: 13,
  creates: Object.freeze([]),
  sql: Object.freeze([
    'DROP TRIGGER ledger_ends_with_circle',
    'DROP TRIGGER ledger_ends_with_user',
    `CREATE TABLE ledger_v13 (
       id TEXT NOT NULL PRIMARY KEY,
       at INTEGER NOT NULL CHECK (at >= 0),
       scope_kind TEXT NOT NULL CHECK (scope_kind IN ('personal', 'circle')),
       scope_id TEXT NOT NULL,
       actor TEXT NOT NULL,
       action TEXT NOT NULL CHECK (action IN ('added', 'updated', 'removed', 'superseded')),
       kind TEXT NOT NULL CHECK (kind IN ('item', 'category', 'input')),
       subject TEXT NOT NULL CHECK (json_valid(subject)),
       title TEXT CHECK (title IS NULL OR json_valid(title)),
       summary TEXT CHECK (summary IS NULL OR json_valid(summary)),
       text TEXT CHECK (text IS NULL OR json_valid(text)),
       proposal_id TEXT NOT NULL,
       CHECK ((kind = 'input') = (text IS NOT NULL))
     ) WITHOUT ROWID`,
    'INSERT INTO ledger_v13 (id, at, scope_kind, scope_id, actor, action, kind, subject, title, summary, text, proposal_id) SELECT id, at, scope_kind, scope_id, actor, action, kind, subject, title, summary, text, proposal_id FROM ledger',
    'DROP TABLE ledger',
    'ALTER TABLE ledger_v13 RENAME TO ledger',
    'CREATE INDEX ledger_by_scope ON ledger (scope_kind, scope_id, at DESC, id DESC)',
    'CREATE INDEX ledger_by_time ON ledger (at)',
    `CREATE TRIGGER ledger_ends_with_circle AFTER DELETE ON circles
     BEGIN
       DELETE FROM ledger WHERE scope_kind = 'circle' AND scope_id = old.id;
     END`,
    `CREATE TRIGGER ledger_ends_with_user AFTER DELETE ON users
     BEGIN
       DELETE FROM ledger WHERE scope_kind = 'personal' AND scope_id = old.id;
     END`,
  ]),
});

/**
 * Version 14: who sees what in a circle's brain (R-030 D6). A circle made before this is `shared`, so every member of it still sees
 * everything. The store always names the column, so the default is only for the circles that were already there.
 */
const V14: Migration = Object.freeze({
  to: 14,
  sql: Object.freeze(["ALTER TABLE circles ADD COLUMN visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('individual', 'shared'))"]),
});

/**
 * Version 15: entries (R-030 D7), the people taking part in a circle's event. One table holds an entry's handle, the name organisers use
 * and the account linked to it. `name_key` is the name as it is compared, so one name is one entry in a circle. Entries go with their
 * circle; when an account goes they stay, linked to nobody. Both are triggers, whoever deletes the row, and there is no foreign key, so
 * the store works without a circle row or a user row.
 */
const V15: Migration = Object.freeze({
  to: 15,
  creates: Object.freeze(['circle_entries']),
  sql: Object.freeze([
    `CREATE TABLE circle_entries (
       circle_id TEXT NOT NULL,
       handle TEXT NOT NULL CHECK (handle GLOB '[a-z]*_[a-z0-9][a-z0-9][a-z0-9][a-z0-9][a-z0-9][a-z0-9]'),
       name TEXT NOT NULL CHECK (name <> ''),
       name_key TEXT NOT NULL CHECK (name_key <> ''),
       user_id TEXT,
       created_at INTEGER NOT NULL,
       PRIMARY KEY (circle_id, handle),
       UNIQUE (circle_id, name_key)
     ) WITHOUT ROWID`,
    'CREATE INDEX circle_entries_by_user ON circle_entries (user_id, circle_id)',
    `CREATE TRIGGER circle_entries_end_with_circle AFTER DELETE ON circles
     BEGIN
       DELETE FROM circle_entries WHERE circle_id = old.id;
     END`,
    `CREATE TRIGGER circle_entries_clear_user AFTER DELETE ON users
     BEGIN
       UPDATE circle_entries SET user_id = NULL WHERE user_id = old.id;
     END`,
  ]),
});

/**
 * Version 16: comments on an entry (R-030 D18). They go with their circle, and stay without a writer when the writer's account goes, by
 * trigger, as entries do. Nothing here is ever sent to a model or kept in a graph.
 */
const V16: Migration = Object.freeze({
  to: 16,
  creates: Object.freeze(['circle_entry_notes']),
  sql: Object.freeze([
    `CREATE TABLE circle_entry_notes (
       id TEXT NOT NULL PRIMARY KEY,
       circle_id TEXT NOT NULL,
       handle TEXT NOT NULL,
       text TEXT NOT NULL CHECK (text <> ''),
       user_id TEXT,
       at INTEGER NOT NULL
     ) WITHOUT ROWID`,
    'CREATE INDEX circle_entry_notes_by_entry ON circle_entry_notes (circle_id, handle)',
    'CREATE INDEX circle_entry_notes_by_user ON circle_entry_notes (user_id)',
    `CREATE TRIGGER circle_entry_notes_end_with_circle AFTER DELETE ON circles
     BEGIN
       DELETE FROM circle_entry_notes WHERE circle_id = old.id;
     END`,
    `CREATE TRIGGER circle_entry_notes_clear_user AFTER DELETE ON users
     BEGIN
       UPDATE circle_entry_notes SET user_id = NULL WHERE user_id = old.id;
     END`,
  ]),
});

/**
 * Version 17: circles that repeat, and their editions (R-029 D4, D6, D15). A circle made before this does not repeat. A weekday goes with
 * `weekly` and only with it; an edition's label has one of the three forms of D6 and goes with its circle, by trigger, as entries do.
 */
const V17: Migration = Object.freeze({
  to: 17,
  creates: Object.freeze(['circle_editions']),
  sql: Object.freeze([
    "ALTER TABLE circles ADD COLUMN repeats TEXT NOT NULL DEFAULT 'no' CHECK (repeats IN ('no', 'weekly', 'monthly', 'yearly'))",
    // a CHECK that comes out NULL passes, and \`NULL IN (...)\` is NULL: hence \`IS NOT NULL\` first, and a CASE that is never NULL
    `ALTER TABLE circles ADD COLUMN weekday TEXT CHECK (CASE WHEN repeats = 'weekly'
       THEN weekday IS NOT NULL AND weekday IN ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')
       ELSE weekday IS NULL END)`,
    `CREATE TABLE circle_editions (
       circle_id TEXT NOT NULL,
       label TEXT NOT NULL CHECK (label GLOB '[0-9][0-9][0-9][0-9]' OR label GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' OR label GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
       date TEXT CHECK (date IS NULL OR date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
       created_at INTEGER NOT NULL,
       PRIMARY KEY (circle_id, label)
     ) WITHOUT ROWID`,
    `CREATE TRIGGER circle_editions_end_with_circle AFTER DELETE ON circles
     BEGIN
       DELETE FROM circle_editions WHERE circle_id = old.id;
     END`,
  ]),
});

/**
 * Version 18: the ledger actions `closed` and `reopened` (R-031 D24), for a task, a question or a payment request finished for everyone,
 * and opened again. The table is rebuilt as in version 13.
 */
const V18: Migration = Object.freeze({
  to: 18,
  creates: Object.freeze([]),
  sql: Object.freeze([
    'DROP TRIGGER ledger_ends_with_circle',
    'DROP TRIGGER ledger_ends_with_user',
    `CREATE TABLE ledger_v18 (
       id TEXT NOT NULL PRIMARY KEY,
       at INTEGER NOT NULL CHECK (at >= 0),
       scope_kind TEXT NOT NULL CHECK (scope_kind IN ('personal', 'circle')),
       scope_id TEXT NOT NULL,
       actor TEXT NOT NULL,
       action TEXT NOT NULL CHECK (action IN ('added', 'updated', 'removed', 'superseded', 'closed', 'reopened')),
       kind TEXT NOT NULL CHECK (kind IN ('item', 'category', 'input')),
       subject TEXT NOT NULL CHECK (json_valid(subject)),
       title TEXT CHECK (title IS NULL OR json_valid(title)),
       summary TEXT CHECK (summary IS NULL OR json_valid(summary)),
       text TEXT CHECK (text IS NULL OR json_valid(text)),
       proposal_id TEXT NOT NULL,
       CHECK ((kind = 'input') = (text IS NOT NULL))
     ) WITHOUT ROWID`,
    'INSERT INTO ledger_v18 (id, at, scope_kind, scope_id, actor, action, kind, subject, title, summary, text, proposal_id) SELECT id, at, scope_kind, scope_id, actor, action, kind, subject, title, summary, text, proposal_id FROM ledger',
    'DROP TABLE ledger',
    'ALTER TABLE ledger_v18 RENAME TO ledger',
    'CREATE INDEX ledger_by_scope ON ledger (scope_kind, scope_id, at DESC, id DESC)',
    'CREATE INDEX ledger_by_time ON ledger (at)',
    `CREATE TRIGGER ledger_ends_with_circle AFTER DELETE ON circles
     BEGIN
       DELETE FROM ledger WHERE scope_kind = 'circle' AND scope_id = old.id;
     END`,
    `CREATE TRIGGER ledger_ends_with_user AFTER DELETE ON users
     BEGIN
       DELETE FROM ledger WHERE scope_kind = 'personal' AND scope_id = old.id;
     END`,
  ]),
});

export const USERS_MIGRATIONS: readonly Migration[] = Object.freeze([V1, V2, V3, V4, V5, V6, V7, V8, V9, V10, V11, V12, V13, V14, V15, V16, V17, V18]);

export function prepareUsersDatabase(db: Db): PrepareResult {
  return prepareSchema(db, { applicationId: USERS_APPLICATION_ID, migrations: USERS_MIGRATIONS, foreignCode: 'NOT_A_USERS_DATABASE' });
}
