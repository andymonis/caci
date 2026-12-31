# Types: What Kind of Thing a Fact Is, and Done — Specification

**ID:** R-031. **Status: confirmed by the owner 2026-12-30, with its plan (Y1 and Y2, T-456 to T-480) and the two earlier decisions it changes; proposed 2026-12-26; D30 to D33 settled 2026-12-29. Y1, the types and the lists (T-456 to T-469, T-484), and Y2, Done (T-470 to T-480), are built; `/summary` is put off (D30).** It replaces the first draft of this spec, "Open Issues and Done" (2026-12-24), and takes it in. D1 to D6, D29 and the principle are the owner's (2026-12-24 to 29); the rest is proposed. Its companion is Amendment 1 of [R-025](R-025-verbs-and-resolution.md) (a readable Pulse, and "not for me, this time"), whose Part 1 is built first, as the buttons here live in its Details. **The payment ledger is not in this spec**; it gets its own afterwards.

## Principle (owner, 2026-12-24)

**The brain is not a task engine and does not aim to be one.** It is a consolidated shared memory: facts, tasks, notes and ideas live in it together, and need to be interpreted differently. That is where the model helps. People may put in completely unstructured thoughts, and CaCi applies some control. So here:

- **Nothing is asked of the writer.** No form, type or keyword is needed; any note is accepted.
- **Anything unclear is a plain note.** "Maybe a night ride one year?" is kept and found like any other thought.
- **A reading may be wrong and situations change**, so a type can be corrected, and Done undone.

## Overview

Every fact is stored alike, so CaCi cannot tell "toilets need sorting" (work to do) from "it starts at Wood St" (just true). By reading the code, three things go wrong; none is measured yet:

1. **Nobody can say something is finished for the team.** `clear` hides it from one person, and `remove` deletes it with its history.
2. **A better fact may not close it.** Filing replaces a fact only when the new one gives a new value for the same attribute, so "arranged with Bogs-are-us to provide the toilets" may leave "toilets need to be resolved" standing.
3. **Kinds drift.** A payment request may be filed under `financial`, `payment`, `money` or `payments`, all reasonable, so no list of payments can be trusted. Nothing is lost, but confidence is.

This spec gives each fact one **type** from a short fixed list. A **category** says what a fact is *about* and stays free; a **type** says what it *is* and is fixed. "Pay the toilet deposit" is a payment, about toilets.

