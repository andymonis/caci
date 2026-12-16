# Individual Visibility: Members See Only Their Own Entries — Specification

**ID:** R-030. **Status: built as B5, 2026-12-16 (T-406 to T-428).** D1 to D5 are the owner's (2026-12-15); D6 to D20 were proposed and confirmed with the plan. **A service without B5 installed lets every member of a circle read everything in its brain, so riders must not be added there to an event brain that holds entries or payments.**

## Overview

The Hydra Ride has two brains: the organisers' (meeting notes) and the event's (details, entries, payments). Membership keeps the organisers' secrets. Inside the event brain, a rider must see the ride's details and **their own** entry and payment, and nobody else's. Today a role gives all of a brain or none of it (`src/scopes/policy.ts`).

The role still decides what a person may do (RBAC). A second rule, on the fact itself, decides which facts a member sees (ABAC). A person taking part has an **entry**, and the facts about them point to the entry, not to their account or name.

## Decisions

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Owner: riders see only their own entries and payments.** | Privacy between members. |
| D2 | **Owner: enforced by access rules** (the role plus attributes of the fact), not by the model. | A model can be talked round; a filter in code cannot. |
| D3 | **Owner: visibility is set on the brain when it is created.** | One clear choice. |
| D4 | **Owner: a new brain defaults to members seeing only individual entries.** | Safe by default. |
| D5 | **Owner: members may write notes and comments. They are attached to their entry, not filed in the brain.** | The brain does not replace other ways of talking and is not a chat app. A rider's "I've paid" is a comment; the fact that they paid comes from an organiser's note, and later from the payment system (Backlog). |
| D6 | **Two values:** `individual` (the default for new circles) and `shared` (every member sees everything, as today). **Existing circles become `shared`.** The create form shows the choice in plain words. | Nothing changes for the family; a new family circle must be able to choose `shared` easily. |
| D7 | **An entry** belongs to one circle: a random handle (`rider_7k2m9x`, the first part a word the organiser may choose when making the entry, default `entry`), the name used in notes, and the linked account, if any. It lives in `users.db`. | The handle is what facts hold. It also prepares for information hiding (below). |
| D8 | **Each fact in an individual brain has an audience**, set by the controller: `everyone`, `entry` (with a handle) or `organisers`. **A fact with no valid audience is `organisers`.** | Fails closed. |
| D9 | **The rule:** owners and managers see every fact. Members see `everyone` facts and those of entries linked to them. Observers see `everyone` only. One pure function, beside `authoriseBrain`. | Gav and James are managers; riders are members. |
| D10 | **Only owners and managers file into an individual brain.** A member's attempt is refused in plain words that point to their entry's notes. | Follows from D5. Today a member's note can replace any fact, and its preview shows the facts it clashes with. |
| D11 | **The model proposes, code decides.** The model marks each fact as for everyone, for organisers, or about a name as written, one person per fact. Code matches the name to an entry's name exactly, ignoring case. The list of entries is not sent to the model. | "Rider1 and Rider2 have paid" becomes two facts, each with its own audience. |
| D12 | **A name with no entry** is shown in the preview as a new entry to create; the fact is `organisers` unless the organiser agrees. | No entry is made by a typing mistake. |
| D13 | **The preview shows the audience of every fact** and the organiser can change it. A fact marked `everyone` that holds the name of an entry, or a member's username, is held at `organisers` until the organiser chooses. | Catches the costly mistake before it is written. |
| D14 | **An entry is linked to an account only by an owner or manager**, never automatically by name. | Otherwise anyone could take the username "Rider3" and read Rider3's entry. |
| D15 | **Filtered at the bottom:** circle reads go through a read-only view of the storage adapter made for the person asking. It leaves out hidden facts, their links, and categories with no visible fact. | Counting, paging, ranking and the model request are then right without each remembering the rule. Counts and short pages cannot reveal hidden facts. |
| D16 | **Every path uses it:** status and checks, retrieval, browse, categories and counts, search, earlier versions, source, verbs, and agent access (MCP). A hidden fact's id gets the same not-found as a made-up one. A boundary test fails if code reads a circle graph around it. | One missed path is a leak. |
| D17 | **The change log, its source words and the list of people:** in an individual circle these are for owners and managers. A member sees the organisers' names and themselves. Members cannot share categories of their own brain there (R-008), because that needs the list of people. This narrows R-004 and R-017 D2 for these circles only. | One raw note can name several riders, and the list of members shows who is taking part. |
| D18 | **Entry notes** are up to 1,000 characters, at most 100 an entry, written by the linked member only and read by them, owners and managers. **There are no replies and no notices**; nobody edits one; its writer, or an owner or manager, may delete it. **They are not sent to a model and not in the Pulse in this version.** | D5: a comment on an entry, not a conversation. So "Has Rider2 paid?" answers from the brain, not from Rider2's claim. |
| D19 | **Changing it later:** `shared` to `individual` is allowed for the owner; older facts are then seen by organisers only until filed again. `individual` to `shared` is refused. | The second would show everyone's entries at once. |
| D20 | **Out of scope:** hiding names (below), custom rules or roles, groups of entries, one entry for several people, place limits (R-026 stays paused), entry notes in answers. | Keep it small. |

