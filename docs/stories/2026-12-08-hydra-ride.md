# Usage story: organising the Hydra Ride

**Date:** 2026-12-08 · @Andy
**Status:** story, not a specification. It says how the Brain should be used; it plans nothing. Where it goes beyond what is built or specified, the last section says so.

The dated, transcribed version of this story is [the full script](2026-12-08-hydra-ride-script.md).

## Characters

| Name | Role in the story |
| --- | --- |
| Andy | Hydra Ride organiser; pays for a Full account |
| James | Hydra Ride organiser; free account |
| Gav | Hydra Ride organiser; free account |
| Rider1 to Rider5 | Hydra Ride participants; free accounts |

## Account types in the story

| | Full (paid) | Free |
| --- | --- | --- |
| Own personal brain | yes | yes |
| Create a shared brain | yes | **no** |
| Join a shared brain | yes | yes, by invitation or join link |
| Write to a shared brain | per role | per role |
| Pulse (LLM review of facts) | yes, with a good model | **no** (keeps Andy's running costs down) |

## The story

### 1. The organisers' team brain

1. Andy creates a Full account.
2. Andy creates a shared brain, **HydraTeam**.
3. Andy invites James and Gav to HydraTeam as **Editors**.
4. James and Gav follow their join links and get free accounts. Each sees two brains: their own, and HydraTeam.
5. As Editors they can write to their own brain and to HydraTeam. They cannot create a shared brain.
6. Andy, James and Gav record meeting notes and facts about the Hydra Ride in HydraTeam.

### 2. The ride brain

7. Andy creates a second shared brain, **HydraRide**, for signing up riders. He invites James and Gav as **Admins**.
8. The three add facts about the ride: start date, start time, size, location, route and so on.
9. Over many meetings the details are refined and facts are overridden (a new start time, a changed route). The Brain keeps **the original and the new fact** and knows **which is most relevant now**, so the current answer is the newest, and the earlier one can still be found.
10. James and Gav, on free accounts, get no Pulse. The Brain does not call a model to review their facts.

### 3. Opening sign-up

11. Two months before the event Andy makes a **join link** for HydraRide and posts it.
12. Riders 1 to 5 follow it and get free accounts. Each has their own brain and a link to HydraRide, as a **member**.
13. A member has read and write on their own brain, but can only **comment** on HydraRide.
14. Andy updates HydraRide with the joining details and a **payment link**.
15. Each rider is **notified** that there is something to join and pay.
16. Payment goes through a provider such as Stripe. The **confirmation is recorded in HydraRide**.

### 4. Running the sign-up

17. Andy, James or Gav can ask for a **sign-up check**: who has signed up, when, and the totals.
18. HydraRide holds **no personal details**. A rider's details (full name, emergency contact) stay in the rider's own brain.
19. Andy asks for the **final sign-up list**. It is generated from the riders' own details: their names and emergency contacts.

### 5. During the event

20. The event takes place.
21. Whenever Andy opens the app, a **Pulse** runs. It scans every brain he can read for tasks, jobs and information, and uses a good model to pull out useful insights. This lowers Andy's organising effort.
22. Everything is stored as plain data in the brains, with no computation built into the data. That lets each person be shown a different view: a registration list, the facts about one rider, and so on.

## Where the story goes beyond what exists today

Checked against `spec.md`, R-004, R-023, R-025 and R-026 on 2026-12-08. These are questions for the owner before any of it becomes a spec; none is decided.

1. **Account types.** There is no Full or Free account and no billing. Users are `admin` or ordinary, and the one metering feature (R-024) records usage but does not limit it. Needed: a plan on the account, who may create circles, who may Pulse.
2. **Roles.** The circle roles are `owner`, `manager`, `member`, `observer`. The story's **Editor** and **Admin** do not exist and would map to `member` (may read and add, R-009 D4) and `manager` (invites and removes members). A rider who may only **comment** on a shared brain is not a role today: `member` adds facts freely and `observer` only reads.
3. **Pulse by account type.** Today any account can Pulse. Switching it off for free accounts is a new rule. Step 21 also says insights are stored in the brains, but today a Pulse answers one person and files nothing.
4. **Original and new facts.** R-014 deliberately keeps only the current view; a new fact deletes the old one. The story asks to keep both and to know which is current. That reverses R-014 D1 and is the history question R-014 left open (see "Recommendations for a production build" in the PoC review, `docs/research/2026-12-08-caci-brain-poc-review.md`).
5. **Notifications.** R-023 and the owner's 2026-11-06 direction say CaCi is the brain, not a reminder engine, so nothing notifies a rider. Step 15 needs either a notice feature or an agent that does it for Andy.
6. **Payments.** R-025 and R-026 D13 say CaCi never calls out and has no public port, so a provider such as Stripe cannot post a confirmation into HydraRide. Today an owner or manager confirms a rider's payment by hand. Step 16 would need an inbound webhook, which breaks the no-public-port deployment rule.
7. **Sign-up checks.** R-026 (sign-up sheets) covers who, when and counts for owners and managers, and a CSV, but it stores each claim against the person's name in `users.db`, so HydraRide would know names. Step 18 asks for **no personal details** in the shared brain.
8. **The final list with emergency contacts.** Reading each rider's *personal* brain to build a list for an organiser is the opposite of today's rule that a personal brain is read only by its owner. It would need the rider's explicit consent (for example a rider shares one "event details" item into HydraRide) and a privacy decision on emergency contacts of third parties.
9. **Views.** Step 22 (a registration list, a rider page) is close to R-019's long-term view and to R-026's sheet views; neither is planned as a general per-person view.
