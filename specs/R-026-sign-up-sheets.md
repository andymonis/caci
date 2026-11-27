# Sign-up Sheets: Limited Places in a Circle — Specification

Nov 27, 2026 · @Andy

**Status: confirmed 2026-11-27 (planned as milestone E1, T-352 to T-368).** D1 to D5 are the owner's (2026-11-27, from a discussion of a yoga group whose sessions have a limited number of places). D6 to D22 were proposed and the owner confirmed them as written.

## Overview

A circle such as a yoga group runs sessions with a limited number of places and asks people to pay. Today the circle can post "Thursday yoga, £8, pay here", and R-025 lets each member mark it `/pay` for themselves. Three things are missing:

1. **A limit.** Nothing stops a thirteenth person paying for a twelve-place session, and nothing tells members the session is full.
2. **The owner's view.** R-025 resolutions are private by design (D7 there), so the owner cannot see who has signed up or how many places are left.
3. **A record.** The owner wants a list of who signed up, to keep and to check against the payment system.

A note in the brain can hold the words of a session, but not a rule that the code enforces when people sign up or the views built on that rule. This spec adds a **sign-up sheet**: a structured record in a circle, made from an **operator-defined template**, with a limit on places that trusted code enforces, a view for the owner and managers, and a CSV export.

The sheet is general. It is not "yoga booking": the same thing serves carpool seats, a meal rota, tickets or a working party. CaCi stays the brain: **it never takes, checks or refunds a payment** (R-025 D4). The pay link points to the circle's own payment system.

