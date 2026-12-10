# The Reliable Brain: History, Retrieval Through the Graph, and No Size Limit — Specification

Dec 10, 2026 · @Andy

**Status: confirmed 2026-12-10.** D1 to D6 are the owner's (2026-12-10, answers to `docs/research/2026-12-10-brain-reliability-analysis.md`). D7 to D24 were proposed; the owner reviewed them and confirmed D12 explicitly ("a mistake can be made and facts may want to be completely removed"); the rest stand as written. Planned as milestone B2 (T-369 to T-390). Part E is an outline only, to be planned after Parts A to D are measured.

## Overview

The brain is CaCi's core feature: it lets a person or a group collate a large, growing body of facts and still get the right answer. The analysis of 10 December found that filing facts is close to reliable on small brains (98.3% with fact-level items), but three things stop the brain being reliable as it grows:

1. **Answers ignore the graph.** The answer context is the newest facts that fit in 12,000 characters. Older facts drop out silently, by estimate after about 60 to 80 facts, which is the same failure as replaying raw notes, only sooner.
2. **Reads are capped at the oldest 2,000 facts.** Ids sort in creation order and both readers stop at 2,000, so past that size new facts never reach an answer or a replacement.
3. **A replaced fact is deleted.** A wrong replacement cannot be undone from the brain, and "did the date move?" cannot be answered.

This specification makes the brain:

- **Keep history.** A replaced fact is marked superseded, not deleted. Answers use current facts; earlier versions are shown with them.
- **Ask before overwriting** a confirmed fact or reviving an old value, unless the note starts with `!`.
- **Choose context through the graph.** Facts are reached from the question's subjects (categories), not by recency.
- **Have no size limit.** No step reads a whole brain; every read is bounded by what the request needs, and it is tested at 10,000 facts.
- **Be measured cheaply.** Scale brains are seeded without a model, a filed brain can be saved and reused, and retrieval is scored in code.

The Hydra Ride (`docs/stories/2026-12-08-hydra-ride.md`) is the test case throughout.

