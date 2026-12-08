# The CaCi Brain: a bipartite graph for family knowledge — lessons from the PoC

**Date:** 2026-12-08 · @Andy
**Status:** reference; a snapshot of the PoC as of `.gsd/STATE.md` dated 2026-11-25 (milestone R1 complete).
**Living copy:** <https://claude.ai/artifact/G9Eks8sdvzFWuFs4S93hH6> (this file does not follow later edits there).

## Abstract

The production Brain should keep the PoC's core: a strict bipartite graph of facts and categories, behind a dumb storage adapter, written only through model proposals that a person approves. It should change three things: the size of the stored unit, how context is chosen, and where history lives.

CaCi's Brain stores what a person or a family circle knows as **items** (facts) linked to **categories** (people, places, topics), with edges only between the two sides. The PoC has run on a Raspberry Pi for the owner's family since 13 October 2026. It has about 10,000 tests and 26 specifications (R-001 to R-026).

The PoC showed that the store is fast and safe. It also showed that a brain with model-filed facts still answers 5 to 10 points worse than simply replaying the raw notes. Most of that gap is facts lost at filing time. This paper lists the features that earned their place, the evidence for each, and what a production build should keep, change and add.

## The data model

The Brain has four nouns: graph, item, category and edge. Edges join exactly one item to one category, so every hop flips sides. That one rule makes the graph easy to validate, easy to page and easy to explain to a model.

| Element | What it is | Key rules |
| --- | --- | --- |
| Graph | A sealed namespace, one per person or per circle | `graphId` is 1 to 128 plain characters; nothing reads or writes across graphs |
| Item | One fact: `title`, `summary`, `key` ("mum / phone number") in opaque JSON `data` | Caller-supplied id, unique per side; 64 KB data cap |
| Category | A subject or topic the fact is filed under (a person, a place, "medication") | No hierarchy; an id may exist as both an item and a category |
| Edge | Item to category, with optional `weight` and `data` | Item–item and category–category edges fail validation before storage is touched |

**Two endpoints.** `write` takes a versioned JSON mutation (an ordered list of `upsertNode`, `deleteNode`, `link`, `unlink`), applied all-or-nothing. `query` takes a read-only query in four parts: where to start (`from`), how far to walk (`traverse`, depth 0 to 3), what to keep (`filter`) and what shape to return (`subgraph`, `nodes`, `ids`, `count`). Both return a typed `Result` and never throw. A mutation sent to `query`, or a query to `write`, is refused.

**Determinism.** Results always list items first, then categories, each in UTF-16 code-unit order. Paging uses keyset cursors bound to their query, so inserts and deletes between pages never skip or repeat a node. The same query on the same store gives byte-identical output.

**Integrity lives in the core.** Deleting a node removes its edges in the same transaction; `link` fails on a missing end unless `ensureNodes: true`. The adapters do none of this, so behaviour cannot drift between backends.

**Not built yet.** `where` matching on `data`, the set clauses (`all`, `any`, `none`) and the named presets (related items, co-occurrence) are specified (milestone M4b) but refused by name today. The Brain works without them because the application reads whole scopes and ranks in code.

## Architecture

The graph store knows nothing about the model, and the model knows nothing about storage. Only the controller connects them, and a boundary test in the gate enforces it.

```mermaid
flowchart TD
    clients["Clients<br/>Everyday app, back office, a person's own agent over MCP"]
    api["HTTP API and service<br/>Session cookie or agent key; the only network code"]
    ctrl["CaCi and capture controllers<br/>Graph from the session; guard, preview, approve; builds deletes"]
    core["Graph store core<br/>Validates, plans, cascades deletes; write and query; never throws"]
    adapter["Storage adapter<br/>Memory or SQLite; dumb primitives; one conformance suite"]
    graphsdb[("graphs.db<br/>One graph per person or circle: the current view only")]
    llm["LLM component<br/>categorise and status; controls/ files; guarded"]
    usersdb[("users.db<br/>accounts, circles, grants, ledger, resolutions, usage")]

    clients --> api --> ctrl --> core --> adapter --> graphsdb
    ctrl --> llm
    ctrl --> usersdb
```