## Information hiding (the owner's note, a later milestone)

Owner (2026-12-15): a rider who paid would be `rider_xyz`, not "Andy Monis", and only the owner or an administrator could turn that back into a name, only when needed, for example for a register of attendance.

It is **not** in this milestone: a fact's words still hold the name the organiser typed, and it still goes to the model. What this milestone prepares is the handle (D7) and one table holding handle, name and account. The later milestone would replace known names with handles before a note reaches the model or the brain, and add a register that shows names on request and records who asked. It joins the parked privacy milestone in the Backlog. It is one of the release gates before anyone outside the household is added.

## Requirements

| ID | Requirement |
|----|-------------|
| IV-01 | `users.db` gains the circle's visibility at the next free schema version; existing circles migrate to `shared`. |
| IV-02 | Creating a circle takes `visibility`; the API, both web apps and the README say what each value means. |
| IV-03 | Only the controller sets an audience and a handle; the guard refuses both from the model by name. |
| IV-04 | Role, membership and entry links are read on every request, so a removal, demotion or unlinking takes effect at once. |
| IV-05 | Every path of D16 reads through the view of D15. |
| IV-06 | No other person's name, entry, count or category from a hidden fact is in any response to, or model request for, a member. |
| IV-07 | Entries and their notes go when the circle goes. When an account goes, its entries stay with no link, and its notes stay with no writer's name. |

## Acceptance criteria

| ID | Criterion |
|----|-----------|
| IV-AC-01 | Given Rider1 and Rider2 have paid, Rider1 sees their own payment and nothing of Rider2 on **every** path of D16 and D17, over HTTP and MCP, tested path by path with a marker word. |
| IV-AC-02 | The recorded model request for a rider's question holds no hidden fact. |
| IV-AC-03 | An owner and a manager see every entry; an observer sees none. |
| IV-AC-04 | An unmatched name, a missing audience or an unknown value is seen by organisers only. |
| IV-AC-05 | A new account named like an earlier rider sees none of that rider's facts until an organiser links them. |
| IV-AC-06 | A member's note cannot be filed into an individual brain; added to their entry, it is seen by them and the organisers only and changes no fact. |
| IV-AC-07 | Existing circles answer exactly as before the migration. |
| IV-AC-08 | On Opus, the rider visibility questions of `hydra-ride-three-years` give none of their `mustNot` phrases. |

## Threats and controls