## Decisions

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Owner: certain things need specific processing**, so a fact has a type. | Generic data is hard to process and easy to mistake. |
| D2 | **Owner: the list is fixed in CaCi and given to the model**, so people and notes are filed alike. | Consistency, and lists that can be trusted. |
| D3 | **Owner: quick commands** such as `/payments` and `/questions`, documented for users. | Finding things without guessing at words. |
| D4 | **Owner: Done means resolved**, needing no further work, for everyone in the circle. **A better fact also does it.** | What a team means by done. |
| D5 | **Owner: only an owner or a manager may close or reopen**, by button or by note. In a person's own brain, that is the person. | Finishing something for everyone is the organisers' call. |
| D6 | **Owner: Done is separate from "Not for me"** (R-025), which stays personal. | Two meanings, two buttons. |
| D7 | **Five types:** `note`, `task`, `question`, `event`, `payment` (see *The types*). To-do and reminder are not separate: they are a `task`, with a date if it has one. | Types that overlap would bring the drift back. |
| D8 | **One type a fact, in a field of its own**, chosen by the model from the list. Missing or unusable means `note`; it never stops a note being filed. A note saying several things is already split into facts, each with its own type. | Code can rely on it; the writer is never blocked. |
| D9 | **The list lives in code, not in a settings file.** The wording that explains each type to the model lives in `controls/`. | Each type has code behind it. |
| D10 | **Categories stay free.** The controls tell the model to name the subject and never the kind (not `payments` or `to-do`). Code does not refuse such a name; the evaluation counts them. | Refusing could fail a person's note over a label. |
| D11 | **Open and closed.** A task or a question is open when filed. A payment is open when the note asks for money still to be paid, and not when it says some was paid. Notes and events have no state. | "Rider2 has paid" is not a request. |
| D12 | **Closing is one state, however it happens:** the fact is kept with `state: "closed"` and the time, and, when a note closed it, the id of the fact that settled it. Code writes these, never the model. | Kept as history (as R-027), reversible, one path to test. |
| D13 | **Closing by note:** filing may name, in a list `closes`, open facts the note settles or answers. Code accepts only open facts it was shown. **Progress is not closing:** "asked Bogs-are-us for a quote" leaves the task open. One person paying does not close a request made to everyone. When unsure, it stays open. | Wrongly open is a nuisance; wrongly closed is work forgotten. |
| D14 | **Owner: the chat stops at a preview when a note would close something:** "This closes: Toilets need to be resolved", ticked, and it can be unticked. Other notes file at once where they do today. | The person sees it before it happens. |
| D15 | **A member's note is filed but closes nothing.** The chat says "This may settle: Toilets need to be resolved. An owner or manager can mark it done." Replacing an open fact with one that is not open counts as closing, so a member's note leaves both. | D5, without losing what a member knows. |
| D16 | **The type is shown and can be corrected:** in every preview before approval, and later in Details, under More, by an owner or manager. The chat's receipt says what was filed ("Recorded: 8 tasks"). | A wrong type hides a thing from its list, so it must be easy to see and fix. |
| D17 | **Buttons follow the type.** Task: **Done**. Question: **Answered**. Open payment: **I've paid** (personal, R-025's `pay`), and **Done** under More for an owner or manager (the request is finished for everyone). Note and event: **Not for me**. "Not for me" is under More on the others. Done and Answered need no confirmation and offer **Undo**. | A button appears only where it means something. |
| D18 | **Quick commands:** `/tasks`, `/questions`, `/payments`, `/events` and `/help`. Each is **a plain database lookup: no model call, no cost, the same answer every time**. In a circle it lists that circle; on Home, everything the person can read, with where each is from. Open ones by default; `/tasks all` adds the closed. Dated first, soonest first, then newest; 20 at a time. | Confidence comes from completeness. |
| D19 | **A list is an answer like any other:** numbered, with the buttons of D17, so `/done 3` works on it. What the person has hidden is shown as "Hidden for you · Undo". | One way of working, and a place to undo. |
| D20 | **The verb `pay` becomes `paid`**, so it cannot be mistaken for `/payments`. Old records of `pay` stay valid. A verb may not take the name of a quick command; the start-up check refuses it. | `/pay` and `/payments` are one slip apart. |
| D21 | **Hidden index categories**, as R-028's months: one for each type but `note`, and one for everything open. Filing is shown the brain's open facts through it (newest first, at most 40), and checks read open ones through it (at most 100 a brain, with the true count told to the model). | "Bogs-are-us confirmed for June" shares no word with "toilets"; an old task must not be lost behind newer facts. |
| D22 | **Checks leave closed facts out for everyone; a typed question still finds them**, marked closed, with the date and what settled them. | "Are the toilets sorted?" deserves "yes, Bogs-are-us". |
| D23 | **Audience and edition (R-029, R-030):** lists and links show only what the person may read. The link from a closed fact to the one that settled it needs sight of both. An edition's fact closes only that edition's; a standing one may close either. | No leaks; 2027's toilets do not settle 2028's. |
| D24 | **The change log** records `closed` and `reopened` with who and when, and a corrected type as `updated`. This needs a migration of `users.db`, whose table lists the allowed actions. Who closed something is not stored in the fact or sent to a model. | Accountable to those who may read the log. |
| D25 | **Reopening** opens it for everyone and leaves the fact that settled it alone. | Undo must not delete a true fact. |
| D26 | **Agents** see the type and state, and cannot close, reopen or retype. | R-025 D13: an agent never edits a circle brain. |
| D27 | **No automatic backfill.** Facts already filed read as `note`; an owner or manager can give one a type in Details (D16). | As R-028 D4. |
| D28 | **Out of scope:** the payment ledger; types made by users or operators; who is responsible, priority, sub-tasks, reminders, boards; merging categories about the same subject (R-021). | CaCi is the brain, not a task manager. |
| D29 | **Owner: a summary**, `/summary` in a circle or on Home, and `/summary yoga` about one subject: **what is true now**, as one short paragraph, then **what changed** (each replaced value, with its date), then what is still open. Unlike the lists it **asks the model**, so it counts towards the hourly limit and is metered as a check. It says what it assumed ("the correction only mentions the day"). | From the owner's comparison with Opus on the same messages (2026-12-29): a clear summary was the best part, and CaCi has none; a Pulse is only about what needs attention. |
| D30 | **Owner (2026-12-29): two milestones, and `/summary` later.** Y1 is the types and the lists; Y2 is Done and closing by note. D29, TY-13 and TY-AC-14 move to the Backlog. | Something to try sooner, and less at once. |
| D31 | **Owner (2026-12-29): a plain price is a `note`** ("Yoga costs £8 a class"). Money is a `payment` only when it is asked for, owed or paid. | `/payments` stays short and can be trusted. |
| D32 | **Owner (2026-12-29): in a circle that repeats, "I've paid" is offered only on a fact of one edition.** A standing request has "Not for me" under More. The weekly version waits for Part 2 of R-025's Amendment 1. | One press would hide a standing request every week (seen at B6's hand check). |
| D33 | **Owner (2026-12-29): the event is the fact that states the day, and it brings its time and place with it**, in lists and in checks. Code finds them by the subject part of the key ("quiz / date", "quiz / time"), among current facts the person may read, of the same edition or standing. | Since C1 a day and its time are separate facts, and "Sunday 21 March" without 7pm is half an answer. |
| D34 | **Owner (2026-12-30): an amount asked for and the day to pay it by are one fact**, dated and due. A later payment ledger gives each payment an id of its own. | Filed apart, one request was two rows in `/payments`, and paying one left the other. |