## Decisions

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Owner:** a replaced fact is **kept as history**, marked superseded, not deleted. This reverses R-014 D1 ("current view only"). | Deleting was the wrong direction: it loses data a wrong replacement needs, and the Hydra story needs "the original and the new fact". |
| D2 | **Owner:** the brain is the core feature and is made right first. E1 (sign-up sheets, T-352 to T-368) and the care-circle work are paused; the Hydra Ride is the test case. | A product built on an unreliable brain fails at its core. |
| D3 | **Owner:** **no limit on the number of facts** in a brain. Filing is the compression: it records only the facts that matter. A Pulse or check reads **up to 5 brains**. | The brain's value grows with what it holds; a cap would defeat it. |
| D4 | **Owner:** model spending is capped at **$3 per milestone**. Day-to-day runs use the fast model, one repeat, and only the scenarios that changed; milestone runs use two repeats. | Keep costs low until the brain is close to 100%, accepting less precision. |
| D5 | **Owner:** when a note would replace a **confirmed** fact, or would bring back a value the brain has already superseded, CaCi **asks** instead of replacing. | Scene 7 of the Hydra script: a stale printout must not overwrite the confirmed 9:00 start. |
| D6 | **Owner:** a note that **starts with `!`** asserts its facts: they replace what they replace without the question of D5, and they are marked confirmed. | Lets a person override deliberately ("!Sunday 6 June 2027") without a second step. |
| D7 | **`!` skips the question, not the preview.** The note is still previewed and approved, as every note is (the platform principle). The `!` is removed before the note goes to the model and kept in the ledger text. Only a leading `!` counts; it applies to every fact of that note. | Keeps the one rule that nothing the model proposes is written unapproved. |
| D8 | **New fact fields**, set only by the controller: `state` (`superseded`; absent means current), `supersededBy` (the id of the fact that replaced it), `supersededAt` (ms). The model may set one new field, `confirmed: true`, only when the note says the value is confirmed or final; `!` sets it on every new fact. A fact stored before this change has no `state` and is current: no migration. | Plain data in the item, readable by every tool; the model still cannot forge history. |
| D9 | **Superseding happens in the same atomic write** as the new facts: the controller builds `upsertNode` operations in `merge` mode that set D8's fields on each replaced fact, instead of `deleteNode`. Its category links stay, so its history is found by subject. No tidy runs after a supersession (no category is emptied). | The same safety as R-014 D6: the model names numbers, trusted code builds every change. |
| D10 | **Every reader shows current facts unless it says otherwise.** Status context, candidates, browse (personal, circle, shared, My Brain), item counts and the MCP read tools leave superseded facts out; `get_fact` and the item view say when a fact is superseded and by which. `export-brain` exports everything. | History must never be mistaken for the current value. |
| D11 | **Earlier versions in the answer context.** A current fact reached through its categories carries up to 3 earlier versions, newest first, as one line: `earlier: about 8am (until 8 Feb 2027, Andy)`. The status controls tell the model to give the current value as current and to mention earlier ones only when asked how something changed. | Answers "did the date move?" from data, while the current value stays first. |
| D12 | **The verbs `/clear` and `/remove` delete the named fact and every fact it superseded**, in one write, then tidy as today. | A person's explicit delete removes the whole thread; history of a deleted fact would be an orphan. |
| D13 | **The ledger** gains the action `superseded` (with the old title and summary, like `removed`). `removed` stays for verb deletes. Retention is unchanged. | The review log follows what happened. |
| D14 | **When D5 asks.** (a) A fact in `replaces` has `confirmed: true` and the note does not start with `!`. (b) A new fact has the `key` of a current fact and states the same value as one of that key's **superseded** facts, and not the current one. "Same value" is compared in code: the summaries' words and numbers, after the shared normalisation, with the key's own words removed. | Deterministic and testable; no extra model call. |
| D15 | **What asking looks like.** The proposal lists each conflict (the current fact with who and when, the new fact) and is built two ways. Approving without a choice **keeps the current fact**: the conflicting new fact and its replacement are left out, and the rest of the note is written. Approving with `use: "new"` for a conflict writes it as proposed. Two choices only. | The safe default is the fact a person already stated; a person can still choose the new one. |
| D16 | **The store gains a newest-first read**: `page.order: "desc"` on a query reverses the one fixed order (FR-14). Cursors carry the order and are refused with the other order. Adapters gain a direction on `listNodes` and `edgesOf`; the conformance suite covers both directions on every adapter. | Ids sort in creation order (the application's id scheme), so the newest facts can be read first without reading all of them. The store stays ignorant of time. |
| D17 | **Bounded reads everywhere.** The status context and the candidate reader read newest-first and stop at their caps; no request reads every fact of a brain. Category listings are read whole (categories grow far more slowly than facts) up to a cap that is reported when hit. | D3: the cost of a request must not grow with the brain. |
| D18 | **Retrieval for a question** (status with the person's own words), in code, no model: (1) match the question's words (the candidate normalisation: case, digits, plurals) against each readable brain's **category names and ids**; (2) take the current facts linked to the best-matching categories (depth 1); (3) rank them by words shared with the question (title, summary, `key`), then by how many matched categories they are filed under, then newest; (4) fill the budget, with earlier versions (D11); (5) if budget remains, add the newest current facts (D17), so a general question still gets an answer. | Uses the links the filing step already makes; deterministic and inspectable. |
| D19 | **Retrieval for filing.** Candidates (the facts a note may replace) come from the categories matching the note's words, ranked as R-015 D5 does today, plus the newest current facts; at most `maxCandidates`. The category list sent to the categoriser is ranked by match with the note, then by number of linked facts, then by id, within the existing budget: **R-021 Part A1 is taken into this spec**. | Retrieval depends on consistent categories; a duplicate category hides facts from both readers. |
| D20 | **Checks (Pulse, Coming up, Long range) are unchanged in this milestone**: newest current facts, as today, across up to 5 brains. Choosing facts for a check without a question needs dated facts: Part E. | Keep the milestone small; measure first. |
| D21 | **Seeded scale brains** for the brain-eval: `--seed-facts N` writes N deterministic facts straight into the graph (no model) before a scenario's notes, linked to categories. Most are everyday facts; a share are **confusable** with the scenario (another event's date, another start time, another person with a similar name). Sizes used: 0, 500, 2,000 and 10,000. | Filler filed through the model costs more than a whole run (500 notes ≈ 1.6 million input tokens) and tests nothing confusable. |
| D22 | **Saved filed brains.** `--save-brain FILE` writes the graph after filing; `--from-brain FILE` loads it and skips filing. Retrieval and answer changes are then tested without paying to file again. | Filing is about two thirds of a run's tokens. |
| D23 | **Retrieval recall, scored in code.** For each question, the brain-eval reports whether every `must` group appears in the context sent, per seed size, and `--answer-with none` stops before the answer model. Retrieval is tuned on this score at no cost. | The "in context" step of the existing diagnostic, made a first-class, free score. |
| D24 | **The Hydra scenario is committed** (`group-event-plans-change`, from the owner's 8 December work), and gains notes for D5 and D6: a stale restatement that must be asked about, and a `!` note that must go through. | The test case of D2. |

## Goals and non-goals

**Goals:** no fact is lost by size; a replacement can be traced and undone from data; a stale note cannot silently win; answers come from facts chosen for the question; every step is measured, mostly without a model.

**Non-goals:** vector search or embeddings (R-001 non-goal; revisit only if D18 cannot reach its target); the change kinds of the Hydra script (narrows, confirms, corrects) beyond `confirmed`; marking a fact "unsure"; restoring a superseded fact by hand; history questions about deleted facts; any change to the account, role, sign-up or payment parts of the Hydra story (separate specs).

## Definitions

- **Current fact:** an item with no `state`. **Superseded fact:** an item with `state: "superseded"`.
- **Thread:** a current fact and the facts it superseded, directly or through earlier supersessions.
- **Retrieval recall:** for a question, whether every `must` group appears in the context sent to the answer model.

## The changed flows

**Filing.** (1) Strip a leading `!`. (2) Read categories ranked for the note (D19) and candidates through the graph (D19). (3) The model returns facts, links and `replaces`, and may set `confirmed`. (4) The controller checks D14; for each conflict it builds both versions (D15). (5) Preview lists new facts, superseded facts and conflicts. (6) Approve writes the new facts and the supersessions atomically (D9), using the chosen version of each conflict; the ledger records `added` and `superseded`.

**Answering a question.** (1) Retrieval (D18) per readable brain, at most 5. (2) Entries carry earlier versions (D11). (3) The model answers as today.

**A check.** Unchanged (D20), except that superseded facts are left out (D10) and reads are newest-first (D17).

## Parts

- **Part A, measurement first:** D21 to D24. Gives a free baseline before anything changes.
- **Part B, bounded reads:** D16, D17. Fixes the 2,000 limit.
- **Part C, history and conflicts:** D1, D5 to D15.
- **Part D, retrieval:** D18, D19.
- **Part E (outline, not planned):** checks over an unlimited brain. Facts gain a date and an open or done state when filed (R-018 Part B), so a check reads the facts in its window through a dated index instead of the newest ones. Planned after Parts A to D are measured.

## Requirements

| ID | Requirement |
|----|-------------|
| RB-01 | A query with `page.order: "desc"` returns the fixed order reversed, pages with keyset cursors, and refuses a cursor made with the other order; every adapter passes the conformance cases for both orders. |
| RB-02 | The status context and the candidate reader read newest-first; on a brain of 2,500 facts the newest fact reaches both. |
| RB-03 | Replacing a fact sets `state`, `supersededBy` and `supersededAt` on it in the same write as the new fact; its links are kept; nothing is deleted and nothing is tidied. |
| RB-04 | The guard refuses `state`, `supersededBy` and `supersededAt` from the model, accepts `confirmed: true` only, and the controls describe when to set it. |
| RB-05 | Every reader in D10 leaves superseded facts out; `get_fact` and the item view mark them. |
| RB-06 | An answer-context entry carries up to 3 earlier versions of its thread, newest first, with dates and who. |
| RB-07 | `/clear` and `/remove` delete the whole thread in one write and tidy as today. |
| RB-08 | The ledger records `superseded` entries with the old text. |
| RB-09 | A conflict (D14 a or b) is listed in the proposal; approving without a choice keeps the current fact and writes the rest; `use: "new"` writes the new one. The routes, the everyday app and the back office offer both choices. |
| RB-10 | A note starting with `!` raises no conflict, marks its new facts confirmed, and reaches the model without the `!`. |
| RB-11 | Question retrieval follows D18; with no matching category it falls back to the newest current facts. |
| RB-12 | Filing candidates and the category list follow D19. |
| RB-13 | The brain-eval offers `--seed-facts`, `--save-brain`, `--from-brain` and `--answer-with none`, and reports retrieval recall per question and per seed size. |
| RB-14 | Retrieval for one question on a 10,000-fact SQLite brain takes under 200 ms (p95, laptop), measured by the benchmark. |

## Acceptance criteria

| ID | Given / When / Then |
|----|---------------------|
| RB-AC-01 | Given the library and seeded sizes 0, 500, 2,000 and 10,000, when the brain-eval runs with `--from-brain` and `--answer-with none`, then retrieval recall is 100% for every current-value question. |
| RB-AC-02 | Given the Hydra scenario filed by the real fast model, when "When is the ride?" is asked, then the answer is Sunday 6 June 2027, and "Did the date move?" names early June and 6 June. |
| RB-AC-03 | Given the confirmed 9:00 start, when Gav's note says "Start is 8am", then the proposal lists a conflict and approving without a choice leaves 9:00 current. |
| RB-AC-04 | Given "in June 2027", when a note says "!Sunday 6 June 2027", then no conflict is raised and the new fact is current and confirmed. |
| RB-AC-05 | Given a replaced fact, when anyone browses, searches or checks, then only the current fact appears; the item view of the old one says it was superseded and by which. |
| RB-AC-06 | Given a 2,500-fact brain, when a new fact is filed and a question asked, then the new fact is a candidate and in the context. |
| RB-AC-07 | On the milestone's real runs, no answer gives a superseded value as current. |
| RB-AC-08 | The milestone's model spending stays under $3 (D4), from `npm run usage`. |

## Testing and budget

1. **Free:** the gate (demo model), seeded brains, saved brains, retrieval recall with `--answer-with none`.
2. **Baseline (paid, once):** file the library and the Hydra scenario with the fast model and save the brains (about $0.60). Every later retrieval experiment reuses them.
3. **Day to day:** `--from-brain`, fast model, `--repeat 1`, `--only` the changed scenarios.
4. **Milestone run:** fast model, `--repeat 2`; one `balanced` run of the Hydra scenario; the replay arm once, without seeded facts.
5. **Before any paid run,** check the account balance and the estimate the command prints.

## Threats

| Threat | Covered by |
|--------|------------|
| The model forges history fields | RB-04 (guard), D8 |
| A superseded value shown as current | RB-05, D11 wording, RB-AC-07 |
| A crafted note sets `confirmed` to lock a fact | Only the note's author approves it, and `!` from any capturer can still replace it; a circle's ledger shows who did it |
| A conflict default hides a correct change | The preview lists the conflict and the choice; the ledger records what was kept |
| Retrieval reads another brain | Retrieval runs per readable scope, through the same resolver as today |
| A slow request on a huge brain | RB-14, D17 bounded reads |

## Residual risks

- Lexical retrieval misses a question that shares no word with the category names ("when do we set off?" against "start time"). RB-AC-01 measures it; the fallback (newest facts) softens it; embeddings stay a later option.
- D14 (b) compares values in code and will miss paraphrases ("eight" against "8am" is handled; "first thing" is not).
- Checks still read the newest facts until Part E.
- History makes brains grow faster; D17 keeps requests bounded, but storage grows.