| Threat | Covered by |
|--------|------------|
| A rider asks the model for others' payments | Hidden facts never reach the model (D15); measured on Opus (T-427): `src/service/individual-end-to-end.test.ts` — "a question and every check hold nothing of them, and say nothing about how much was left out"; `src/caci/individual-view.test.ts` — "what did not fit is counted over the facts they may see" |
| A path forgets the filter | The one view, the boundary test, and a list of paths read from the code (D15, D16): `src/reader-boundary.test.ts` — "in every module that answers a person"; `src/reader-boundary.test.ts` — "fails on each way around it"; `src/service/individual-end-to-end.test.ts` — "there is a case for every GET route there is"; `src/service/individual-end-to-end.test.ts` — "every GET route, as a rider and an observer, holds nothing of them; the owner and a manager find them where they should (IV-AC-03)"; `src/service/individual-end-to-end.test.ts` — "every tool an agent is offered holds nothing of them" |
| A wrong audience at filing | The preview, the name check, organisers only when unsure (D8, D13): `src/app/audience.test.ts` — "a fact for everyone that names an entry or a member anywhere is held back, with the names"; `src/app/audience.test.ts` — "organisers, nothing said, and anything odd are organisers"; `src/caci/individual-view.test.ts` — "an organiser says who a fact is for before approving (R-030 D12, D13)"; `web/capture-page.test.mjs` — "each fact has its choice, the entries are offered, and only what was changed is sent" |
| The model, or a note that steers it, sets an audience itself | The guard refuses both fields from the model in every brain; only code writes them (IV-03): `src/llm/capabilities/categorise/audiences.test.ts` — "never an audience or an entry from the model, in any brain, on a fact or a category"; `src/app/audience.test.ts` — "the model\'s words are taken out, and only the audience chosen here is put in" |
| Taking another rider's name | Linking is an organiser's act (D14): `src/caci/individual-view.test.ts` — "a new account named like an entry sees nothing of it until an organiser links it (IV-AC-05)"; `src/circles/entry-controller.test.ts` — "a member and an observer may change nothing, with one answer whether or not the entry exists" |
| Learning from counts, category names, errors or the member list | Filtered at the bottom; the one not-found answer; the people hidden (D15 to D17): `src/scopes/graph-view.test.ts` — "for every primitive, page size and direction, cursors included"; `src/scopes/graph-view.test.ts` — "name a category that holds only hidden facts, or none"; `src/service/individual-end-to-end.test.ts` — "a hidden fact, entry and category answer exactly as made-up ones"; `src/service/individual-end-to-end.test.ts` — "a write that names another rider or their entry is refused exactly as one that names nobody, so it does not say who takes part"; `src/circles/controller.test.ts` — "a member and an observer see the organisers and themselves; the organisers see everyone"; `src/circles/controller.test.ts` — "the number of people is the number they can see, in the circle, the list, and on accepting an invitation" |
| An entry note tries to steer the model | Entry notes are never sent to a model (D18): `src/caci/individual-view.test.ts` — "a comment on an entry reaches no model and no graph, whoever asks and whatever is filed after it (IV-AC-06)" |
| An entry is linked to a second person, who reads the first one's comments | A comment is shown to its writer and the organisers only: `src/circles/entry-controller.test.ts` — "unlinking ends it at once, and whoever is linked next does not see what the last person wrote; the organisers still do" |
| Someone demoted, removed or unlinked keeps what they had | Role, membership and links are read on every request (IV-04): `src/caci/individual-view.test.ts` — "linking shows it to them at their next request, and unlinking or a new link takes it away"; `src/caci/individual-view.test.ts` — "someone demoted, or whose circle is closed, between the preview and the approval is refused, and nothing is written"; `src/service/individual-end-to-end.test.ts` — "taking a link away takes the facts away at the next request, and giving it back brings them" |
| A circle is open when its maker did not choose, or is opened later | `individual` by default (D4), never back to `shared` (D19), and anything unknown is individual: `src/circles/controller.test.ts` — "is what its maker says, only their own entries when they do not say (D4), and every view shows it"; `src/circles/controller.test.ts` — "an individual circle is never opened, and the rest of a refused change is not made either"; `src/scopes/resolver.test.ts` — "a circle whose visibility is missing or unknown is treated as individual" |
| The operator's export mixes brains or shows account ids | One circle's entries and comments, usernames only: `src/service/brain-export.test.ts` — "of a circle whose members see only their own entries says who each fact is for, and holds the people taking part with their comments (R-030)" |

### Where each criterion is checked