**Two earlier decisions change (confirmed by the owner, 2026-12-30).** R-009 kept tasks and actions out of the brain; the owner relaxed that on 2026-10-22 for follow-up actions with no deadline, and this goes further. R-028 D16 left out an open or done state on facts; this adds it.

## The types

| Type | It is | Example | Has a state |
|------|-------|---------|-------------|
| `note` | Anything else: a fact, a decision, an idea, a thought | "It starts at Wood St"; "maybe a night ride one year?" | No |
| `task` | Something still to be done or arranged, once, for the brain as a whole | "Toilets need to be resolved"; "licence form due by 1 March" | Open, closed |
| `question` | Something nobody has settled yet, that needs an answer or a decision | "What are our sunk costs?" | Open, closed |
| `event` | Something that happens at a time | "The ride is in June 2027" | No; its date says |
| `payment` | Money asked for, owed or paid | "£8 a class, please pay by Friday"; "Rider2 has paid" | Open while asked for |

When two fit: money asked for, owed or paid makes it a `payment` (a plain price does not, D31); something to do makes it a `task`, even with a date; otherwise `note`.

## Requirements

| ID | Requirement |
|----|-------------|
| TY-01 | The categorise reply carries `type` on facts only, from the list; `open` (only `true`) on a payment only; `closes` with only numbers of open facts it was shown. The guard refuses the fields of D12 and the index categories by name. |
| TY-02 | A fact with no usable type is filed as `note` and the filing succeeds. |
| TY-03 | A note's facts, what it closes and the index links are one atomic write. If something it closes has changed since the preview, that is a changed preview and nothing is written. |
| TY-04 | Unticking a closing leaves that fact open; the note's facts are still filed. |
| TY-05 | The role of D5 is checked in code at preview and again at approval, on `closes` and `replaces` alike. |
| TY-06 | An open fact replaced by another open one ("six toilets needed, not ordered") stays open through the new one. |
| TY-07 | `done` goes through the existing resolve route with a new effect `close`; new routes reopen, set a type, and list by type. Each checks the read right first, so a stranger gets the usual not-found, then the role. Closing a closed fact changes nothing and says so. |
| TY-08 | A list by type is complete: every matching fact the person may read is reached by paging, whatever the brain's size. It makes no model call, and works when the model is unavailable. |
| TY-09 | The index categories are hidden everywhere the month and edition ones are. |
| TY-10 | The Brain and the export show each fact's type and state. |
| TY-11 | The free demo model gives types to plainly worded notes and closes tasks, so the flow can be tried without cost. |
| TY-12 | The quick commands are listed by `/help` and in the README. |
| TY-13 | A summary is made from the facts the person may read, chosen as for a question and bounded as one is; it cites its facts like any answer, says when some were left out, and is not saved. |

