# Editions: Events That Repeat — Specification

**ID:** R-029. **Status: built as B6 (T-429 to T-443), 2026-12-18; proposed 2026-12-15, confirmed with its plan 2026-12-17.** Where the build went narrower or further than a decision below, LOG.md says so (T-430: the kind is fixed once there are editions; T-433: the model names an edition only when the note does; T-440: the everyday chat stops at a preview in a repeating circle; T-442: the current yearly edition is the earliest still open). D1 to D4 are the owner's (2026-12-15); the direction of D7 and D15 is the owner's (2026-12-17: code works out the edition from the event's date; the owner can set the date, a weekly organiser should not have to, and a note after the date can start the next edition); the rest was proposed with the plan and confirmed by the owner (2026-12-17). Its companion, R-030, is built (B5).

## Overview

The Hydra Ride runs every year and a yoga class every Thursday. Some facts hold every time (the place, the insurer, "every Thursday at 7pm"). Others belong to one time only (the date, who entered, who paid, places left). The brain cannot tell them apart, so by reading the code we expect four failures, none measured yet:

1. A new year's date would replace last year's confirmed date, so CaCi asks, and approving without a choice keeps **last year's** (R-027 D14, D15).
2. "Rider4 has paid" does not say for which year or class.
3. An answer carries at most 3 earlier versions of a fact (R-027 D11), so last year's date is soon lost.
4. Retrieval reads the newest 200 facts of a category, so old but still true facts and older years drop out.

## Decisions

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Owner: two levels.** A **standing** fact holds for every occurrence until changed; an **occurrence** fact belongs to one occurrence. | Paying for last week does not pay for this week; the time and place carry over. |
| D2 | **Owner: an earlier occurrence stays askable**, including its meeting decisions, as the baseline for the next. | "Summarise last year's decisions." |
| D3 | **Owner: at most $6 of model calls**, none before this spec is agreed. | Cost. |
| D4 | **Owner (confirmed 2026-12-15, "for now"): how it is set, the brain:** a circle has `repeats`: `no` (default), `weekly`, `monthly` or `yearly`, chosen when it is made and changeable by its owner. Only a brain that repeats gets the behaviour below; every other brain is unchanged. | One plain choice by a person instead of a guess by the model. Cost: one repeating thing per brain (see Residual risks). A weekly brain also stores **its weekday**, chosen once with `repeats`, so nobody enters a date week by week. |
| D5 | **How it is set, the fact:** in a repeating brain the model marks each fact `standing` or gives its `occurrence`; the preview shows it beside the fact and the person can change it before approving. | The words decide ("this week", "from now on", "2028"), and a person checks. |
| D6 | **The label** is `YYYY` for yearly, `YYYY-MM` for monthly, `YYYY-MM-DD` for weekly. Code checks its form; a bad one is a guard problem with the one bounded repair. | Short, sortable, readable. |
| D7 | **When the note does not say**, code works out the edition from the event's date (owner, 2026-12-17), and the preview marks it as assumed: **weekly**, the class on the brain's weekday nearest the note's day (on a class day, that day's class); **monthly**, the note's month; **yearly**, the current edition (the latest the brain has) until its date is more than 14 days past (D16), after which a note with an occurrence fact **proposes the next edition** ("starts the 2029 edition"), which the organiser accepts or changes before approving. Without a date a yearly edition stays current until a note names a later one. An edition the note names ("the 2027 ride", "the class on 14 January") wins over the default. | "Tonight's class" is that Thursday's; "Ride done" the day after and the debrief four days after stay in that year; a December meeting about "June next year" names it. A payment noted the day after the class may be for either, which is why it is marked. |
| D8 | **Replacing and conflicts stay inside one level**: a fact can replace, or conflict with, only a fact of the same occurrence, or standing with standing. Enforced in code, whatever the model proposes. | Removes failure 1; keeps R-027's protection within a year. |
| D9 | **An occurrence fact overrides the standing one for that occurrence only.** "This Thursday is at 6pm" leaves 7pm standing. | One-off changes. |
| D10 | **A standing fact may have `from`**, a date it starts. Until then the old value is current; from then the new one is. Code decides by the date asked about. | "From March, 7:30pm" must not apply in February. |
| D11 | **Answers.** The request tells the model the current occurrence, and each entry shows `standing` or its occurrence. Context order: the occurrence asked about (the current one unless the question names another), then standing facts, then the rest. | The model reads the year from data instead of guessing it. |
| D12 | **Hidden index categories**, as R-028's months: one for standing facts and one per calendar year of occurrences. Never shown, never named by the model. | Removes failure 4 without changing the graph store. |
| D13 | **No backfill.** Facts filed before a brain repeats have no label; they are shown as unlabelled and may be replaced as today. | As R-028 D4. |
| D15 | **An edition's date**, yearly brains only, is optional and set by an owner or manager: when the brain is made (its first edition), on the circle screen, or in the preview that starts a new edition. It is stored with the circle (`users.db`), not as a fact, so a fact that moves the ride (2029: 3 to 10 June) is shown beside it and the organiser updates it; the label (`2029`) does not change. Weekly and monthly brains need none. | The owner's choice; code reads a date a person set instead of guessing which fact gives it. |
| D16 | **An edition stays current for 14 days after its date** (yearly). The window is a constant in code, not a setting. | Covers "Ride done", results and the debrief (1 to 4 days after in the draft). |
| D17 | **Editions are listed** for a repeating brain (label, date, first and last fact), to owners and managers, and to members only as far as their facts reach them (R-030). | The organiser sees what code worked out; a member learns nothing new. |
| D14 | **Out of scope:** counting a block of classes (the organiser notes when it is used up), making future occurrences by rule, reminders, more than one repeating thing in a brain, repeating things in a personal brain. | Keep it small. |

