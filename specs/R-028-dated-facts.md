# Dated Facts: Checks Over an Unlimited Brain — Specification

**ID:** R-028. **Status: confirmed 2026-12-11; milestone B3 (T-391 to T-400).** D1 to D4 are the owner's (2026-12-10, answering the planning questions); D5 to D16 were proposed and confirmed with the plan (2026-12-11). This is R-027 Part E, and it replaces R-018 Part B (D15 there, and the unbuilt T-282 to T-285).

## Overview

A check (Pulse for the week, Coming up for the month, Long range for the year; R-018) asks "what needs attention in this window?" without a question to search by. Today it reads the newest current facts of each brain (R-027 D20) and leaves the model to judge the dates in their text. That breaks as a brain grows, which R-027 D3 allows without limit: the Hydra Ride, filed in December as "in June next year", is thousands of facts old by May and never reaches Coming up.

This specification makes a check read the facts **in its window**, chosen in code, however old they are:

- **Facts carry a date.** Filing records an optional `when` (a day, or a month when the note is vague), an optional `until` for something that runs over several days, and `due` for something to do or pay by that date.
- **The graph is the index.** Trusted code links each dated fact to a category per month it touches. A check reads only the months its window covers, so the cost of a check does not grow with the brain.
- **Past dues stay visible until done.** An event in the past drops out; a thing that was due stays (for up to 90 days) until it is resolved with `/pay` or `/clear` or replaced by a later note.
- **Undated facts still count.** They fill what is left of the check's budget from the newest, as today.