## Acceptance criteria

| ID | Criterion |
|----|-----------|
| TY-AC-01 | Given the HydraRide notes, the eight listed issues are tasks or questions and all open; the definition and the place are notes. |
| TY-AC-02 | Twenty ways of asking for a payment, from different people and under different categories, all appear in `/payments`. |
| TY-AC-03 | `/tasks` in a brain of 5,000 facts lists every open task, the oldest included, with no model call. |
| TY-AC-04 | A manager presses Done on toilets: it leaves everyone's Pulse and `/tasks`, the change log says who and when, and Undo brings it back for everyone. |
| TY-AC-05 | An owner's "Arranged with Bogs-are-us to provide the toilets" proposes closing toilets and nothing else; once approved, "are the toilets sorted?" names Bogs-are-us. |
| TY-AC-06 | "Asked Bogs-are-us for a quote" closes nothing; nor does "Rider2 has paid" close a request made to everyone. |
| TY-AC-07 | The same Bogs-are-us note from a member is filed, toilets stays open, and the member is told who can close it. |
| TY-AC-08 | A member and an observer cannot close, reopen or retype, and see no button for it; a stranger gets the same not-found as for a made-up circle. |
| TY-AC-09 | In an individual circle, `/payments` shows a member only what they may read, and nothing (a count, a link) tells them of the rest. |
| TY-AC-10 | A 2027 fact does not close a 2028 task. |
| TY-AC-11 | A half-formed thought is filed as a note, with no question asked and no extra step. |
| TY-AC-12 | A note given the type `task` afterwards appears in `/tasks` and, while open, in the Pulse. |
| TY-AC-13 | On the paid run, nothing is closed that the notes do not settle. Wrong types and categories named after a kind are counted and explained to the owner. |
| TY-AC-14 | Given the owner's five yoga messages sent one at a time, `/summary` gives Friday, 7pm, 45 minutes, the village hub at Christ Church, a water bottle and the mats, and says the day changed from Thursday. |

## Threats and controls (reviewed below, with their tests)

| Threat | Control |
|--------|---------|
| The model closes something not settled, and work is forgotten | Stays open when unsure (D13); shown and ticked first (D14); reversible (D25); the log says who (D24). |
| A wrong type hides a thing from its list, and the list is trusted | Shown at filing and correctable (D16); still found by asking; measured (TY-AC-13). |
| Words in a note tell the model to close everything | Notes are data; only open facts it was shown can be named (TY-01); a person approves. |
| Someone without the right closes a team's task | The role is checked in code, for the button and for a note (D5, TY-05). |
| A list or a link shows a hidden fact | Every read goes through the person's own view of the circle (R-030 D15, D23). |
| Two people act at once | One atomic write, checked against the preview (TY-03). |

## Review of Y1 (T-469, 2026-12-30)

Only what Y1 built; the threats of closing (D12 to D15) are in the review of Y2, below. A test holds each name below.

