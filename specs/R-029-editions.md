# Editions: Events That Repeat — Specification

**ID:** R-029. **Status: proposed 2026-12-15, awaiting the owner.** D1 to D4 are the owner's (2026-12-15); D5 to D14 are proposed. Nothing is built. Its companion, R-030, says who sees which facts and is built first (owner).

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
| D4 | **Owner (confirmed 2026-12-15, "for now"): how it is set, the brain:** a circle has `repeats`: `no` (default), `weekly`, `monthly` or `yearly`, chosen when it is made and changeable by its owner. Only a brain that repeats gets the behaviour below; every other brain is unchanged. | One plain choice by a person instead of a guess by the model. Cost: one repeating thing per brain (see Residual risks). |
| D5 | **How it is set, the fact:** in a repeating brain the model marks each fact `standing` or gives its `occurrence`; the preview shows it beside the fact and the person can change it before approving. | The words decide ("this week", "from now on", "2028"), and a person checks. |
| D6 | **The label** is `YYYY` for yearly, `YYYY-MM` for monthly, `YYYY-MM-DD` for weekly. Code checks its form; a bad one is a guard problem with the one bounded repair. | Short, sortable, readable. |
| D7 | **When the note does not say**, code supplies the default: the occurrence on the note's own day, else the next one not yet passed. The preview marks it as assumed. | "Tonight's class" is today's; "Rider2 has entered" in March is this year's. A late payment noted on Friday may be wrong, which is why it is marked. |
| D8 | **Replacing and conflicts stay inside one level**: a fact can replace, or conflict with, only a fact of the same occurrence, or standing with standing. Enforced in code, whatever the model proposes. | Removes failure 1; keeps R-027's protection within a year. |
| D9 | **An occurrence fact overrides the standing one for that occurrence only.** "This Thursday is at 6pm" leaves 7pm standing. | One-off changes. |
| D10 | **A standing fact may have `from`**, a date it starts. Until then the old value is current; from then the new one is. Code decides by the date asked about. | "From March, 7:30pm" must not apply in February. |
| D11 | **Answers.** The request tells the model the current occurrence, and each entry shows `standing` or its occurrence. Context order: the occurrence asked about (the current one unless the question names another), then standing facts, then the rest. | The model reads the year from data instead of guessing it. |
| D12 | **Hidden index categories**, as R-028's months: one for standing facts and one per calendar year of occurrences. Never shown, never named by the model. | Removes failure 4 without changing the graph store. |
| D13 | **No backfill.** Facts filed before a brain repeats have no label; they are shown as unlabelled and may be replaced as today. | As R-028 D4. |
| D14 | **Out of scope:** counting a block of classes (the organiser notes when it is used up), making future occurrences by rule, reminders, more than one repeating thing in a brain, repeating things in a personal brain. | Keep it small. |

## Requirements

| ID | Requirement |
|----|-------------|
| ED-01 | Circles store `repeats`; existing circles migrate to `no`. |
| ED-02 | The categorise reply may carry `standing`, `occurrence` and `from` on facts only, and only for a repeating brain; the guard refuses them elsewhere and refuses the index categories by name. |
| ED-03 | The default of D7 is computed in code from the note's date in the person's time zone and the brain's dated facts. |
| ED-04 | D8 is enforced by the controller on the model's `replaces` and by the conflict check. |
| ED-05 | The preview shows each fact's level, marks an assumed one, and lets the person change it. |
| ED-06 | Question and check contexts follow D9 to D11 and stay bounded (R-027 D17). |
| ED-07 | The brain-eval runs scenarios with several brains and people (the fields in `dev/brain-eval/drafts/README.md`). |

## Acceptance criteria

| ID | Criterion |
|----|-----------|
| ED-AC-01 | Given a confirmed 2027 date, a 2028 date raises no conflict and both stay current for their own year. |
| ED-AC-02 | Given payments for 2027, "who has paid?" in 2028 names only 2028's payers. |
| ED-AC-03 | Given a one-off 6pm class, the next week's class is still 7pm. |
| ED-AC-04 | Given "from March, 7:30pm", an answer in February says 7pm and one in March 7:30pm. |
| ED-AC-05 | Given three years of facts, the 2027 date and last year's decisions are still answered. |
| ED-AC-06 | A brain that does not repeat behaves as before: its existing tests and prompt snapshots are unchanged. |
| ED-AC-07 | Both draft scenarios: every needed fact reaches the context, and every answer passes on Opus, or each miss is explained to the owner. |

## Residual risks

1. **One repeating thing per brain** (D4). A family brain holding a yearly holiday and a weekly class gets no benefit.
2. **The model may choose the wrong level or occurrence.** The preview is the control.
3. **"100%" is measured on two scenarios, one run each.** It shows these cases work, not that every future note will.
