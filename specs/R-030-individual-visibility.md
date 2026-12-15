# Individual Visibility: Members See Only Their Own Entries — Specification

**ID:** R-030. **Status: confirmed 2026-12-15, being built as B5 (T-406 to T-428).** D1 to D5 are the owner's (2026-12-15); D6 to D20 were proposed and confirmed with the plan. **Until B5 is complete, every member of a circle can read everything in its brain, so riders must not be added to an event brain that holds entries or payments.**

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

| Threat | Control |
|--------|---------|
| A rider asks the model for others' payments | Hidden facts never reach the model (D15) |
| A path forgets the filter | The one view, the boundary test, the path-by-path test (D15, D16, IV-AC-01) |
| A wrong audience at filing | The preview, the name check, organisers-only when unsure (D8, D13) |
| Taking another rider's name | Linking is an organiser's act (D14) |
| Learning from counts, category names, errors or the member list | Filtered at the bottom; the one not-found answer; the people hidden (D15 to D17) |
| An entry note tries to steer the model | Entry notes are never sent to a model (D18) |

## Residual risks

1. **An organiser can still approve a wrong audience.** A nickname ("Dave" for the entry "David") is not caught if the fact is marked for everyone.
2. **Organisers see everything**, by design.
3. **Names still go to Anthropic when an organiser files a note**, until information hiding is built. The release gates in `spec.md` apply.
4. **A rider's claim is not in an organiser's Pulse** (D18): they see it on the entry.