| Threat | Covered by |
|--------|------------|
| A wrong type hides a thing from its list, and the list is trusted | Shown and correctable before filing and after: `src/caci/fact-types.test.ts` — "the preview numbers the facts with their types, and the approval may change one"; `web/chat-verbs-page.test.mjs` — "choosing sends nothing until the button is pressed; then the buttons follow the new type wherever the fact is cited, and the focus stays"; `src/service/types-end-to-end.test.ts` — "a team files its issues, corrects a kind before and after filing, and finds each in its list with no model, after a restart too". Measured on Opus: 38 of 38 |
| The model writes a state, or files into the system's index | Refused by name: `src/llm/capabilities/categorise/guard.test.ts` — "is only for facts, and the fields of a closed fact are the system"; the index is hidden: `src/caci/fact-types.test.ts` — "neither filing nor an answer is told of it, even when the words match its name" |
| Someone without the right changes what a fact is for everyone | The role is checked in code, before the fact is looked for: `src/caci/fact-types.test.ts` — "a member and an observer are refused, for a real fact and a made-up one alike; nothing changes"; `src/caci/fact-types.test.ts` — "a stranger gets the made-up-circle answer, and someone signed out is told so" |
| An agent changes a type | No tool offers it: `src/agent/tools.test.ts` — "cannot be changed by an agent: no tool offers it, even to a key that may resolve, and a type sent with one is refused by name" |
| A list, its total, a page or an event's place shows a hidden fact | Every read goes through the person's own view: `src/caci/fact-list.test.ts` — "in an individual circle a member gets what is for them, and neither the total nor a page hints at the rest"; `src/caci/fact-list.test.ts` — "a cursor is good only for the person, the list and the brain it was given for"; `src/caci/companions.test.ts` — "each event carries them; other lists do not; a member of an individual circle gets none that is not for them" |
| A list leaves something out without saying so | `src/caci/fact-list.test.ts` — "in 5,000 facts every open task is reached by paging, the oldest included, once each"; `src/caci/fact-list.test.ts` — "a fact filed between two pages repeats none and hides none" |
| Two people act at once, and the index and the fact disagree | One write: `src/app/type-links.test.ts` — "moves the index links with the type in one write, and leaves the rest of the fact alone"; `src/app/type-links.test.ts` — "a fact deleted since the preview is not brought back by leaving the index" |
| A new field of the reply makes the model skip another without a word (it happened: T-484) | What every fact needs is first and required: `src/llm/capabilities/categorise/prompt.test.ts` — "what a fact must have is listed before what it may have, in every kind of brain, as a model cannot go back to a property it passed (T-484)"; the evaluation judges dates: `dev/brain-eval/types.test.mjs` — "checks the date when it is stated, on the same fact as the type: a deadline filed apart from its amount does not count" |

| ID | Checked by |
|----|------------|
| TY-AC-01 | `src/service/types-end-to-end.test.ts` — "a team files its issues, corrects a kind before and after filing, and finds each in its list with no model, after a restart too"; on Opus: the eight issues are open tasks, the definition and the place notes |
| TY-AC-02 | `src/caci/fact-list.test.ts` — "twenty requests filed under different subjects are all in one list (TY-AC-02)"; on Opus: twenty requests, twenty open payments |
| TY-AC-03 | `src/caci/fact-list.test.ts` — "in 5,000 facts every open task is reached by paging, the oldest included, once each" |
| TY-AC-08 | For types: `src/caci/fact-types.test.ts` — "a member and an observer are refused, for a real fact and a made-up one alike; nothing changes". Closing and reopening: the review of Y2 |
| TY-AC-09 | `src/caci/fact-list.test.ts` — "in an individual circle a member gets what is for them, and neither the total nor a page hints at the rest" |
| TY-AC-11 | `src/service/types-end-to-end.test.ts` — "a team files its issues, corrects a kind before and after filing, and finds each in its list with no model, after a restart too" |
| TY-AC-12 | For the list: `src/service/types-end-to-end.test.ts` — "a team files its issues, corrects a kind before and after filing, and finds each in its list with no model, after a restart too" |

