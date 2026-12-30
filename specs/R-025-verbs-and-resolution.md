# Verbs and Fact Resolution: Dealing With a Fact From My View — Specification

Nov 23, 2026 · @Andy

**Status: confirmed 2026-11-25 (the owner asked for the build to start with D1 to D18 as written; planned as milestone R1, T-336 to T-351).** D1 to D8 are the owner's (2026-11-23, from a discussion of Pulse results that are hard to confirm as done). D9 to D18 were proposed and stand.

**`pay` is called `paid` since 2026-12-30** (R-031 D20), so it cannot be mistaken for the list `/payments`; nothing else about it changed, and records made with `pay` stay valid. This spec keeps the name it was written with.

## Overview

A Pulse or status answer lists facts such as "pay for this week's yoga class". Afterwards the person wants to say it is dealt with and have it leave their view, without guessing at natural English: "I did X" can match the wrong fact or none. Today a fact is either present or replaced, and the only way to touch it is a new note that the candidate search tries to match.

This spec adds two things:

1. **Resolution**: a small per-person record saying *I have dealt with this fact*. Status answers (the Pulse and the other checks) leave out facts the person has resolved, for that person only. **The fact itself is not changed**, so other members of a circle still see it.
2. **Verbs**: a short, operator-defined vocabulary (`/clear`, `/pay`, ...) that names what the person did. A verb is applied to an **exact fact reference**, never to free text, and works the same through the chat, a button, the HTTP API and MCP.

CaCi stays the brain. A verb never makes a payment or calls any outside system: it records that the person did something, in words an agent or tool can read and act on (D4).

## Decisions

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Owner: a vocabulary of verbs**, with `/pay` and `/clear` first and more later. | A named action is unambiguous where "I did X" is not. |
| D2 | **Owner: any fact can be resolved**, not only facts marked as to-dos. | No marker or extra extraction step at filing. |
| D3 | **Owner: interface-agnostic.** The operation is one controller method taking an exact fact reference and a verb; the chat, buttons, HTTP and MCP are thin adapters. A narrow MCP tool is allowed (see D13). | CaCi must not be tied to one GUI. |
| D4 | **Owner: a verb is a signal.** `/pay` means "I have paid this, outside CaCi, through a payment system". CaCi records it and never pays, calls or holds credentials for anything. | CaCi is the brain; agents and tools act. |
| D5 | **Owner: resolving is personal, deleting is the owner's.** A member who resolves a fact in a circle brain clears it from their own view only; the fact remains valid for everyone else. **Only the owner of that circle can delete the fact** (for example the yoga class owner and the payment request). | The recurring yoga request belongs to the circle, one member paying it must not remove it for others. |
| D6 | **Owner: in your own brain, `/clear` deletes the fact** (the change log keeps what it said). In a circle it hides the fact for you. | In a brain only you read, hiding and deleting are the same; deleting avoids clutter (R-014). |
| D7 | **Owner: resolutions are private.** They are never in the circle's change log or visible to other members. | Others should not see that you have paid. |
| D8 | **Owner: recurring requests are option A.** The circle owner (or an agent) posts each week's request as a new fact; a resolution is tied to that fact, so next week's new fact appears fresh. No repeat rules or occurrence dates are built. | Smallest build; real use will show whether repeat rules are worth it (Backlog). The record has no occurrence field today. |
| D9 | **Verbs live in a text file in the repo**, `controls/verbs.json`, read at start-up and validated strictly (unknown fields refused; a bad file stops the start naming the file, like `controls/` and the check texts). Each verb has a `name` (1 to 20 characters of `a-z0-9-`), an `effect` (`clear` or `remove`) and a one-line `help`. Users do not define verbs. | One place for the operator, same pattern as the other controls. |
| D10 | **Effects.** `clear`: in the person's own brain, delete the fact; in a circle, record a resolution for this person only. `remove`: delete the fact; allowed only for the owner of the brain (a person's own brain, or the circle's owner role) and in no other case. `/clear` and `/pay` use `clear`; `/remove` uses `remove`. | Matches D5 and D6. |
| D11 | **Which reads leave a resolved fact out**: the status context (Pulse, Coming up, Long range, a typed request) and the same checks through an agent. **Browsing the Brain, search and the change log are unchanged** and still show the fact, marked as resolved by you in the chat's source view. | Resolving is about what asks for attention, not about hiding knowledge. |
| D12 | **A verb takes an exact reference** `{ scope, id }`: the scope is `personal` or a circle, the id the fact's graph id. Status answers already carry these (`facts` on each point). In the chat, the answer shows numbered points and `/clear 2` or a button on point 2 is mapped to that point's reference by the page; the server never parses the number. A point citing more than one fact asks the person which. | Precision comes from the reference. |
| D13 | **MCP**: a `resolve_fact` and an `unresolve_fact` tool, each taking `{ scope, id, verb }` or `{ scope, id }`. They are available only for a token that was made with a new **`resolve` flag** and lists the circle (or personal) in its scopes; they write only the personal resolution record or, for `clear` in the person's own brain, delete the fact. They never edit a circle brain. A `resolutions` read tool lists the person's resolutions, so an agent can see `pay` signals. | Lets an agent act on a `pay` signal and close it, without a general write tool. |
| D14 | **Reading a fact is the right to resolve it.** Owners, managers, members and observers may resolve a circle fact for themselves. A stranger, a non-member and a made-up id get the one not-found answer; so does an id the person may not read. | A resolution writes nothing to the brain. |
| D15 | **A person can undo a resolution** (the fact appears in their checks again). A second verb on an already resolved fact replaces the verb. One resolution per person per fact. | Mistakes happen; keeps the table small. |
| D16 | **Storage**: a `ResolutionStore` port with a memory store and a SQLite store in `users.db` (schema version 11), a conformance suite, a database trigger clearing a person's resolutions when their user row goes and a circle's when the circle goes. At most 2,000 resolutions per person. Records for facts that no longer exist are removed by a daily clean that checks the fact exists, and at start-up. | Same pattern as the other stores; bounded. |
| D17 | **Slash input is never a note.** In the chat, text starting with `/` is a verb command: an unknown verb or a bad number is answered in the thread and nothing is filed or asked. | A mistyped verb must not become a note in the brain. |
| D18 | **Out of scope**: repeat rules and occurrence dates, pushing notifications, a payment or any outbound call, per-user verbs, an admin screen, resolving more than one fact at once, verbs on the Brain browse screen, visible-to-owner resolution counts (the owner uses the payment system to see who paid). | Keeps the first version small. |

