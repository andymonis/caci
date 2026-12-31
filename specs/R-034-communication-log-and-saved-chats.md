# The Communication Log and Saved Chats — Specification

**ID:** R-034. **Status: the owner's questions settled 2026-12-31; planned as O1 (T-485 to T-498), the plan waiting for the owner's review; nothing is built.** Decisions marked **Owner** are the owner's (2026-12-31); the rest are proposed. A full spec because it stores private text and changes who can read it.

## Overview

At Y1's hand check, two answers about a yoga class left out that it starts at 6pm in January. The fact was in the brain. Nobody could say whether it had been sent to the model, because CaCi keeps no question, no answer and nothing of what it sends.

Three parts, each useful alone:

- **Part A, the communication log:** the administrator sees exactly what was sent and received, for one person or one circle.
- **Part B, export and repeat:** what happened is exported and becomes a test that runs by itself, again and again.
- **Part C, saved chats:** a person's conversation is still there after a reload.

The log will also serve hiding names (R-033): it shows exactly what leaves for the model, so it can prove that names no longer do.

A and C hold similar words but are **two separate stores**. The log is for finding faults, is read by the administrator and is soon deleted. A chat belongs to the person, and holds only what they saw.

## Decisions

### Part A: the communication log

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Owner: a log shows exactly what was sent and received, for a user's chat or for a circle.** | Faults can be found rather than guessed at. |
| D2 | **One entry is one exchange:** what the person typed or pressed, every model call it caused, and what they were shown. A quick command or a verb is an exchange with no model call. | It covers both conversations: the person with CaCi, and CaCi with the model. A test needs every step, not only the paid ones. |
| D3 | **For each model call:** the instructions, the messages, the reply schema, the model, the reply, the problems the guard found, any repair, the tokens, the time taken and how it ended. It is what the call really used, copied by the trace hook that exists, never rebuilt afterwards. | A rebuilt request could differ from the real one, which is the very thing in question. |
| D4 | **For each exchange:** who, when, the time zone, the brain, the app version, the ids of the facts sent, and the answer. For a note: the preview, what the person corrected, whether they approved, and what was written. | "Was the 6pm fact sent?" becomes a lookup. |
| D5 | **Off unless the operator sets `CACI_COMM_LOG=true`.** The time-travel tool has it on, as its data is only for testing. | It copies private words. |
| D6 | **While it is on, everyone signed in sees a plain line** in both apps: "Messages are being recorded for testing. The administrator can read them." | Nobody should be recorded without knowing. |
| D7 | **Owner: for now the administrator can read everything.** Only the administrator reads it, on a new screen in the back office. It covers personal brains and circles the administrator is not in. Every other route still answers them "no such circle". | It is the only way to look into another person's fault. It is also a real widening of what an administrator can see, hence D5 and D6. |
| D8 | **The screen** lists exchanges, newest first, by person, circle, kind and day. A circle's list includes a question asked from Home that was sent facts of that circle. Opening one shows the steps in order, with a search in the text. Everything is shown as text. | A question from Home is where both yoga answers went wrong. |
| D9 | **Owner: kept 14 days** (`CACI_COMM_LOG_DAYS`, 1 to 90) and at most 200 MB, the oldest going first. A button clears one person's, one circle's or all of it. | Long enough to look into a fault. |
| D10 | **Its own file, `comm-log.db`, which backups leave out.** Instructions and schemas, the same in every call, are stored once. | It can be deleted whole; a backup would keep the words past their time. |
| D11 | **Deleting follows through:** an account's or a circle's exchanges go with it, and "Remove for everyone" also deletes the exchanges that fact was sent in. As this is a second file, what a crash leaves behind is removed at the next start. | A removed fact must not live on in the log. |
| D12 | **Never recorded:** passwords, session cookies, access keys, the API key, join links, and comments on entries. | The first five are secrets; the last never reach a model (R-030 D18). |
| D13 | **The log never affects the answer.** If it cannot be written, the operator is warned once and the person's request carries on. | As for usage records (R-024). |
| D30 | **Owner: the Pi has it too, in step with the development copy.** The same version and the same setting; there also it is off until the operator turns it on, and the notice shows while it is on. | It is useful there for real faults. |
| D31 | **Owner: before production it is removed or locked down.** This is a release gate: nobody outside the family uses a service with D7 as it stands. | Reading everyone's private words is a testing tool, not a feature. |