## Decisions

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Owner: the dated index is month categories.** Trusted code links each dated fact to a reserved category per calendar month its date touches, with id `when-YYYY-MM` and name "June 2027". The model never creates, names or links one. No change to the graph store or its adapters. | The store stays dumb (a standing decision); a check reads one or a few small categories instead of the whole brain; it works on every adapter and is tested by the existing conformance suite. |
| D2 | **Owner: the date forms.** `when` is a day (`2027-06-06`) or a month (`2027-06`, for "some time in June"); `until` is optional, in the same forms, not before `when` and at most 365 days after it. Times of day stay in the text. | The Hydra case: "June next year", then "early June", then "Sunday 6 June 2027". |
| D3 | **Owner: `due: true`** marks a fact that is something to do or pay **by** its date (a bill, a form, a booking to make). It needs `when`. An event (a ride, an appointment) is not due. | A past event is over; a past due is overdue. |
| D4 | **Owner: no backfill, and B3's model spending is at most $3.** A fact stored before this change has no date and is treated as undated (D10). It gains a date only when a later note replaces it. The paid runs measure date extraction and check answers on Opus. | Dating old facts costs a model call per fact; undated facts already behave as today. |
| D5 | **Filing knows the date.** The categorise request gains `today` (the note's local date, `YYYY-MM-DD`) and the controls tell the model to resolve "next Sunday" or "June next year" against it, and to give no date rather than a guessed one. The capture proposal input gains an optional `timeZone` (an IANA name, the status route's validator; default UTC); the two web apps send the browser's. The brain-eval sends each note's `at`. | A relative date cannot be resolved without today; a missing date is safer than a wrong one. |
| D6 | **The guard** accepts `when`, `until` and `due` on facts only: a real calendar day or month, `until` in order and in range, `due` only with `when` and only `true`. It refuses any category id starting `when-` and any link to one, by name. A bad date is a guard problem like any other (one bounded repair). | The model may state a date; only code builds the index. |
| D7 | **Month links are written with the fact.** At propose, the controller adds the month links (and creates a month category not yet in the brain) to the operations, so they are written in the same atomic approve. A fact dated `2027-06` or `2027-06-06` is linked to `when-2027-06`; one with `until` to every month from `when` to `until` (at most 13). A superseded fact keeps its links (R-027 D9) and is skipped by readers as today; a verb delete tidies an emptied month category as any other. | One write, no second pass; the history rules of R-027 apply unchanged. |
| D8 | **What a check reads.** The window is the one R-018 computes in code (D6, D7 there). A check reads, per brain, the month categories that overlap the window, and, for overdue dues, those overlapping the 90 days before it (a setting, `dueLookbackDays`); at most 500 facts of each month, newest first, a cap reported when hit. A dated fact is **in the window** when its date range (a month as its whole month) overlaps the window; **overdue** when it is due, ended before the window, within the lookback, and not resolved by the asker (R-025). Any other dated fact is left out **in code** and counted as outside the window. | Deterministic windows, fewer tokens, and the R-018 rule "overdue or still open stays visible". |
| D9 | **The check context order:** overdue facts (oldest first), then facts in the window (by date), then undated facts newest first (the read of today, skipping dated facts) until the budget is spent. Earlier versions (R-027 D11) go with each fact as today. | What needs action first; undated facts keep today's behaviour (D4). |
| D10 | **An entry shows its date.** In every answer context (checks and questions), a dated fact's entry gains `when: 6 Jun 2027` (`June 2027` for a month, `6 to 8 Jun 2027` for a range) and `due` when it is. Questions are otherwise unchanged. | The model reads the date from data, not by parsing the summary. |
| D11 | **Month categories are hidden from people and the model's category list.** Browse (personal, circle, shared, My Brain), category counts, the MCP category tools, the category list sent to the categoriser and question retrieval's category match leave out ids matching `when-YYYY-MM`. A fact's own view shows its date. `export-brain` exports everything. | They are an index, not a subject a person filed under. |
| D12 | **The preview shows the date**, not the month links: "Hydra Ride date: June 2027", "Rent: due 1 Feb 2027". | A person checks the date the model read before approving. |
| D13 | **The demo model sets `when`** from its date finder (R-018 D13) and `due` for a fixed list of words ("pay", "due", "renew", "deadline"), so the gate and journeys exercise the whole path without a real model. | Tests need dated facts without a paid call. |
| D14 | **Measured cheaply.** Brain-eval scenarios gain **check questions**: `{ check: "pulse" \| "coming-up" \| "long-range", now, must, mustNot }`. **Check recall** (every `must` fact in the check context and no `mustNot` fact) is scored in code with `--answer-with none`. Seeded facts (R-027 D21) get dates and month links, a share of them confusable (another event the same month, a bill due the week after the window). A new scenario, `dates-due-and-events`, holds bills, appointments, a passed event and a vague month. | Tuned free; paid only for date extraction and the answers. |
| D15 | **A check stays bounded.** No check reads more than its months times the per-month cap, plus today's newest-first read; a test with a spy proves it on a 10,000-fact brain, and the benchmark times a Pulse on SQLite (target p95 under 200 ms). | R-027 D17. |
| D16 | **Out of scope:** repeat rules ("every month on the 1st", R-025 D8 stays), times of day as data, reminders or notifications, follow-up actions (R-018 Part C), dating facts already in the brain (D4), an open or done state on facts (done is a resolution, R-025). | Keep the milestone small. |

## Goals and non-goals

**Goals:** a check finds every fact in its window at any brain size; overdue things stay visible until done; a wrong or missing date never hides more than today does; measured mostly without a model.

**Non-goals:** D16.

## Definitions

- **Dated fact:** a current fact with a valid `when`. **Undated:** any other current fact.
- **Date range:** from `when` to `until` (or `when` alone), a month standing for all its days.
- **Window:** R-018 D7, computed in the asker's time zone.
- **Check recall:** for a check question, every `must` fact in the check context and no `mustNot` fact.

## The changed flows

**Filing.** (1) The note's local date goes with the note (D5). (2) The model may set `when`, `until`, `due` on each fact (D2, D3). (3) The guard checks them (D6). (4) The controller adds month links (D7). (5) The preview shows the date (D12). (6) Approve writes facts and links in one write.

**A check.** (1) Window in code. (2) Per readable brain (at most 5): read the months of the window and the lookback (D8). (3) Keep in-window and overdue facts, leave out the rest of the dated ones, drop what the asker has resolved. (4) Fill with undated newest facts (D9). (5) The model answers as today, with dates in the entries (D10).

**A question.** Unchanged, except that entries show their dates (D10) and month categories are never matched (D11).