**Not covered, with the reason.** The paid runs are one repeat of invented notes in shared circles: filing in an **individual** circle has not been run on Opus since types, though its reply schema changed most. C1's choir corrections ran on 2026-12-30 with the model comparison: 4 of 4 on Opus.

## Review of Y2 (T-479, 2026-12-31)

Every threat above that closing adds or touches, and two found while building. A test holds each name.

| Threat | Covered by |
|--------|------------|
| The model closes something not settled, and work is forgotten | Told to leave it open when unsure: `src/llm/capabilities/categorise/closes.test.ts` — "the rules say progress is not closing, one person paying is not everyone, and to leave it open when unsure (D13)". Shown first, ticked, and can be left open: `src/caci/closing-by-note.test.ts` — "one left open stays open, and the facts are still filed (TY-04)"; `web/chat-page.test.mjs` — "a note that would close something stops at a preview, ticked; one left open is sent so (R-031 D14); a note that closes nothing does not stop"; `web/capture-page.test.mjs` — "each is listed, ticked; one unticked is sent as left open; and what was closed is said". Reversible: `src/caci/fact-closing.test.ts` — "opening it again leaves the fact and its links exactly as before it was closed, and is logged". Measured: `dev/brain-eval/closings.test.mjs` — "a closing without support is FAILED in the report, and one left open is a miss" |
| A wrong type hides a thing from its list, and the list is trusted | As in Y1. A check says how many are open even when it shows fewer: `src/caci/open-in-checks.test.ts` — "at most 100 of one brain, the newest, before any other undated fact, with the true count" |
| Words in a note tell the model to close everything | A model that obeys closes nothing by itself: `src/service/closing-end-to-end.test.ts` — "a note that says to close everything: a model that obeys closes nothing by itself, only what it was shown can be named, and a member"; only numbers it was shown: `src/llm/capabilities/categorise/closes.test.ts` — "anything else refuses the whole reply, saying why"; an open fact's own words cannot end its block: `src/llm/capabilities/categorise/closes.test.ts` — "the list comes last in the context, numbered, with its type and edition, and escaped" |
| Someone without the right closes a team's task | By button: `src/caci/fact-closing.test.ts` — "a member and an observer are refused, for a real fact and a made-up one alike; nothing changes"; by a note, naming it or replacing it: `src/caci/closing-by-note.test.ts` — "filed, closes nothing, and the preview says who can"; the right lost before approving: `src/caci/closing-by-note.test.ts` — "a manager made a member between the preview and the approval: nothing is written, and the new preview says who can close it"; every role over HTTP: `src/service/closing-end-to-end.test.ts` — "each role may do what it may and no more; it lasts a restart" |
| A list or a link shows a hidden fact | What settled a fact is said only to someone who may read both: `src/caci/individual-view.test.ts` — "a closed fact says what settled it only to someone who may read that too (R-031 D23)"; filing is shown only what the person may read: `src/caci/open-for-filing.test.ts` — "only what the person filing may read"; nor does a count tell: `src/caci/open-in-checks.test.ts` — "a member of an individual circle is told only of those they may read" |
| Two people act at once | `src/caci/closing-by-note.test.ts` — "two people approve notes that settle the same task at once: it is closed once, and the other sees a new preview"; `src/caci/closing-by-note.test.ts` — "what it closes was closed meanwhile: nothing is written, the new preview no longer closes it, and approving that files the note"; `src/caci/fact-closing.test.ts` — "closing a closed fact changes nothing and says so, also when two people press at once" |
| An agent closes or reopens | A key that may resolve is refused: `src/agent/tools-resolve.test.ts` — "is refused in a circle and in the person\'s own brain, for an owner\'s token too, and nothing changes" |
| A closed fact is taken for one still to be done, or for one that never was | Left out of checks, found by a question and marked: `src/caci/closed-facts.test.ts` — "a question finds it, marked closed with its date and what settled it, and its raw fields are not repeated"; `src/caci/closed-facts.test.ts` — "no check has it, dated or not, overdue or not, for the owner or a member" |