The store follows a functional core and an imperative shell: pure functions validate and plan, and a thin shell hands the plan to the adapter inside one transaction. An adapter offers only primitives (get, put and delete nodes and edges; list a node's edges; page a partition). All rules, including the delete cascade, sit in the core. The store has no module-level state, one runtime dependency (Zod) and a committed API report that fails the gate on any unplanned change.

## How the model fills the Brain

The model proposes; trusted code decides what is written. A note goes through five steps, and nothing reaches the graph until a person approves the preview.

1. **Propose.** The controller reads the scope's categories and up to 12 **candidate facts**, ranked in code by shared words and matching `key`s. Candidates are shown to the model numbered, without ids.
2. **Categorise.** The model (`categorise`, on Haiku 4.5) splits the note into 1 to 8 facts. Each fact gets a `key`, links to at least one category, and may list candidate numbers it `replaces`.
3. **Guard.** Structured output only. A guard checks every field, lists every problem at once, and allows one bounded repair. The model can only `upsertNode` and `link`, and only with ids the controller minted.
4. **Preview.** The person sees the new facts and the facts they will remove.
5. **Approve.** One atomic write: the controller maps `replaces` numbers to ids and builds the `deleteNode`s itself. Categories left empty are tidied. The ledger records every addition and removal with its text.

**Current view, not history.** A new fact deletes the one it replaces (R-014). The fact-level unit (R-015) means a new phone number replaces only the phone-number fact, not the date of birth stored beside it.

**Controls are data.** Every message to the model has three separate parts: the request, the brain context and the controls. The controls (instructions, wording, limits) are text files in `controls/`, validated at start-up, and the guard is built from the same numbers. They can be tuned and evaluated without a code change.

**Reading.** `status` (Sonnet 5.5, the `balanced` tier, provisional) answers questions and runs the Pulse, Coming up and Long range checks over the person's own brain and every circle brain they can read. It cites numbered facts that the server maps back to their source. Date windows are worked out in code, not by the model.

## Ownership and access

A graph is a namespace, not a security boundary; every access rule sits above the store. This split kept the store small and let sharing change three times without touching it.

| Feature | What it does | Spec |
| --- | --- | --- |
| Personal brain | One graph per person, chosen by the session, never by the client | R-002, R-003 |
| Circles | Groups with four fixed roles (owner, manager, member, observer); invitations and join links | R-004, R-023 |
| Circle brain | A graph owned by a circle; observers read, the other roles capture; each fact stamped with `contributedBy` and `contributedAt` | R-009 |
| Category grants | An owner shares chosen categories of a personal brain read-only with one member; withdrawable | R-008 |
| My Brain | A virtual union of the personal brain and every readable circle brain, with provenance on each result | R-009 |
| Ledger | A review log of each added and removed fact, the text as sent and who sent it; kept 90 days by default | R-014, R-017 |
| Resolution and verbs | `/pay`, `/clear`, `/remove` on an exact fact; a private per-person record hides it from that person's checks only | R-025 |
| Agent access | Personal access keys; read tools over MCP, verb tools behind a `resolve` flag | R-022, R-025 |

**Security posture.** A session cookie is the only credential (agent keys only on `/mcp`). Roles are re-read on every request. A stranger, a non-member and a made-up id all get the same not-found answer. Inputs are strict: unknown fields are refused by name.

**The overlay pattern.** Resolution is stored beside the graph, not in it, so one person's "done" never changes what the rest of the circle sees. The ledger, usage metering and the planned sign-up sheets follow the same pattern: per-person or operational state lives in `users.db`, while `graphs.db` holds only the shared current view.

## What the PoC proved, and its limits

The store is not the problem: it is fast, correct and portable. The open question is the quality of what the model files into it.

**The store is fast enough.** On SQLite at the NFR-05 scale (10,000 items, 1,000 categories, 100,000 edges; one laptop, seed 1, 6 October 2026):

| Operation | p50 (ms) | p95 (ms) |
| --- | --- | --- |
| Items of one category, page of 50 | 8.5 | 14.8 |
| Categories of one item | 0.30 | 0.38 |
| First page of a 5,000-item hub category | 96 | 102 |
| One single-op write | 0.08 | 0.16 |
| One 1,000-op write | 35 | 49 |
| `describeGraph` (counts the whole graph) | 525 | 571 |

The 20 ms lookup target is met. Two known costs: a depth-1 query reads a whole category before paging it, and `describeGraph` is linear in graph size. The three-clause set query is unmeasured because M4b is not built.

**The store is portable and correct.** The memory adapter, the SQLite adapter and an independently written test adapter all pass one conformance suite, which also catches 35 deliberately broken adapters. Durability, rollback and kill tests pass on files.

**The safety model held.** Through two months of family use and a security review at the close of each milestone, every capability kept the rule that the model never writes a delete.

**Answer quality is behind plain replay.** The brain-eval (R-013) files invented, dated notes into a real graph and asks questions. It compares the brain against replaying every raw note in time order. The first real run (14 October 2026, 792 answers, re-scored 19 October) gave:

| Answering model | Brain pass rate | Replay pass rate | Brain minus replay |
| --- | --- | --- | --- |
| fast (Haiku 4.5) | 86% | 96% | −10 pp |
| balanced (Sonnet) | 89% | 96% | −8 pp |
| deep (Opus) | 87% | 92% | −5 pp |

Replay recall was 100%; brain recall 89 to 93%. Brain failures split between facts lost at filing (5 to 6 per model) and lost in the answer (1 to 8). Retractions were the weakest kind in both arms (56 to 67%). An old value was given as current in only 3 to 6% of answers.

**Limits of the evidence.** V1 (replace on update) and F1 (fact-level items) were built to close that gap, but the owner's real before-and-after runs have not been done. The real-model tier comparison, a real agent on `/mcp`, and the Tailscale run are also outstanding. Usage is two people on one Pi.

## Recommendations for a production build

Keep the model and the safety rules as they are; replace the single-process storage; make history and context selection first-class; and gate releases on the brain-eval.

### Keep

| Feature | Why it earned its place |
| --- | --- |
| Strict bipartite graph, no category hierarchy | Simple validation, simple context for the model; no case so far has needed hierarchy |
| Core owns integrity; adapters stay dumb; one conformance suite | Three adapters behave identically; a new backend needs no core change (AC-15) |
| Versioned JSON contracts, Zod as the one source of types and JSON Schema | Agents, MCP and HTTP all speak the same checked format |
| Deterministic order and keyset cursors | Stable paging under change; repeatable tests and evaluations |
| One graph per person or circle; access control above the store | Sharing changed three times (R-008, R-009, R-025) without a store change |
| Propose, guard, preview, approve; controller mints ids and builds deletes | The model cannot reach data it was not shown or delete anything |
| Fact items with a `key`; replace by number | A changed value removes only its own fact |
| Controls as validated files; three-part messages | Prompt changes are tested with `--controls` before deploy |
| Per-person overlays (resolution) outside the shared graph | One person's view changes without rewriting the circle's facts |
| Brain-eval against a replay baseline | The only measure that says whether the graph beats raw text |

### Change

| PoC choice | Problem in production | Recommendation |
| --- | --- | --- |
| `node:sqlite`, one connection, serialised transactions, one process | No horizontal scale; driver marked experimental | A server database (for example Postgres) behind the same adapter interface, proven by the conformance suite |
| Node ids as UTF-16 big-endian blobs to match JavaScript order | A workaround for SQLite collation | Restrict node ids to ASCII (the controller already mints them), so byte order equals code-unit order in any database |
| Graph in `graphs.db`, ledger in `users.db`; a failed ledger append is only reported (R-014 D16) | Change log can miss a change | Write graph changes and their log entries in one transaction |
| Current view only; ledger kept 90 days | A wrong replacement cannot be undone from data | Keep an append-only log of applied mutations (already JSON) for audit and restore; keep the context current-view only |
| Category context: first 500 by id, cut to 4,000 characters (R-021) | Relevance depends on the alphabet; duplicates such as `weds-class` beside `wednesday-session` | Rank candidates by relevance to the note, with link counts; build M4b set queries with SQL push-down |
| Depth-1 query reads a whole category; `describeGraph` scans the graph | 100 ms hub pages and 0.5 s counts at 100k edges | Page inside the database; keep counts as maintained totals |
| Pending proposals held in memory | Lost on restart; one process only | Store proposals with an expiry |
| `requestId` accepted but ignored | Retries from phones and agents can file twice | Implement idempotent replay |
| Data unencrypted at rest (file mode 0600) | Health and family data on disk | Encryption at rest, and field-level protection for note text |

### Add

- **The release gates the PoC deferred:** pseudonymisation before any model call, a data processing agreement, a lawful basis, a risk assessment, and a statement of who may use the service.
- **A quality bar:** a production release must not score below replay on the brain-eval, on real-model runs with at least three repeats, including the V1 and F1 before-and-after runs.
- **A hybrid answer path to test:** the ledger already keeps each note's text (R-017). Brain facts plus the most recent raw notes may close the recall gap; measure it as a brain-eval arm.
- **Operations:** the injected logger hook (NFR-09), metrics on filing failures and guard repairs, and the existing usage metering wired to per-account limits.

## Open questions

- [ ] Expected scale: how many graphs, and how many facts per graph? NFR-05 targets 10,000 items and has never been confirmed.
- [ ] Do the V1 and F1 changes close the gap to replay? The owner's real before-and-after runs decide.
- [ ] Should `upsertNode` keep `replace` as its default (omitted `data` clears it) before 1.0.0?
- [ ] Is lexical candidate ranking enough at scale, or does relevance need embeddings? Vector search is a v1 non-goal and would need its own spec.
- [ ] Should a production build keep the per-person and per-circle graph split, or one graph with an owner on each fact?
- [ ] Is a near-duplicate category merge (R-021 Part A2, a human decision) needed once context is relevant?

## References

All in the CaCi repository: `spec.md`; `specs/R-001` (the graph store library), `R-009` (circle brains), `R-013` (brain evaluation), `R-014` (current-view brain), `R-015` (fact-level brain), `R-021` (relevant category context), `R-022` (agent access), `R-025` (verbs and resolution); `.gsd/LOG.md` entries T-066 (SQLite benchmark, 6 October 2026), T-215 (re-scored brain-eval, 19 October 2026); `.gsd/STATE.md` as of 25 November 2026.