## Requirements

| ID | Requirement |
|----|-------------|
| DF-01 | Pure functions parse and check a date (`2027-06-06`, `2027-06`), the months a range touches, and whether a range overlaps a window; tested on month ends, leap days, year ends and bad input. |
| DF-02 | The categorise request carries `today`; the reply schema, controls and settings describe `when`, `until` and `due`; the guard enforces D6. |
| DF-03 | The capture proposal input takes an optional `timeZone` (refused by name when not a zone); the web apps send the browser's. |
| DF-04 | Approving a proposal writes each dated fact with its month links in the same write; month categories are created with their name; R-027's history and delete rules hold. |
| DF-05 | Every reader in D11 leaves out month categories; the fact view and the preview show the date. |
| DF-06 | A check context follows D8 and D9, counts what was left out as outside the window, and leaves resolved facts out. |
| DF-07 | Answer-context entries show dates as D10. |
| DF-08 | The brain-eval scores check recall per check question and seed size; seeded facts are dated; the new scenario is committed. |
| DF-09 | A Pulse on a 10,000-fact SQLite brain reads only its months and takes under 200 ms (p95, laptop). |

## Acceptance criteria

| ID | Given / When / Then |
|----|---------------------|
| DF-AC-01 | Given the Hydra Ride dated `2027-06-06` and filed among 10,000 seeded facts, when Coming up is asked on 20 May 2027, then the ride is in the check context. |
| DF-AC-02 | Given "Hydra Ride will be in June next year" filed on 14 Dec 2026, then the fact's `when` is `2027-06`, and Coming up on 20 May 2027 holds it. |
| DF-AC-03 | Given rent due 1 Feb 2027 and not resolved, when the Pulse is asked on 10 Feb, then rent is in it as overdue; after `/pay` it is not; on 10 May (past the lookback) it is not. |
| DF-AC-04 | Given an event dated last week and one dated September, when the Pulse is asked, then neither is in the context; Long range holds September's. |
| DF-AC-05 | Given a model reply that creates or links a `when-` category or gives an impossible date, then the guard refuses it by name and nothing is written. |
| DF-AC-06 | Given dated facts, when anyone browses, lists categories over MCP or files a note, then no month category is shown or offered. |
| DF-AC-07 | Given undated facts only, then a check context is the same as before this change. |
| DF-AC-08 | On B3's paid run (Opus, one repeat), at least 95% of dated facts in the dated scenarios get the right `when`, check recall is 100% at 0 and 2,000 seeded facts, and spending stays under $3. |

## Testing and budget

1. **Free:** the gate (demo model with D13), seeded dated brains at 0, 2,000 and 10,000, check recall with `--answer-with none`, the benchmark.
2. **Baseline (free):** check recall of today's code on seeded dated facts, before anything changes. Filed facts in the B2 saved brains have no dates, so the baseline of filed facts is the paid run.
3. **Paid (once, at most $3):** the Hydra and `dates-due-and-events` scenarios filed and answered on Opus, one repeat, seeds 0 and 2,000. Estimate printed and checked before running.

## Threats and controls (draft; completed at T-400)

| Threat | Control |
|--------|---------|
| A wrong date hides an urgent fact | Undated and unsure stay undated (D5) and fill from the newest; the preview shows the date before approval (D12); the measurement checks extraction (DF-AC-08). |
| The model forges the index | Only code makes month links; `when-` ids and links refused (D6). |
| A crafted note makes a check read the whole brain | Reads bounded by the window's months and the cap (D15). |
| A check reads a brain the person may not read | The same resolver and scopes as today; reads per readable scope only. |
| A resolved due keeps nagging | Resolutions leave it out (R-025 D11); the lookback ends it (D8). |
| Month categories leak into what people see as subjects | Hidden from every reader in D11. |

## Residual risks (draft)

1. **A date the model resolves wrongly** is written once approved; the preview is the only check.
2. **Facts filed before B3 have no date** (D4) and still drop out of checks in a very large brain.
3. **A due with no date** ("pay Gav back") is undated and found only by the newest fill.
4. **The window is a hard line** (R-018 risk 3).