## Goals and non-goals

**Goals**

1. A person deals with a fact precisely and quickly: a button, `/verb N`, an HTTP call or an agent tool.
2. A fact in a circle brain cleared by one person stays valid for the others and is deletable only by the owner.
3. The Pulse and checks stop showing facts the person has dealt with.
4. Agents can read `pay` signals and close them, without any general write access.

**Non-goals**

- Making payments or calling outside systems (D4).
- Repeat rules, due dates or occurrences (D8).
- Reminders or notifications (CaCi is the brain; the Pulse is a view you open).
- Letting a member delete a circle fact (D5).

## Definitions

- **Fact reference**: `{ scope, id }`, as carried on each status point.
- **Resolution**: the record `{ user, scope, fact id, verb, at }`, one per person per fact.
- **Verb**: an entry of `controls/verbs.json`.
- **Owner of a brain**: the person for their own brain; the owner role for a circle.

## Requirements

| ID | Requirement |
|----|-------------|
| VR-FR-01 | `controls/verbs.json` is read at start-up with the checks of D9; a missing or invalid file stops the start naming it and creating nothing; it ships with `clear`, `pay` and `remove`; the doctor checks it. |
| VR-FR-02 | The controller method `resolveFact(token, { scope?, id, verb })` takes only those fields (any other refused by name), checks the session, the scope under the read rule (D14), that the fact exists in that scope, and that the verb exists; every failure to read is the one no-such-circle or no-such-fact answer. |
| VR-FR-03 | Effect `clear` in the person's own brain deletes the fact (and tidies a category left empty) through the capture controller's write path with the change log's removed entry; in a circle it stores a resolution for the caller only and changes no graph. |
| VR-FR-04 | Effect `remove` deletes the fact (with the change log entry) only for the brain's owner; anyone else, an observer included, gets `FORBIDDEN` after the read check, and a stranger the not-found answer. |
| VR-FR-05 | `unresolveFact(token, { scope?, id })` removes the caller's own resolution and nothing else; with none it is a harmless no-op answered the same way. |
| VR-FR-06 | The status context leaves out, for the asker, entries the asker has resolved in the scopes read (D11); the left-out count reports them in the answer's note as resolved, not as too many; nothing else about the context changes; a recording adapter shows the status path still writes nothing. |
| VR-FR-07 | A resolution is private: no other person can read it through any route, it is not in the change log, the Brain, search, export of another person's data or any answer to another person. |
| VR-FR-08 | A person has at most 2,000 resolutions (`LIMIT_REACHED` beyond); the daily clean and start-up remove records whose fact has gone; a deleted account or circle removes its records by trigger. |
| VR-FR-09 | HTTP: `POST /api/facts/resolve` (`{ scope?, id, verb }`), `POST /api/facts/unresolve` (`{ scope?, id }`) and `GET /api/facts/resolutions` (the caller's own, paged), session cookie only; the scope as in the other routes; the statuses are the existing table. |
| VR-FR-10 | MCP: the three tools of D13, offered only to a token with the `resolve` flag; a token without it is told the tool does not exist; scopes limit them exactly as they limit the read tools. |
| VR-FR-11 | The chat treats input beginning with `/` as a command (D17): `/verb N` resolves the Nth numbered point's fact (one fact; more asks which), `/verb` alone applies to the last answer if it has one point, an unknown verb lists the known ones, and a verb on a read-only or missing target says why; the thread states what was done ('Cleared for you', 'Marked paid', 'Removed') in words from `help`. Each point also has one button per verb the person may use. |
| VR-FR-12 | The numbered points are shown with their numbers in the answer; the page holds the answer's references in memory only and forgets them with the answer. A reference whose fact has since gone is answered 'that fact is no longer there, ask again'. |
| VR-NFR-01 | No text from a fact is stored in a resolution record (only ids, verb and time); the verb text never reaches a model. |
| VR-NFR-02 | The verbs file and the resolution table never change what the model is told except by omitting resolved entries from the context. |
| VR-NFR-03 | A resolution never fails or delays a status answer: if the store cannot be read the context is built without the filter and a fixed-words warning is raised once. |

## Verbs shipped first

| Verb | Effect | Meaning | Help line |
|------|--------|---------|-----------|
| `clear` | clear | I have dealt with this. | Clear this for me. |
| `pay` | clear | I have paid this outside CaCi. | Mark this as paid. |
| `remove` | remove | Delete the fact (owner only). | Remove this fact for everyone. |

## Threats and controls

| Threat | Control | Covered by |
|--------|---------|------------|
| A member resolves a fact in a circle they cannot read, or in a made-up circle, to probe it | Reading is the right to resolve; every unreadable case is the one not-found answer, identical for real and made-up ids, over HTTP too. | `src/api/fact-routes.test.ts` — "a stranger, a non-member and a made-up circle get byte-identical 404s (VR-AC-04)"; `src/caci/controller-resolve.test.ts` — "a stranger, a non-member and a made-up circle get byte-identical answers (VR-AC-04)" |
| A member removes a shared fact for others | `clear` hides for the caller only; `remove` is owner only, checked after the read right, for every role. | `src/caci/controller-resolve-delete.test.ts` — "a manager, a member and an observer are forbidden, and nothing changes"; `src/api/fact-routes.test.ts` — "an observer may resolve for themselves; a member may not remove; the owner may" |
| A resolution hides something important from the person by accident | Reversible (`unresolve`), the Brain and search still show the fact, and the source view marks it as resolved by you. | `src/caci/controller-resolve-status.test.ts` — "the resolver sees resolvedByYou; anyone else sees nothing of it; the Brain and search are unchanged"; `src/caci/controller-resolve-status.test.ts` — "taking the resolution back brings the fact into the checks again (VR-AC-05)" |
| A mistyped `/verb` is filed as a note | Slash input is never a note (D17); an unknown verb or number is answered in the thread and nothing is filed or asked. | `web/chat-verbs.test.mjs` — "on Home, through Send and through Ask: nothing is proposed, approved or asked"; `web/chat-verbs-page.test.mjs` — "a mistyped verb is answered in the thread and nothing is filed or asked again" |
| An agent token resolves facts it should not | The `resolve` flag (off for every existing key), the token's scope list, no `remove`, and a delete only in a graph named for a person. | `src/agent/tools-resolve.test.ts` — "a token without the flag is told the tool does not exist, for every verb tool, and nothing is written"; `src/agent/tools-resolve.test.ts` — "the verb remove is refused for an agent, in every brain, and nothing is deleted"; `src/agent/tools-resolve.test.ts` — "reaches only a graph named for a person" |
| A typed number points at the wrong fact after the answer changed | The server never parses numbers; the page maps the number to a reference held for that answer only, and a gone fact is reported. | `web/chat-verbs.test.mjs` — "a point citing several facts asks which, and N.M picks one"; `web/chat-verbs.test.mjs` — "a fact that has gone says to ask again, and marks nothing as done" |
| The table grows without bound | Cap per person, a bounded daily clean that carries on where it stopped, triggers on account and circle deletion. | `src/resolutions/testing/cases.ts` — "a person may hold 2,000 records; one more is LIMIT_REACHED, but replacing one is still fine"; `src/resolutions/conformance.test.ts` — "is caught by at least one case"; `src/caci/resolution-clean.test.ts` — "is bounded, and the next run carries on where the last stopped, so every fact is reached" |
| One person's resolution visible to another | Private by construction: every read takes the user id; no route, log or answer includes another person's records. | `src/resolutions/testing/cases.ts` — "a person never reads another person"; `src/caci/controller-resolve.test.ts` — "a resolution record holds no text from the fact" |
| A failing store breaks a status answer | The context is built without the filter, with one fixed warning per stretch, and the answer is unchanged otherwise. | `src/caci/controller-resolve-status.test.ts` — "builds the context without the filter and warns once for the stretch" |
| A bad verbs file changes behaviour silently | Strict validation at start-up and in the doctor; a bad file stops the start naming it. | `src/caci/verbs.test.ts` — "refuses a bad name, effect or help and reports every problem at once"; `src/service/controls.test.ts` — "a missing or bad verbs file stops the start, names the file and leaves no data folder behind" |

### Where each criterion is checked

| ID | Tests |
|----|-------|
| VR-AC-01 | `src/caci/controller-resolve-delete.test.ts` — "leaves the fact and the change log alone (VR-AC-01)"; `src/service/facts-end-to-end.test.ts` — "the weekly yoga story" |
| VR-AC-02 | `src/caci/controller-resolve-delete.test.ts` — "a manager, a member and an observer are forbidden, and nothing changes"; `src/caci/controller-resolve-delete.test.ts` — "the owner deletes the fact for everyone; the change log records it and others" |
| VR-AC-03 | `src/caci/controller-resolve-delete.test.ts` — "deletes the fact and the category it leaves empty, and the change log shows both" |
| VR-AC-04 | `src/api/fact-routes.test.ts` — "a stranger, a non-member and a made-up circle get byte-identical 404s (VR-AC-04)"; `web/facts-service.test.mjs` — "resolves for you only, lists your own, takes it back, and a stranger and a made-up circle read the same" |
| VR-AC-05 | `src/caci/controller-resolve-status.test.ts` — "taking the resolution back brings the fact into the checks again (VR-AC-05)" |
| VR-AC-06 | `src/caci/controller-resolve-status.test.ts` — "the status path still writes nothing, resolutions included"; `src/caci/controller-resolve-status.test.ts` — "works for the other checks and a typed request too, and for the combined view" |
| VR-AC-07 | `web/chat-verbs.test.mjs` — "/paid 1 applies the verb to the fact of point 1 of the last answer, by its exact reference"; `web/chat-verbs.test.mjs` — "a point citing several facts asks which, and N.M picks one"; `web/chat-verbs.test.mjs` — "an unknown verb lists the known ones; a malformed command says how to write one" |
| VR-AC-08 | `src/agent/tools-resolve.test.ts` — "hides a circle fact for the person only and changes nothing in the circle (VR-AC-08)"; `src/service/agent-end-to-end.test.ts` — "a key made with the resolve flag lists, resolves and takes back; one without it is told the tools do not exist" |
| VR-AC-09 | `src/caci/verbs.test.ts` — "the shipped three verbs match the default vocabulary"; `src/service/controls.test.ts` — "the shipped file lets the service start" |
| VR-AC-10 | `src/caci/resolution-clean.test.ts` — "removes nothing on a doubt: a graph that cannot be read ends the run with a failure and everything stays"; `src/resolutions/sqlite/sqlite-store.test.ts` — "a circle deleted through the circle store takes its records too" |
| VR-AC-11 | `src/caci/controller-resolve.test.ts` — "LIMIT_REACHED at 2,000 and a store failure is a storage error, with nothing written"; `src/caci/controller-resolve-status.test.ts` — "a throwing warning hook changes nothing" |
| VR-AC-12 | `src/service/facts-end-to-end.test.ts` — "the weekly yoga story"; `web/verbs-journey.test.mjs` — "a member pays this week from the Pulse, it leaves their view only, the owner removes it for everyone, next week appears fresh" |
| VR-AC-13 | `web/chat-verbs-page.test.mjs` — "VR-AC-13: three points citing 12 facts show three controls and no verb button; opening the third shows its facts in words"; `web/verbs-journey.test.mjs` — "the HydraRide notes: a Pulse that reads as plain text, facts in words, hide and undo, and a removal that asks first" |
| VR-AC-14 | `web/chat-verbs-page.test.mjs` — "VR-AC-14: on a fact that is no payment paid has no button, and typing /paid 1 in the update box resolves that fact, filing nothing; so does the button"; `src/caci/verbs.test.ts` — "the shipped labels: a paid button for payments only" |
| VR-AC-15 | `web/chat-verbs-page.test.mjs` — "VR-AC-15: Remove for everyone takes two presses, naming the fact; cancelling changes nothing and returns the focus"; `web/chat-verbs-page.test.mjs` — "a typed /remove, and /clear or /paid in your own brain, open the fact and ask there; cancel goes back to the box"; `web/verbs-journey.test.mjs` — "the HydraRide notes: a Pulse that reads as plain text, facts in words, hide and undo, and a removal that asks first" |

### Residual risks (not covered, with the reason)

1. **Recurring requests depend on someone posting each week's fact** (D8): forgetting means no reminder, by design.
2. **A resolution cannot tell the owner who has paid**: the payment system is the record.
3. **A resolution hides the fact from checks**, so a wrongly resolved fact can be missed until undone; since U1 the fact offers Undo beside the answer it was hidden from, but once that answer is gone only HTTP and the agent tool can undo it (there is no `/undo`).
4. **The `pay` signal is only as good as the agent or person acting on it**; CaCi does not verify any payment.
5. **Resolved facts remain in the brain and in browse** until the owner removes them.
6. **A typed number is still easy to get wrong**: Details shows each fact in words beside its number (since U1), but nobody has to open it before typing `/clear 2.1`. A hide can be undone there, and a delete asks first, naming the fact.
7. **An agent with the resolve flag and the personal scope can delete facts in the person's own brain** (`clear` in your own brain deletes, D6); the form says so in plain words, and the flag is off by default.
8. **A resolution in a circle the person has since left stays until the daily clean or the circle goes**; it is private to them and holds no words.
9. **The vocabulary route is an addition to the three routes of VR-FR-09** (`GET /api/facts/verbs`), so a screen can draw buttons for a customised `controls/verbs.json`.
10. **The Chrome hand check was not done by the agent**: it is an owner-run check (see STATE.md).

## Build order (outline; tasks to be written with `/plan` once this is confirmed)

1. Verbs file, loader and doctor check.
2. `ResolutionStore` port, memory store, conformance suite; SQLite store (schema 11, triggers).
3. Controller `resolveFact`, `unresolveFact`, `remove`, and the status context filter.
4. Routes and the facts clean at start-up and daily.
5. Web client and chat logic: numbered points, `/verb N`, buttons.
6. MCP tools and the token's `resolve` flag.
7. Journey, hand check, security review and README.

## Amendment 1 (proposed 2026-12-24, confirmed 2026-12-26): a readable Pulse, and "not for me, this time"

**Status: confirmed by the owner 2026-12-26. Part 1 (A4 to A9) is built, as milestone U1 (T-444 to T-450, 2026-12-29); Part 2 is not planned.** Everything above describes what ran before it. A1 to A3 and the first half of A13 are the owner's (2026-12-24); the rest was proposed and confirmed with it. Its companion is [R-031](R-031-types.md) (types, and Done for everyone).

### Why

The owner's first real use on the Pi (HydraRide, six notes, then a Pulse) gave three points citing 12 facts, and so **36 buttons** named `clear 3.5`, `pay 3.5`, `remove 3.5`, none saying which fact it meant.

1. The page draws every verb for every cited fact, and has only ids, not words (residual risk 6).
2. `pay` is offered on every fact, whether or not it is about money.
3. `remove` deletes for the whole circle on one press, and the chat has no undo for `clear`.
4. `clear` hides one **fact**. The owner meant one **event**: "I cannot attend this class, so keep it out of my Pulse". Clearing "Yoga is every Thursday at 7pm" hides it every week, until undone.

### Decisions

| ID | Decision | Reason |
|----|----------|--------|
| A1 | **Owner: the buttons must not swamp the answer**, and `pay` must not appear on every fact. | The Pulse is for reading. |
| A2 | **Owner: `clear` is personal and about this event only.** It keeps an event the person is not going to out of their own Pulse, and later events still appear. | The original intent of R-025. |
| A3 | **Owner: `clear` is not "done".** Resolving an issue for everyone is R-031. | Two meanings need two buttons. |
| A4 | **An answer reads as plain text.** Each point has one control, **Details**, closed at first. Where it came from is said once under the answer when every point has the same source, and on each point otherwise. | At most one control a point: 3 in the HydraRide Pulse, not 36. |
| A5 | **Details lists the point's facts in words**, one row each with its own actions: one main button, and the rest behind **More** ("Show the source", "Remove for everyone"). The numbers `3.1` to `3.5` show only here, for typed commands. | The person sees what they act on. |
| A6 | **The answer carries each cited fact's title and summary**, from the facts already read for that person. This changes D12's "ids only" for the page; it holds them in memory with the answer and forgets them together. | No extra request, and nothing the person could not already read (R-030). |
| A7 | **A verb has an optional `label` in `controls/verbs.json`; a verb without one gets no button** but can still be typed. Shipped: `clear` is "Not for me", `remove` is "Remove for everyone", `pay` has none. In the person's own brain, where both delete (D6), the page shows one button, **Delete**. | Honest words. A button for payments waits until filing can tell a payment (R-031): `due` is not enough, as it also covers forms. *Since R-031 D17: `paid` is "I've paid", on payments still to be paid only.* |
| A8 | **Remove for everyone and Delete ask first**, in the page (never a browser dialog), showing the fact's words. | They cannot be undone. |
| A9 | **"Not for me" is undone in place:** the row becomes "Hidden for you · Undo". | Undo exists in the service (D15) but not on the page. |
| A10 | **In a circle that repeats (R-029), "Not for me" is about an edition.** On a fact of one edition it skips that whole edition: "Not for me: Thursday 21 January". On a standing fact it asks **Just Thursday 21 January** (first) or **Always**. "Always" is today's `clear` on that one fact. In a circle that does not repeat it hides the one fact, as today. | A class has several facts (time, teacher, fee); one press should deal with all of them. |
| A11 | **What a skip hides, for that person only:** every fact of that edition, including ones filed later; and standing facts, but only when the person has skipped **every** edition the check covers. A standing fact filed after the skip still shows. | Next week's class comes back by itself, Coming up still shows the other classes, and "from March, 7:30pm" is not missed. |
| A12 | **The editions a check covers** are worked out in code: weekly, the class days in the window; monthly, the months it touches; yearly, the current edition. | Not a guess by the model. |
| A13 | **Owner: a skipped class still answers a typed question**; a skip affects only the three checks (Pulse, Coming up, Long range). **Proposed: the same for a fact hidden with "Always"**, which changes D11 and VR-FR-06 for typed requests. In Details such a fact shows "Hidden for you · Undo". | Owner: situations change; life is busy and messy, and CaCi has to allow for it. Someone who can go after all asks about the class and undoes it there. |
| A14 | **A skip is private**, as D7: not in the change log, and not shown to the organiser. | Not attending is told to people, not inferred from a button. |
| A15 | **Storage:** a new table of skips `{ user, circle, edition, at }` in `users.db` (the next schema version), behind the `ResolutionStore` port, removed by trigger with the account or the circle. At most 500 a person, the oldest making way. Existing resolutions are untouched. | They mean different things; no old row changes. |
| A16 | **Routes:** `resolve` and `unresolve` take an optional `edition`, only with a verb whose effect is `clear` and only in a circle that repeats; its form and weekday are checked as R-029 D6. Without it both behave as today. | Additive. |
| A17 | **Out of scope:** skipping through MCP, skipping a run of weeks (a holiday), a screen listing everything hidden, telling the organiser, telling payments apart (R-031). | Keep it small. |

### What it looks like

```
HydraRide has eight open issues, all logged today.
 1. Speak to the parish about the Wood St road closure and the date.   Details
 2. Speak to the council about the licence.                            Details
 3. Toilets, food and drink, and registration are unresolved.          Details
From: HydraRideAdmin

 3. Details, opened
    3.1  Toilets need to be resolved                 [Not for me]  More
    3.2  Food and drink at the finish is unresolved  [Not for me]  More
```

With R-031 the main button follows the fact's type (**Done** on a task), and "Not for me" moves behind More there.

### Requirements

| ID | Requirement |
|----|-------------|
| VR-FR-13 | An answer shows no verb button until a Details is opened; at most one Details control a point; it works by keyboard, says whether it is open, and keeps the focus after an action. Replaces "one button per verb" in VR-FR-11. |
| VR-FR-14 | Each cited fact in the page's answer carries its title and summary, only for facts in that person's own context. The MCP answer is unchanged. |
| VR-FR-15 | `label` is optional in `verbs.json`, one line of 1 to 30 characters; an existing file without labels still loads, and shows no verb buttons. |
| VR-FR-16 | A delete from a button needs a second press on a confirmation naming the fact. A typed `/remove N` asks the same. |
| VR-FR-17 | A typed `/clear N` in a circle that repeats offers the same choice as the button (A10). |
| VR-FR-18 | A skip is applied in code before the model is asked, by A11 to A13. If skips cannot be read the answer is given without them, with the one fixed warning (VR-NFR-03). |
| VR-FR-19 | Each cited fact in the page's answer says whether the asker has hidden it or skipped its edition, so Details can offer Undo (A13). Nobody else's is ever included. |

### Acceptance criteria (VR-AC-13 to 15 are in *Where each criterion is checked*; the rest get tests when built)

- **VR-AC-13** Given three points citing 12 facts, the page shows three controls and no verb button; opening the third shows its facts in words.
- **VR-AC-14** No screen shows a `pay` button; `/pay 2` still works.
- **VR-AC-15** Removing a fact for everyone takes two presses; cancelling changes nothing.
- **VR-AC-16** Given a weekly class with facts for time, teacher and fee, one "Not for me" for 21 January removes all of them from that person's Pulse; another member's is unchanged; the class of 28 January appears once the window reaches it, with the standing time.
- **VR-AC-17** With 21 January skipped, Coming up still shows the other classes; "what time is Thursday's class?" is answered, and Undo in its Details puts the class back in the Pulse.
- **VR-AC-18** "Always" on a standing fact hides it from the checks every week; a typed question still finds it, and Undo there brings it back.
- **VR-AC-19** A stranger, a non-member and a made-up circle get the same not-found for a skip; no route, log or answer shows a person's skips to anyone else.
- **VR-AC-20** An existing `users.db` upgrades with every resolution unchanged.

### New risks

- **A skip hides what the person owes for that event** (a late cancellation fee): the confirmation line says "including anything to pay".
- **Undo is only beside an answer** (agreed by the owner, 2026-12-24). After leaving the page, the way back is to ask about the thing and undo it there (A13). A "Hidden from me" list goes to the Backlog.
- **Only circles set to repeat get this.** A yoga circle that does not repeat hides one fact at a time.

### Build order

Part 1 (A4 to A9) needs no migration and works in every circle. Part 2 (A10 to A16) needs B6 merged and has the migration.