## Decisions

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Owner: a place is taken when it is claimed** (state `holding`) and becomes `confirmed` when it is paid. A holding place counts against the limit. | Members can claim before paying without the session overfilling. |
| D2 | **Owner: the names, states and counts are seen by the circle's owners and managers.** | They run the session and reconcile payments. |
| D3 | **Owner: a member can withdraw and the place frees.** Refunds happen outside CaCi, as payments do. | Payments live in the payment system, not the brain. |
| D4 | **Owner: a waitlist is in the Backlog**, not this version. | Smallest first build. |
| D5 | **Owner: templates, not formats the model invents.** What a sheet holds is set by a template the operator defines; the code enforces the limit. | A field the model makes up carries no rule. The rule and the views are what custom software gives, and they must be code. |
| D6 | **Templates live in `controls/templates.json`**, read at start-up and validated strictly like `controls/verbs.json` (unknown fields refused; a bad file stops the start, naming the file; the doctor checks it). Each template has a `name` (1 to 20 characters of `a-z0-9-`), a `title`, and 1 to 12 `fields`, each with a `name`, a `label`, a `type` and `required`. Exactly one field is the `places` field (type `places`); at most one is the `pay` field (type `link`, marked `pay: true`). Users do not define templates. | One place for the operator; the code knows which field is the limit and which is the pay link. |
| D7 | **Field types**: `text` (up to 200 characters), `number` (an integer), `money` (an amount in minor units and a currency code), `datetime` (an ISO date and time, shown in the viewer's time zone), `link` (an `https://` URL only, up to 500 characters) and `places` (an integer from 1 to 500). | Enough for the cases above; each type has a strict check and a CSV form. |
| D8 | **Making a sheet**: an owner or manager fills a form drawn from the template on the circle screen, then saves it. **Filling the form from a typed note by the model is the last step of the build and can be dropped or split off** without losing the rest (see Build order). When the model fills it, the form is the preview and nothing is saved until the person saves it. | The rule and views work without the model; preview, then approve, holds when the model is used. |
| D9 | **A sheet belongs to one circle** and lives in `users.db` (a `SheetStore` port with memory and SQLite stores and a conformance suite; schema 13), **not in the circle graph**. The graph has no place for a rule enforced on write or for claims with states. | The limit needs one database transaction; the graph adapters are deliberately simple (R-001). |
| D10 | **Who may claim**: owners, managers and members, each for themselves, one claim per person per sheet. **Observers can see the sheet but not claim.** A person outside the circle, a made-up circle and a made-up sheet get the one not-found answer. | Observers read only, as in the rest of CaCi. |
| D11 | **The limit is enforced in one transaction**: a claim succeeds only if the `holding` and `confirmed` claims number fewer than the places; otherwise it fails with `FULL` and nothing is written. Two people claiming the last place at the same moment: one gets it, the other gets `FULL`. | The rule must hold under races; SQLite transactions are serialised (R-001). |
| D12 | **States of a claim**: `holding` (claimed, counts), `confirmed` (paid, counts), `withdrawn` (freed, does not count, kept for the record). A withdrawn person may claim again if there is a place. | D1 and D3; withdrawn rows keep the record the CSV needs for refunds. |
| D13 | **Confirming**: CaCi cannot see payments (no outside calls, D4 of R-025; and the Pi has no public port, so no payment system can call it). So the member may mark **"I've paid"** on their own claim (shown to owners and managers as *says paid*), and **an owner or manager confirms** it after checking the payment system. Only `confirmed` means paid. | A true count needs a person who can see the money. |
| D14 | **Withdrawing**: a member withdraws their own claim at any time while the sheet is open; an owner or manager may withdraw anyone's (for example a hold never paid). A withdrawn claim that had been confirmed is marked *refund due outside CaCi* in the owner's view and the CSV. | D3; unpaid holds must not block places for ever. |
| D15 | **What each person sees**: everyone in the circle sees the sheet's fields, *n places left* or *Full*, and their own claim and state. **Owners and managers also see each claim**: name, state, *says paid*, and the times of each step. Members never see who else has claimed. | D2. |
| D16 | **The pay link** is shown only to a person who holds a place (`holding`, not yet confirmed). Someone without a place sees **Claim a place** while there is one, and **Full** with no link when there is none. | The link is for people who have a place; showing it to others invites payment for a place that does not exist. |
| D17 | **Opening and closing**: a sheet is `open` when saved; an owner or manager can close and reopen it. A closed sheet accepts no claims, withdrawals or *says paid*; owners and managers can still confirm and withdraw. Changing the places to fewer than the claims that count is refused. | The owner controls the end; no silent over-booking. |
| D18 | **Editing and deleting**: owners and managers may edit a sheet's fields (the template stays fixed); the owner alone may delete a sheet with its claims, after a two-step confirmation in the page. | Same split as R-025: managing is shared, deleting is the owner's. |
| D19 | **CSV export**: owners and managers download one sheet as CSV: a header with the sheet's title and fields, then one row per claim (name, state, claimed at, says paid at, confirmed at, withdrawn at, refund due). UTF-8, comma separated, RFC 4180 quoting, times in ISO 8601 with offset; **any cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with `'`** so a spreadsheet does not run it as a formula. | D2; a record to keep and to check against the payment system. |
| D20 | **The Pulse and checks**: the status context gains one line per open sheet in the scopes read, written by code, e.g. *Thursday yoga 18:00: 3 of 12 places left; you hold a place, not yet confirmed.* **No names reach the model**, only the sheet's own fields, the counts and the asker's own state. | Sheets belong in "what needs my attention" without sending who signed up to the model. |
| D21 | **Bounds**: at most 100 open sheets per circle, 500 claims per sheet (withdrawn included), 1,000 sheets per circle in all; `LIMIT_REACHED` beyond. A sheet stays until deleted; a circle's sheets and claims go when the circle goes, and a person's claims are kept with *account deleted* in place of the name when their account goes (so the owner's record survives). | Bounded; the owner's record outlives a member's account. |
| D22 | **Out of scope**: a waitlist (D4); holds that expire by themselves; taking, checking or refunding payments; webhooks from a payment system; claiming for someone else; more than one place per person; sheets in a personal brain; per-user templates; MCP tools; notifications; sheets on the back office. | Keeps the first version small. |

## Goals and non-goals

**Goals**

1. An owner or manager posts a session with a limited number of places and a pay link in under a minute.
2. Members claim a place; nobody can claim beyond the limit; a full session shows *Full* and no pay link.
3. Owners and managers see who has claimed, in which state, and how many places are left, and download it as CSV.
4. A member can withdraw and free their place.

**Non-goals**

- Taking or checking payments, or refunds (D13, D14).
- A waitlist or expiring holds (D4, D22).
- Formats the model invents (D5).

## Definitions

- **Template**: an entry of `controls/templates.json`.
- **Sheet**: `{ id, circle, template, fields, state (open | closed), created by, at }`.
- **Claim**: `{ sheet, user, state (holding | confirmed | withdrawn), claimed at, says paid at?, confirmed at?, withdrawn at?, refund due }`, one per person per sheet.
- **Places left**: the places field minus the claims that are `holding` or `confirmed`.

## Requirements

| ID | Requirement |
|----|-------------|
| SH-FR-01 | `controls/templates.json` is read at start-up with the checks of D6 and D7; a missing or invalid file stops the start, naming it and creating nothing; it ships with one template, `limited-session` (title, starts, place, places, price, pay link); the doctor checks it. |
| SH-FR-02 | `createSheet(token, { circle, template, fields })` takes only those fields, checks the session, that the caller is an owner or manager of the circle, that the template exists and that each field passes its type check; unknown fields are refused by name. |
| SH-FR-03 | `claim(token, { circle, sheet })` follows D10 and D11: one transaction, `FULL` when no place is left, `CLOSED` when closed, and an existing `holding` or `confirmed` claim answered as it stands without a second claim. |
| SH-FR-04 | `saysPaid`, `withdraw` and `confirm` follow D12 to D14: each checks the caller's role and the claim's state, and refuses a change that does not apply with `CONFLICT`, writing nothing. |
| SH-FR-05 | `getSheet` returns the view of D15 for the caller's role: never another person's name or state to a member or observer. |
| SH-FR-06 | `updateSheet`, `closeSheet`, `reopenSheet` and `deleteSheet` follow D17 and D18. |
| SH-FR-07 | `exportSheet` returns the CSV of D19 for an owner or manager; `FORBIDDEN` for a member or observer after the read check; the not-found answer for anyone outside the circle. |
| SH-FR-08 | HTTP: `GET/POST /api/circles/:id/sheets`, `GET/PATCH/DELETE /api/circles/:id/sheets/:sheet`, `POST .../claim`, `.../says-paid`, `.../withdraw` (with an optional `user` for owners and managers), `.../confirm`, `.../close`, `.../reopen`, and `GET .../export.csv` (`Content-Disposition: attachment`); session cookie only; the statuses are the existing table plus `FULL` (409) and `CLOSED` (409). |
| SH-FR-09 | The circle screen in the everyday app lists open sheets with places left, the caller's state and the buttons of D16; owners and managers get the form, the claim list with confirm and withdraw, close and reopen, and the CSV download. |
| SH-FR-10 | The status context adds the lines of D20 for open sheets in the scopes read; nothing else in the context changes; a recording adapter shows the status path still writes nothing. |
| SH-FR-11 | The bounds and deletion rules of D21 hold, with triggers for circle deletion and the name replaced on account deletion. |
| SH-FR-12 | (Last, may be split off; D8.) The model can fill the form from a typed note: a new capability that returns a template name and field values under a guard built from the template, shown in the form for the person to correct and save; nothing is saved by the model. |
| SH-NFR-01 | No claimant's name or state is ever sent to a model (D20). |
| SH-NFR-02 | A sheet never fails or delays a status answer: if the store cannot be read, the context is built without the sheet lines and a fixed-words warning is raised once. |
| SH-NFR-03 | The limit holds under concurrent claims, proven by a test with two processes against one SQLite file. |

## Acceptance criteria

| ID | Criterion |
|----|-----------|
| SH-AC-01 | A twelve-place sheet takes twelve claims; the thirteenth is `FULL` and nothing is written; after one withdrawal a new claim succeeds. |
| SH-AC-02 | Two processes claim the last place at once: exactly one succeeds. |
| SH-AC-03 | A member sees *n places left* and their own state, never another name; an owner and a manager see every claim; an observer sees the sheet but cannot claim. |
| SH-AC-04 | A stranger, a non-member, a made-up circle and a made-up sheet get byte-identical not-found answers over HTTP. |
| SH-AC-05 | The pay link is shown only to a holder not yet confirmed; *Full* shows no link. |
| SH-AC-06 | Only an owner or manager can confirm; a withdrawn confirmed claim shows *refund due* in the view and the CSV. |
| SH-AC-07 | The CSV has the columns of D19, opens correctly with commas, quotes and newlines in names, and neutralises a name beginning with `=`. |
| SH-AC-08 | The Pulse for a circle with an open sheet mentions the places left and the asker's own state, and the context sent to the model holds no claimant's name. |
| SH-AC-09 | A bad `controls/templates.json` stops the start, naming the file; the shipped file lets the service start. |
| SH-AC-10 | Deleting the circle removes its sheets and claims; deleting a member's account keeps their rows as *account deleted*. |

## Threats and controls

| Threat | Control |
|--------|---------|
| Over-booking through a race | One transaction per claim (D11); the two-process test (SH-NFR-03). |
| A member learns who else is going | Role-shaped views (D15); exports for owners and managers only (D19). |
| Probing circles or sheets one cannot read | The one not-found answer for every unreadable case (D10). |
| A member marks themselves confirmed | Only `says paid` is theirs; `confirm` is an owner's or manager's (D13). |
| Holds never paid block the session | Owners and managers withdraw them (D14); expiring holds are in the Backlog. |
| A link to a harmful site in the pay field | `https://` only, set by an owner or manager, shown as a plain link with `rel="noopener noreferrer"`; the risk is the circle's choice of link (residual risk 2). |
| CSV formula injection | The prefix rule of D19. |
| Names sent to the model | Code writes the sheet lines with counts and the asker's own state only (D20). |
| A bad templates file changes behaviour silently | Strict validation at start-up and in the doctor (D6). |

## Residual risks

1. **Confirmed is only as good as the owner's check** of the payment system; CaCi sees no money.
2. **The pay link is whatever an owner or manager types**; CaCi checks only that it is `https://`.
3. **Unpaid holds** stay until someone withdraws them (no expiry, D22).
4. **Each session is its own sheet** (as R-025 D8): nobody is reminded to post next week's.
5. **Release gates**: sheets hold members' names in `users.db`; the personal-data release gates in `spec.md` apply as to everything else.

## Relation to R-025

A sheet is not a resolution: resolutions stay private and per fact (R-025 D7). `/pay` on a fact is unchanged. A circle that uses sheets has no need to post the session as a fact as well, though nothing stops it.

## Build order (outline; tasks to be written with `/plan` once confirmed)

1. Templates file, loader and doctor check.
2. `SheetStore` port, memory store, conformance suite; SQLite store (schema 13, triggers, the two-process test).
3. Controller: create, claim, says paid, confirm, withdraw, view by role, edit, close, delete.
4. CSV export.
5. Routes.
6. Status context lines.
7. Everyday app: list, claim, pay link, owner and manager view, form, download.
8. Journey, hand check, security review and README.
9. (May be split off, D8.) The model fills the form from a note.
