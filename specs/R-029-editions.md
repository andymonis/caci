# Editions: Events That Repeat — Specification

**ID:** R-029. **Status: proposed 2026-12-15, confirmed with its plan as B6 (T-429 to T-443) 2026-12-17.** D1 to D4 are the owner's (2026-12-15); the direction of D7 and D15 is the owner's (2026-12-17: code works out the edition from the event's date; the owner can set the date, a weekly organiser should not have to, and a note after the date can start the next edition); the rest was proposed with the plan and confirmed by the owner (2026-12-17). Nothing is built. Its companion, R-030, is built (B5).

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

## Residual risks

1. **One repeating thing per brain** (D4). A family brain holding a yearly holiday and a weekly class gets no benefit.
2. **The model may choose the wrong level or occurrence.** The preview is the control.
3. **"100%" is measured on two scenarios, one run each.** It shows these cases work, not that every future note will.
4. **A date not kept up to date** moves the boundary: if the 2029 ride moves and nobody changes its date, notes in the gap go to the wrong edition until it is corrected. The preview marks every assumed edition, and the fact that moved it is shown beside the date.
5. **Two brains, two dates**: the Hydra organisers' brain and the event brain each have their own editions; setting one does not set the other.