### Part B: export and repeat

| ID | Decision | Reason |
|----|----------|--------|
| D14 | **Owner: the log can be exported from the admin area,** so that scenarios are captured and tested automatically and repeatedly. | Real use becomes tests. |
| D15 | **An export** is one person's or one circle's exchanges over chosen days, downloaded as one JSON file with a version. It can be read by eye. | One format for every use below. |
| D16 | **Play back, free.** `npm run replay -- <file>` runs the steps against today's code on an empty data folder, with the clock set to each step's time. The recorded replies stand in for the model. | It tests CaCi's own code: what is chosen to send, the guard, the filing, the lists and the access rules. It costs nothing, so it can run in every gate. |
| D17 | **Play back reports two things apart:** *what we send has changed* (with the difference) and *what the person sees has changed*. If the request changed, the recorded reply may no longer fit it, so that step is reported as **not proven**, never as passed. | A recorded reply says nothing about how the model would answer a new request. |
| D18 | **Ask again, paid.** The same file becomes a brain-eval scenario, run on a real model with the existing `--file-with` and `--answer-with`, its estimate printed first and its spending limit as today. | It tests the model and the instructions, and compares models. |
| D19 | **A person says what is right.** On an exchange, the administrator may add "it should say" and "it must not say". These become the scenario's checks. An exchange with neither is played back, but not scored. | The log knows what was answered, not whether it was right. The 7pm answer would otherwise be captured as correct. |
| D20 | **An export begins from an empty brain or it says so.** If the log does not reach back to the brain's first note, the earlier facts are included as a starting state, and the file is marked as starting part-way. | Otherwise a replay would miss facts and fail for the wrong reason. |
| D21 | **Real words stay out of the project.** Every export is marked `real` until the administrator ticks that all of it is invented. The export screen offers a list of replacements (Lizzy to Priya), applied to the whole file. A test refuses a `real` file in the project folder, and `replay` sends nothing to a model. | The scenarios folder holds invented data only (R-013). Replacing known names does not make the rest anonymous. |

### Part C: saved chats

| ID | Decision | Reason |
|----|----------|--------|
| D22 | **Owner: chats are not lost. They are kept in the local database and cost no model calls.** | A reload should not lose an answer. |
| D23 | **One saved chat for each person in each place:** Home, and each circle. It opens at the latest 50 messages, with "Show earlier", on any device they sign in to. | As the threads are today. |
| D24 | **It holds what the person saw:** what they typed, the answers with their sources, and what was filed. It is read by that person only: not the administrator, a circle's owner, or an agent. | It is theirs. |
| D25 | **Saved messages are never sent to the model.** | It would cost money, and an old answer could be taken as fact. Follow-up questions would need their own decision. |
| D26 | **An old answer shows its date, and has "Ask again" in place of its buttons.** Numbers such as `/paid 2` refer only to an answer given since the page was opened. | The facts may have changed since, and a number must not act on the wrong fact. |
| D27 | **Access is checked again on opening.** If an answer used a fact the person can no longer read (it was removed, they left the circle, or an entry was unlinked), the answer is replaced by "This answer is no longer available". | One rule for every way of losing access. |
| D28 | **Owner: kept 90 days** (`CACI_CHAT_DAYS`), as the change log is. The person can clear a chat at any time. It goes with their account, and a circle's chats go with the circle. | Clearing a chat never removes a fact. |
| D29 | **Saved on the server only.** Nothing is stored in the browser, and signing out still empties the screen. | A shared phone shows nothing after signing out. |

**Out of scope:** the model using earlier messages; searching chats; sharing a chat; judging answers with a model; recording clicks or page errors; the model's private thinking, which the provider does not return in full.

## Earlier decisions this changes