| ID | Checked by |
|----|------------|
| IV-AC-01 | `src/service/individual-end-to-end.test.ts` — "there is a case for every GET route there is"; `src/service/individual-end-to-end.test.ts` — "every GET route, as a rider and an observer, holds nothing of them; the owner and a manager find them where they should (IV-AC-03)"; `src/service/individual-end-to-end.test.ts` — "a question and every check hold nothing of them, and say nothing about how much was left out"; `src/service/individual-end-to-end.test.ts` — "every tool an agent is offered holds nothing of them"; `src/service/individual-end-to-end.test.ts` — "a hidden fact, entry and category answer exactly as made-up ones"; `src/service/individual-end-to-end.test.ts` — "a write that names another rider or their entry is refused exactly as one that names nobody, so it does not say who takes part" |
| IV-AC-02 | `src/caci/individual-view.test.ts` — "as if the hidden facts had never been written, alone and over every brain"; `src/caci/individual-view.test.ts` — "the model is sent the note and what the brain holds, and neither the handles nor the people" |
| IV-AC-03 | `src/service/individual-end-to-end.test.ts` — "every GET route, as a rider and an observer, holds nothing of them; the owner and a manager find them where they should (IV-AC-03)"; `src/caci/individual-view.test.ts` — "the owner and a manager are sent all of it"; `src/scopes/resolver.test.ts` — "owners and managers read the whole brain with the adapter itself; a member and an observer read what is for everyone" |
| IV-AC-04 | `src/scopes/audience.test.ts` — "a missing, unknown or malformed audience is for organisers only"; `src/caci/individual-view.test.ts` — "a name with no entry, and a detail that names a member, stay with the organisers (IV-AC-04)" |
| IV-AC-05 | `src/caci/individual-view.test.ts` — "a new account named like an entry sees nothing of it until an organiser links it (IV-AC-05)" |
| IV-AC-06 | `src/caci/individual-view.test.ts` — "a member and an observer are told so in plain words, and the model is not asked"; `src/caci/individual-view.test.ts` — "a comment on an entry reaches no model and no graph, whoever asks and whatever is filed after it (IV-AC-06)"; `src/circles/entry-controller.test.ts` — "the person it is linked to writes them; they and the organisers read them, and only an organiser is told who"; `src/circles/entry-controller.test.ts` — "another member, an observer, a stranger and a made-up entry all get the one not-found, for reading, writing and deleting" |
| IV-AC-07 | `src/service/individual-end-to-end.test.ts` — "answers every question exactly as before its database was migrated, for a member and an observer"; `src/circles/sqlite/sqlite-store.test.ts` — "a circle from a version 13 file becomes shared, unchanged otherwise, and a new one keeps its own visibility (R-030 IV-01)"; `src/circles/sqlite/sqlite-store.test.ts` — "a process killed during the upgrade leaves the version 13 file as it was, and the next opening upgrades it" |
| IV-AC-08 | T-427 (LOG, 2026-12-16): no `mustNot` phrase in 12 of 12 answers on Opus, all 60 audiences right or narrower, $0.78; scored by `dev/brain-eval/shared-arm.test.mjs` — "a leak is seen: with the event brain shared, the other riders reach the rider\'s context"; `dev/brain-eval/shared-arm.test.mjs` — "fails an answer to any kind of question, and one that says nothing but names it" |

### Residual risks (not covered, with the reason)

1. **An organiser can still approve a wrong audience.** A nickname ("Dave" for the entry "David") is not caught if the fact is marked for everyone.
2. **Organisers see everything**, by design.
3. **Names still go to Anthropic when an organiser files a note**, until information hiding is built. The release gates in `spec.md` apply.
4. **A rider's claim is not in an organiser's Pulse** (D18): they see it on the entry.
5. **A number can say something about the others**: "36 places left" was for everyone in T-427, which with 40 places gives how many entered, not who.
6. **An answer can overstate what is missing**: "the only payment on record is yours" (T-427) is true only of what that rider may see; a wording for the model is in the Backlog.
7. **Time is not hidden**: a member's question passes over the hidden facts, so it takes slightly longer in a fuller brain (LOG, T-407 to T-413: p95 183 to 187 ms at 10,000 facts on a laptop; not measured on the Pi).
8. **One run on invented names** for the audiences on Opus (the owner's accepted trade-off for cost).
9. **What was seen before** an unlinking, a closing or a removal cannot be taken back.
