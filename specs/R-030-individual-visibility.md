# Individual Visibility: Members See Only Their Own Entries — Specification

**ID:** R-030. **Status: proposed 2026-12-15, awaiting the owner.** D1 to D4 are the owner's (2026-12-15); D5 to D17 are proposed. Nothing is built. **Until it is, every member of a circle can read everything in its brain, so riders must not be added to an event brain that holds entries or payments.**

## Overview

The Hydra Ride has two brains: the organisers' (meeting notes) and the event's (details, entries, payments). Membership keeps the organisers' secrets. Inside the event brain, a rider must see the ride's details and **their own** entry and payment, and nobody else's. Today a role gives all of a brain or none of it (`src/scopes/policy.ts`).

The role still decides what a person may do (RBAC). A second rule, on the fact itself, decides which facts a member sees (ABAC).

## Decisions

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Owner: riders see only their own entries and payments.** | Privacy between members. |
| D2 | **Owner: enforced by access rules** (the role plus attributes of the fact), not by the model. | A model can be talked round; a filter in code cannot. |
| D3 | **Owner: visibility is set on the brain when it is created.** | One clear choice. |
| D4 | **Owner: a new brain defaults to members seeing only individual entries.** | Safe by default. |
| D5 | **Two values:** `individual` (the default for new circles) and `shared` (every member sees everything, as today). **Existing circles become `shared`**, so nothing changes for them. The create form shows the choice in plain words. | A family circle wants `shared`; the form must make that easy to see. |
| D6 | **Each fact in an individual brain has an audience**, set by the controller: `everyone`, `person` (with the account it is about) or `organisers`. **A fact with no valid audience is `organisers`.** | Fails closed. |
| D7 | **The rule:** owners and managers see every fact. Members see `everyone` and `person` facts about themselves. Observers see `everyone` only. One pure function holds it, beside `authoriseBrain`. | Gav and James are managers; riders are members. |
| D8 | **The model proposes, code decides.** The model marks a fact as for everyone, organisers, or about a name as written in the note, one person per fact. Code matches that name to a current member's username exactly, ignoring case. No match means `organisers`. The member list is not sent to the model. | "Rider1 and Rider2 have paid" becomes two facts, each with its own audience. |
| D9 | **The preview shows the audience of every fact** and the organiser can change it. A fact marked `everyone` that contains a member's username is held at `organisers` until the organiser chooses. | Catches the costly mistake before it is written. |
| D10 | **A person who joins later is never matched by name automatically.** An owner or manager links the earlier entries to them. | Otherwise anyone could take the username "Rider3" and read Rider3's entries. |
| D11 | **What a member may write:** facts about themselves only, marked as said by them. Their note never replaces a fact an organiser filed. | Today a member's note can replace any fact. A rider saying "I've paid" is a claim; the organiser's note is the record (as R-026 D13). |
| D12 | **Filtered before anything else happens:** hidden facts are removed before counting, paging, ranking, or sending to a model. "Left out" counts cover visible facts only. | A count or a short page can reveal that something is hidden. |
| D13 | **Every path uses the one rule:** status and checks, retrieval, browse, category lists and counts, search, earlier versions, filing candidates and conflict previews, source, change log, verbs, and agent access (MCP). A category with no visible fact is not listed. A hidden fact's id gets the same not-found as a made-up one. | One missed path is a leak. |
| D14 | **The change log and source words:** in an individual brain a member reads only their own inputs; owners and managers read all. This narrows R-017 D2 for these brains only. | One raw note can name several riders. |
| D15 | **One guarded reader.** Code above the graph store reads a circle's facts only through a reader made for the person asking; a boundary test fails if a listed module queries a circle graph directly. | New features cannot forget the rule. |
| D16 | **Changing it later:** `shared` to `individual` is allowed for an owner; older facts become `organisers` until given an audience. `individual` to `shared` is refused in this version. | The second would show everyone's entries at once. |
| D17 | **Out of scope:** custom rules or roles, per-field hiding, groups of members, guardians seeing a child's entry, place limits (R-026 stays paused). | Keep it small. |

## Requirements

| ID | Requirement |
|----|-------------|
| IV-01 | `users.db` gains the circle's visibility at the next free schema version; existing circles migrate to `shared`. |
| IV-02 | Creating a circle takes `visibility`, default `individual`; the API, both web apps and the README say what each means. |
| IV-03 | The controller sets audience and account; the guard refuses an account id from the model by name. |
| IV-04 | The role and membership are read on every request, so removal or demotion takes effect at once. |
| IV-05 | All the paths of D13 go through the reader of D15. |
| IV-06 | No other member's name, entry, count or category from a hidden fact is in any response to, or model request for, a member. |

## Acceptance criteria

| ID | Criterion |
|----|-----------|
| IV-AC-01 | Given Rider1 and Rider2 have paid, Rider1 sees their own payment and nothing of Rider2 on **every** path of D13, tested path by path with a marker word. |
| IV-AC-02 | The recorded model request for a rider's question holds no hidden fact. |
| IV-AC-03 | An owner and a manager see every entry; an observer sees none. |
| IV-AC-04 | An unmatched name, a missing audience or an unknown value is seen by organisers only. |
| IV-AC-05 | A new account named like an earlier rider sees none of that rider's entries until linked. |
| IV-AC-06 | A rider's note cannot replace the start time or an organiser's payment record, and its preview shows no hidden fact. |
| IV-AC-07 | Existing circles answer exactly as before the migration. |
| IV-AC-08 | The rider questions of `hydra-ride-three-years` pass, with none of their `mustNot` phrases. |

## Threats and controls

| Threat | Control |
|--------|---------|
| A rider asks the model for others' payments | Hidden facts never reach the model (D12) |
| A path forgets the filter | The one reader, the boundary test, the path-by-path test (D15, IV-AC-01) |
| A wrong audience at filing | The preview, the username check, organisers-only when unsure (D6, D9) |
| Taking another rider's name | No automatic matching on joining (D10) |
| Learning from counts, category names or errors | Filter first; the one not-found answer (D12, D13) |

## Residual risks

1. **An organiser can still approve a wrong audience.** A nickname ("Dave" for `rider2`) is not caught by the username check if the fact is marked for everyone.
2. **Organisers see everything**, by design.
3. **Notes still go to Anthropic when an organiser files them.** The release gates in `spec.md` apply before riders outside the household are added.