- **R-011 D15** (nothing is kept of a status) and **R-016 D8, D22 and UP-AC-10** (the thread is in memory only): replaced by Part C. Nothing being stored in the browser stays.
- **R-017** ("Questions, Pulses, rejected proposals and failed writes keep nothing"): still true of the change log, no longer of CaCi as a whole.
- **R-002 to R-004** (the administrator cannot read others' brains): still true, except for the log while it is on (D7).
- **R-024** is unchanged: usage records still hold no text.

## Acceptance criteria

| ID | Criterion |
|----|-----------|
| CL-AC-01 | With the log on, a note, a question, a Pulse, a quick command and a verb each make one exchange; its request and reply equal, character for character, what the model client was given and gave back. |
| CL-AC-02 | A repaired, refused, failed or timed-out call shows each attempt and its reason. A reply that was not valid JSON is kept as it came. |
| CL-AC-03 | For a question about yoga, the screen says whether the 6pm fact was among those sent. |
| CL-AC-04 | With the log off, no file is made and no text is kept. With it on, both apps show the notice. |
| CL-AC-05 | Anyone but the administrator gets the not-found answer from every log route. |
| CL-AC-06 | Marker words for each secret and for an entry's comment, used through every route, are nowhere in the log or an export. |
| CL-AC-07 | After an account, a circle or a fact is deleted, a search of the file finds none of its words from the exchanges, also when the service was killed between the two steps. |
| CL-AC-08 | With the log file unwritable, every request answers as it would without the log. |
| CL-AC-09 | Yoga from an empty circle (weekly on Friday, 7pm, 6pm in January, 1 January cancelled, the £8 payment, two questions) is exported and played back twice with the same result and no model call. |
| CL-AC-10 | A changed instruction file is reported as "what we send has changed", and the step as not proven. A deliberate fault in the lists is reported as "what the person sees has changed". |
| CL-AC-11 | The same export with "it should say 6pm" runs in the brain-eval on the demo model, and a 7pm answer fails. |
| CL-AC-12 | A `real` export is refused inside the project folder, and replacements reach every part of the file. |
| CL-AC-13 | After a reload, and on a second device, the chat is there and no model call was made. The next model request holds none of it. |
| CL-AC-14 | After leaving a circle, or "Remove for everyone", an old answer that used those facts is not shown, from Home either. |
| CL-AC-15 | Nobody else, the administrator included, can read a person's saved chat. |

## Threats

| Threat | Answer |
|--------|--------|
| The administrator reads private notes | Off by default, a notice while on, soon deleted (D5, D6, D9). While it is on, **this is accepted, not prevented**. |
| The log outlives what was deleted | D9 to D11. |
| Real words reach the repository or a model | D21, and `replay` has no model client that can send. |
| A recorded text acts as markup or as instructions | Shown as text only. A replay gives it to the same code, with the same guard, as the first time. |
| An old answer shows what someone may no longer see | D27. |
| Someone uses another person's unlocked phone | Saved chats make this worse than today. Signing out empties the screen; the session limits are unchanged. |

**Residual risks:** the files are plain text to whoever can read the data folder; an exported file is outside CaCi's control; the log cannot show anything from before it was switched on, the two yoga answers included; the person's own typed words stay in their chat when a fact made from them is removed, until they clear it.

**The release gates are not met by any of this.** It adds stored personal data, so a notice, how long it is kept and who can read it belong in the risk assessment before anyone outside the family is recorded.

## Proposed order

1. **Part A**: it answers the 6pm question.
2. **Part B**: the yoga case becomes the first captured scenario, before its fix, so the fix can be seen to work.
3. **Part C**. It needs a `users.db` version, which Y2 also does; whichever is built first takes 18.

No part needs a paid run to build. CL-AC-03 needs a few questions on the real model, about 2 to 3 cents each on Opus 5.5.

## Settled with the owner (2026-12-31)

1. The administrator may read everything for now, personal brains included (D7); to be removed or locked down before production (D31).
2. It may run on the Pi, kept in step with the development copy (D30).
3. 14 days for the log and 90 days for chats (D9, D28).
