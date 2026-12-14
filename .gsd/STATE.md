# State

**Milestone:** B3 dated facts complete (R-028, T-391 to T-400, 2026-12-11; every criterion met, $2.45 of $3). Before it B2 the reliable brain (R-027). E1 (sign-up sheets) is paused. Earlier: R1, X1 and every milestone before them.
**Current task:** B4 a larger answer context (T-401 to T-405, planned 2026-12-11) approved with $3 for models (owner, 2026-12-11); T-401 to T-403a done (owner chose 60,000 for both, a check's undated facts capped at 12,000, 2026-12-14); **T-404 waits for the owner's key**: `sh brain-eval-results/b4-paid-run.sh` (git-ignored; 30 Opus answers, about $2.60) with ANTHROPIC_API_KEY set. Other choices: the insurance-quote retrieval miss at 2,000 (Backlog), E1, or the hand checks below.
**Next (needs the owner):** the owner's Chrome hand check of R1 (below). G1 relevant category context (R-021, T-299 to T-304) waits for the owner to confirm R-021's decisions. H1 Parts B and C (T-282 to T-292) are not being pursued since the 2026-11-06 direction change (CaCi is the brain, not a reminder engine); R-020 is withdrawn; R-019 (a better long-term view for an agent surface) is linked in `spec.md` but not planned.
**Last updated:** 2026-12-14 (B4 to T-403a)

## Position
CaCi (package `bipartite-graph`; TypeScript, Node 22.13+, SQLite via `node:sqlite`) is a bipartite graph store plus the layers above it: LLM capabilities (`categorise`, `status`, controlled by text files in `controls/`), the capture and CaCi controllers, users, circles, scopes, sharing, ledger, usage metering, an agent (MCP, read-only) surface, an HTTP API, the service (wiring, CLI commands) and two plain-JS web apps (`/` everyday app, `/admin` back office). It runs on the owner's Raspberry Pi for the owner and family. `npm run gate` (tsc, eslint, vitest, API Extractor on every entry point) is green: 333 files, about 10,005 tests at R1's close.

The full history, task by task, is in `.gsd/LOG.md` (not imported automatically). The task queue is `.gsd/PLAN.md`; product intent is `spec.md` and `specs/R-001` to `R-025`.

## Standing decisions (short form; reasoning in LOG.md)
- Stack: npm, Vitest, ESLint flat config, `tsc --noEmit`, Zod (the one runtime dependency); the Anthropic SDK is an optional peer dependency; `node:sqlite` behind one wrapper in `src/sqlite/`.
- Graph store adapters are deliberately dumb; the core cascades and enforces integrity. Ordering contract: ids in UTF-16 code-unit order.
- Component boundaries are enforced by `src/boundary.test.ts`; only `src/service/` assembles everything; only `src/api/` imports network modules; the LLM component never reads the environment or files (the service and dev tools do).
- LLM: structured output only, a guard on every reply, one bounded repair, the model never writes deletes (the controller builds them), the three message parts (request, context, controls) are separate and the controls text lives in `controls/`. Preview, then approve: nothing the model proposes is written until a person approves it.
- Security posture: session cookie is the only credential (agent tokens only on `/mcp`), tokens stored as hashes, strict input (unknown fields refused by name), non-members and strangers get the same not-found as a made-up id, role re-read on every request, no secret in any config object, log or response.
- Brain (2026-12-10, R-027): replaced facts are kept as history, not deleted (reverses R-014 D1); a note that would overwrite a confirmed fact or revive a superseded value is asked about unless it starts with `!` (still previewed); no limit on facts in a brain and no request reads a whole brain; answer context chosen through the categories; model spending per milestone capped by the owner (B2 $6, B3 $3), one repeat day to day.
- Models (owner, 2026-12-10): `categorise` and `status` both on `deep` (Opus 5.5), with 60 s and 8,000 output tokens per call for its thinking; Haiku 4.5 for filing was an early optimisation that cost wrong replacements (LOG, the filing model comparison). Cheaper tiers only after measuring. B2 spent about $5.52 of $6; B3 is capped at $3 (R-028 D4).
- The proof of concept holds the owner's family data; notes go to Anthropic unanonymised. The release gates (pseudonymisation, a data processing agreement, a lawful basis, a risk assessment, a statement of who may use the service) must be met before any wider use.
- Deployment: plain HTTP on the home Wi-Fi, optional private Tailscale away from home, never a public port; `sudo node /opt/caci/app/deploy/run.mjs` updates over SSH with a snapshot first and rollback.

## Blockers / open questions
- The owner's 8 December work (Replay tab, Hydra scenario, story) is committed (`5789ded`). The API key was checked on 2026-12-10 (`npm run llm:try`, one call, answered by Haiku 4.5).
- **R1 hand check not done (T-350):** in Chrome on the real service: Pulse then the number and buttons (`pay`, `clear`, `remove` for an owner only), `/pay 2` typed in both boxes, a mistyped verb filing nothing, focus after each step, the console free of policy violations, and an access key made with the resolve box. The journey test covers the same through the page code only.
- **R1 notes:** `GET /api/facts/verbs` was added to the three routes of the spec so screens can draw buttons from a customised `controls/verbs.json`; schema is now 12 (11 resolutions, 12 the token flag); an agent with the resolve flag and the personal scope can delete facts in the person's own brain (the form says so).
- **Baseline done (T-373b, 2026-12-10, $1.25 of the $3 B2 ceiling; $1.75 left):** saved in `brain-eval-results/baseline-2026-12-10-71ff6f4/` (git-ignored), including the filed brains for `--from-brain`. Main finding: Haiku's wrong replacements, not the context, cause most misses at size 0 (see LOG).
- **users.db is schema 13** (T-379a: the ledger action `superseded`); the Pi's next deploy migrates it, with the usual snapshot first. B3 needs no migration: dates are plain fact data and month categories are ordinary categories.
- **The 2,000-oldest defect is fixed (T-377):** the status context and the filing candidates read newest-first and stop at their caps of 2,000.
- **Owner-run checks not yet done:** the real-model comparisons (`npm run eval -- --capability status|focus`, `npm run brain-eval` with and without `--no-replace`, and with `maxFacts` 1 against 8); the Tailscale hand run on the Pi (the doctor's JSON field names are from memory); a real agent connecting to `/mcp`; the join-link pages in a browser (G3's hand check was not done); `npm run usage` after real use.
- `usage-prices.json` prices only `demo` and Haiku 4.5; Sonnet and Opus calls are reported as unpriced until prices are added.
- Confirm `upsertNode` `replace` semantics (omitted `data` clears) before 1.0.0.
- Privacy: see the release gates above; pseudonymisation is in the Backlog.
- Working tree: `--keep/` (see below) is an ignored stray folder holding a test backup snapshot; deleting it waits for the owner's say.