## Requirements

| ID | Requirement |
|----|-------------|
| ED-01 | Circles store `repeats`; existing circles migrate to `no`. |
| ED-02 | The categorise reply may carry `standing`, `occurrence` and `from` on facts only, and only for a repeating brain; the guard refuses them elsewhere and refuses the index categories by name. |
| ED-03 | The default of D7 is computed in code, from the note's time in the person's time zone, the brain's weekday and its editions' dates; a table test runs every note of both draft scenarios. |
| ED-04 | D8 is enforced by the controller on the model's `replaces` and by the conflict check. |
| ED-05 | The preview shows each fact's level, marks an assumed one, and lets the person change it. |
| ED-06 | Question and check contexts follow D9 to D11 and stay bounded (R-027 D17). |
| ED-07 | The brain-eval runs scenarios with several brains and people (the fields in `dev/brain-eval/scenarios/README.md`). |

## Acceptance criteria

| ID | Criterion |
|----|-----------|
| ED-AC-01 | Given a confirmed 2027 date, a 2028 date raises no conflict and both stay current for their own year. |
| ED-AC-02 | Given payments for 2027, "who has paid?" in 2028 names only 2028's payers. |
| ED-AC-03 | Given a one-off 6pm class, the next week's class is still 7pm. |
| ED-AC-04 | Given "from March, 7:30pm", an answer in February says 7pm and one in March 7:30pm. |
| ED-AC-05 | Given three years of facts, the 2027 date and last year's decisions are still answered. |
| ED-AC-06 | A brain that does not repeat behaves as before: its existing tests and prompt snapshots are unchanged. |
| ED-AC-08 | With the 2027 date set, every note of the Hydra draft gets the edition its words or its date give, including the December 2026 meeting (2027), "Ride done" and the debrief (2027); with "Thursday" set, every "tonight's class" of the yoga draft gets that day's class. |
| ED-AC-09 | A yearly note more than 14 days after the current edition's date proposes the next edition, and nothing about it is written until the organiser approves. |
| ED-AC-07 | Both draft scenarios: every needed fact reaches the context, and every answer passes on Opus, or each miss is explained to the owner. |

## Threats and controls