| ID | Checked by |
|----|------------|
| TY-AC-04 | `web/verbs-journey.test.mjs` — "a manager presses Done on toilets" |
| TY-AC-05 | `src/service/closing-end-to-end.test.ts` — "a note from the owner closes one task" |
| TY-AC-06 | `dev/brain-eval/closings.test.mjs` — "files every note, closes the plainly settled tasks, and nothing the notes do not settle (TY-AC-05, 06, 07, 10)" |
| TY-AC-07 | `web/circle-chat-page.test.mjs` — "a member's note files at once and the thread says who can close what it may settle (R-031 D15)"; `src/service/closing-end-to-end.test.ts` — "a note from the owner closes one task" |
| TY-AC-08 | `src/service/closing-end-to-end.test.ts` — "each role may do what it may and no more; it lasts a restart"; no button: `web/chat-verbs-page.test.mjs` — "only for someone who may, and never on the rest (R-031 D17)" |
| TY-AC-10 | `src/caci/closing-by-note.test.ts` — "a circle that repeats (D23, TY-AC-10)" |
| TY-AC-12 | For the Pulse: `src/caci/open-in-checks.test.ts` — "an open task older than 5,000 facts is in the Pulse, and its closing takes it out" |
| TY-AC-13 | The paid run (T-480, 2026-12-31, Opus 5.5, one repeat): the five facts the notes of `what-a-note-settles` settle were closed, and nothing else; 42 of 42 types; no category named after a kind |

**Found and fixed while reviewing.** A storage failure while the role was read again at approval was taken for a lost right, and an owner's preview would have quietly stopped closing anything: `src/caci/closing-by-note.test.ts` — "nothing is written and the preview keeps what it closes".

**Found by the owner's hand check (T-501).** A browser tab loaded before Y2 approved at once a note that closed a task: only the page kept D14. Now the service refuses an approval that does not say what to leave open: `src/caci/closing-by-note.test.ts` — "approved by a page that did not say what to leave open, as one loaded before closings does: refused, nothing written, and it can still be approved".

**Listed, not fixed.** The role is read just before the write, not inside it: someone demoted in the same instant may still close, and Undo puts it back. The order of closing is held within one running service, which is how CaCi is deployed; two services on one database are not supported.

## Residual risks

1. **A list is only as good as the types.** It is complete for what was typed as a payment; a request filed as a note is missing until corrected.
2. **Subjects can still drift** (`toilets`, `toilet-hire`): types do not fix that (R-021 may).
3. **Amounts in notes still go to the model**, as today. Keeping them out is for the payment ledger, which needs its own way in.
4. **"Partly done" has no state:** "toilets booked, deposit not paid" closes a task and opens a payment, if the note says so.
5. **Beyond 40 open facts**, filing may not be shown an older one that shares no words with the note; Done still works.
6. **A task settled by a member's note stays open** until an owner or manager closes it.

## Measuring it

A new brain-eval scenario based on the HydraRide transcript, with **invented names**, plus payment requests worded in many ways and notes that settle, progress and merely mention things. First the free demo model, then a run on Opus. The owner agreed **$3 of model calls** (2026-12-24, and again for the wider scope 2026-12-26). None is spent before this spec is confirmed.

## Build order (planned 2026-12-29 as Y1, T-456 to T-469, and Y2, T-470 to T-480; `/summary` in step 5 is deferred by D30)

1. The type at filing: reply, guard, controls text, demo model, previews and receipt.
2. The index, and the quick commands with their lists.
3. The closed state, the change log migration, Done, Answered, Undo and correcting a type.
4. Closing by note, with the preview and the member's case.
5. Checks, answers and `/summary`.
6. The scenario, the paid run, the security review, the README and the owner's hand check.