| Threat | Covered by |
|--------|------------|
| Years mixed: last year's payment or date taken for this year's | Each fact has its level, replacing and conflicts stay inside it, and the answer is told which edition and each entry's level (D8, D11): `src/app/levels.test.ts` — "ED-AC-01: a 2028 date beside a confirmed 2027 date raises no question, replaces nothing, and both stay current"; `src/app/levels.test.ts` — "standing replaces only standing: never an edition, and an edition never standing"; `src/caci/edition-context.test.ts` — "ED-AC-02: payments are labelled with their year"; `src/caci/editions-filing.test.ts` — "the current edition, or the one the question names; each entry its level; a circle that does not repeat has none" |
| The model sets the stored edition, or files into the system's index | The model may give only `standing`, `occurrence` and `from`, in a repeating brain, checked by form; `edition` and `edition-` categories are refused in every brain (ED-02): `src/llm/capabilities/categorise/editions.test.ts` — "the stored edition is the system\'s: data.edition is refused in every brain, on a fact or a category (T-434)"; `src/llm/capabilities/categorise/editions.test.ts` — "the hidden index categories are refused by name in every brain, made or linked (D12, ED-02)"; `src/llm/capabilities/categorise/editions.test.ts` — "a label in the wrong form, not a real date, or a weekly one not on the class day, says what it must be (D6)"; `src/llm/capabilities/categorise/editions.test.ts` — "none of them on a category, and none of them in a brain that does not repeat" |
| A new edition, or an assumed one, written without a person seeing it | Started only on approval, shown in both previews, the everyday chat stops at a preview (ED-AC-09): `src/caci/editions-filing.test.ts` — "more than 14 days after the date, the next edition is proposed; reject starts nothing, approve starts it before the facts"; `web/circle-chat-page.test.mjs` — "even a shared circle stops at a preview that says which time each fact is about; a changed one is sent"; `web/capture-page.test.mjs` — "each fact shows every time or its edition, the assumed one marked and why; nothing changed sends nothing more" |
| An organiser's correction makes up a year or an odd label | Only the circle's editions or those the note offers, in the circle's form and weekday; refused by name, nothing written: `src/caci/editions-filing.test.ts` — "a bad label, a made-up year, a bad from, a bad date or an edition not started is refused by name, and nothing is written"; `src/caci/editions-filing.test.ts` — "a level change that changes what the note replaces is PREVIEW_CHANGED, writes nothing, and the new preview can then be approved" |
| A member learns an edition's people or an unannounced date from the editions list (D17) | The list is label and date only, and in an individual circle members and observers are refused it; strangers get the no-such-circle answer: `src/circles/controller-editions.test.ts` — "in an individual circle a member and an observer are refused, as they are its people"; `src/circles/controller-editions.test.ts` — "editions come oldest first, with a date only where one was set"; `src/api/circle-edition-routes.test.ts` — "a stranger, a made-up circle and a made-up edition all get the same answer as for no circle"; `web/circle-page.test.mjs` — "a member of a shared yearly circle sees the editions but cannot set dates; in an individual one, none; nobody asks for a list it may not have" |
| Someone other than the owner changes how a circle repeats, or an owner relabels a brain's history | Only the owner, and not once it has editions; dates by owners and managers only: `src/circles/controller-editions.test.ts` — "only the owner changes it or the weekday; a manager may still rename it"; `src/circles/controller-editions.test.ts` — "changing to yearly needs the first edition and makes it; once there are editions the kind stays"; `src/circles/controller-editions.test.ts` — "owners and managers set, change and clear it; members and observers are refused" |
| Old facts or last year's lost behind the newest (failures 3, 4) | Retrieval reads the asked year and the standing facts through the hidden index, bounded: `src/caci/edition-retrieval.test.ts` — "without the index the 2027 date, last year\'s debrief and the old route are lost behind the newest 200"; `src/caci/edition-retrieval.test.ts` — "with it, a question naming 2027 reads 2027 in place of the current year (D11): its date, and the route that has always held"; `src/caci/edition-retrieval.test.ts` — "another edition's earlier versions do not take the three places of a fact's own" |
| The hidden index shown to people or offered to the model | Hidden wherever the month categories are: `src/caci/editions-filing.test.ts` — "they are never offered to the model, listed in browse, or named in a later preview" |
| A failed write leaves half an edition, or a retry makes two | The edition is made before the facts and again changes nothing: `src/caci/editions-filing.test.ts` — "when starting fails nothing is written and the proposal waits; a retry starts it once"; `src/caci/editions-filing.test.ts` — "a retry after a failed write makes no second edition and keeps its date"; `src/circles/sqlite/edition-store.test.ts` — "a process killed during the upgrade leaves the version 16 file as it was, and the next opening upgrades it" |
| The operator's export loses the levels | `src/service/brain-export.test.ts` — "of a circle that repeats holds how, its editions with their dates, and each fact\'s level (R-029)" |

### Where each criterion is checked

| ID | Checked by |
|----|------------|
| ED-AC-01 | `src/app/levels.test.ts` — "ED-AC-01: a 2028 date beside a confirmed 2027 date raises no question, replaces nothing, and both stay current" |
| ED-AC-02 | `src/caci/edition-context.test.ts` — "ED-AC-02: payments are labelled with their year"; `src/caci/editions-filing.test.ts` — "the current edition, or the one the question names; each entry its level; a circle that does not repeat has none"; on Opus (T-442): `paid-2028` and `rider2-paid-2028` pass |
| ED-AC-03 | `src/caci/edition-context.test.ts` — "ED-AC-03: the one-off 6pm is the 28 January class's own; the standing time says so for that class only"; on Opus (T-442): the right times, the strict rule fails them for naming the other (LOG) |
| ED-AC-04 | `src/caci/edition-context.test.ts` — "is not yet in force on a February class, and the earlier 7pm holds; in March it is" |
| ED-AC-05 | `src/caci/edition-retrieval.test.ts` — "with it, a question naming 2027 reads 2027 in place of the current year (D11): its date, and the route that has always held"; `src/caci/edition-retrieval.test.ts` — "and the current year's facts come before the other years'"; on Opus (T-442): `date-2027-asked-2029` and `ride-2028-asked-2029` pass |
| ED-AC-06 | `src/llm/capabilities/categorise/editions.test.ts` — "any other brain: nothing of it anywhere in the request (ED-AC-06)"; `src/llm/capabilities/status/editions.test.ts` — "without one, or with none, it is exactly as before (ED-AC-06)"; `src/caci/edition-context.test.ts` — "reads exactly as before, a stray"; `src/app/levels.test.ts` — "a brain that does not repeat is unchanged (ED-04)" |
| ED-AC-07 | T-442 (LOG, 2026-12-18): every needed fact in the context for all 44 questions that need one; 36 of 45 pass, 8 of the 9 misses right answers the rules fail, 1 a fact left out by the model; scored by `dev/brain-eval/shared-arm.test.mjs` — "fails an answer to any kind of question, and one that says nothing but names it" |
| ED-AC-08 | `src/circles/default-edition.test.ts` — "every note gets the edition its date gives, the next edition proposed only after the window, an edition started early waiting its turn"; `src/circles/default-edition.test.ts` — "every note gets the class nearest its day, and every"; `src/circles/default-edition.test.ts` — "yearly: an edition started early waits until the one before it closes (the B6 paid run: the 2027 debrief was filed as 2028)"; on Opus (T-442): every fact checked by hand (LOG) |
| ED-AC-09 | `src/caci/editions-filing.test.ts` — "more than 14 days after the date, the next edition is proposed; reject starts nothing, approve starts it before the facts"; `src/circles/default-edition.test.ts` — "days after its date, and a minute later proposes the next" |

### Residual risks (not covered, with the reason)

1. **One repeating thing per brain** (D4). A family brain holding a yearly holiday and a weekly class gets no benefit.
2. **The model may choose the wrong level or occurrence.** The preview is the control.
3. **"100%" is measured on two scenarios, one run each.** It shows these cases work, not that every future note will.
4. **A date not kept up to date** moves the boundary: if the 2029 ride moves and nobody changes its date, notes in the gap go to the wrong edition until it is corrected. The preview marks every assumed edition, and the fact that moved it is shown beside the date.
5. **Two brains, two dates**: the Hydra organisers' brain and the event brain each have their own editions; setting one does not set the other.
6. **The organisers' brain and the event brain are labelled apart**, so a note in one can start an edition the other does not have yet; each preview says so.
7. **The B6 paid run's one mislabel (the 2027 debrief) was fixed in code but not re-run on the model**, which would have taken the spend past its $4 cap.
8. **The brain-eval's strict rules fail right answers that mention the other value** ("the rise to £9 only starts on 1 March"); each is read by hand until the rule is better (Backlog).
9. **A member's question in a repeating brain is at the edge of the 200 ms target** on the laptop (p95 170 to 226 ms over several runs, LOG T-437, T-438); the Pi is slower and not measured.
