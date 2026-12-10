# Hydra Ride: the full usage script

**Date:** 2026-12-08 · @Andy
**Status:** script, not a specification. It expands [the Hydra Ride story](2026-12-08-hydra-ride.md) into dated scenes with transcripts and shows what the Brain holds after each one. It plans nothing.

## Why this story matters

This is the first product use case, and it is a real one. It shows three loops:

- **Sticks (captures notes).** The organisers put meeting notes and facts in the Brain because it keeps them straight as plans change. The Brain gets more useful with every meeting.
- **Viral (pulls people in).** One join link brings riders in. Every rider leaves with a free account and a personal brain, and the organisers' free accounts are the first example.
- **Sticky (payments).** Once a rider has paid, signed up and shared their details through HydraRide, they stay for the next ride. Sign-up, payment and the final list all hang off the same brain.

## How to read the script

- **Invented.** Every name, place, price and phone number is made up. Phone numbers use the reserved 07700 900xxx range. The three organisers and five riders are the user's cast; five riders stand in for the many a real ride would have.
- **Transcripts** show what a person types, then what CaCi shows. **Preview, then approve** holds throughout: nothing is written until the person approves it.
- **Brain blocks** show what the brain holds after a scene.
- **[Proposed]** marks behaviour that is not built or specified today. The final section lists all of it.
- **Role names** follow the story: *Editor* and *Admin* for the organisers, *member* for riders. The built roles are `owner`, `manager`, `member`, `observer` (R-004).

## The cast and what each can do

| Person | Account | HydraTeam | HydraRide | Pulse |
| --- | --- | --- | --- | --- |
| Andy | Full (paid) | owner | owner | yes, good model |
| James | Free | Editor | Admin | no |
| Gav | Free | Editor | Admin | no |
| Rider1 to Rider5 | Free | none | member: comment only | no |

Free accounts have their own brain and any shared brains they are invited to. They cannot create a shared brain. They write to their own brain, and to a shared brain only where their role allows it.

## Two shared brains, two audiences

| | HydraTeam | HydraRide |
| --- | --- | --- |
| Made | 2026-12-08 | 2026-12-15 |
| Audience | The three organisers only | Organisers, then riders |
| Holds | Meeting notes, budget, who does what, worries, ideas | The facts a rider needs, sign-up and payment status |
| Never holds | Rider details | Personal details (names, contacts); those stay in each person's own brain |

---

## Act 1: Accounts and the team brain (December 2026)

### Scene 1: Andy sets up (Tue 8 Dec 2026)

```
Andy      Registers and chooses the Full plan (pays).
Andy      Creates a shared brain: "HydraTeam".
Andy      Invites James and Gav as Editors. CaCi makes two join links.
Andy      Sends each link by message.
```

### Scene 2: James and Gav join (Tue 8 Dec 2026, evening)

```
James     Opens the link, registers, confirms.
CaCi      Welcome, James. You have a Free account.
          Your brains:
            My brain          you can read and write
            HydraTeam         Editor: you can read and write
Gav       Does the same.
```

James then tries two things a Free account cannot do. The reasons are shown, not hidden.

```
James     Taps "New shared brain".
CaCi      Shared brains are part of a Full account. You can join any
          shared brain you are invited to.
James     Taps "Pulse".
CaCi      Pulse (the automatic review of your brains) is part of a Full
          account. [Proposed]
```

---

## Act 2: Meetings and facts that change (December 2026 to March 2027)

### Scene 3: The first meeting (Mon 14 Dec 2026)

The three meet. Afterwards Andy types the notes into HydraTeam.

```
Andy      (in HydraTeam) Hydra ride meeting 1. We think it should be in
          June next year, about 8am start from somewhere central, maybe
          the park. A loop of about 60 km. Maybe 20 riders. Gav to ask
          the council about road closures. James to look at food stops.

CaCi      I'd add these to HydraTeam:
            + Hydra Ride: in June 2027
            + Start: about 8am
            + Start place: somewhere central, maybe the park
            + Route: a loop of about 60 km
            + Riders: maybe 20
            + Gav: ask the council about road closures
            + James: look at food stops
          Nothing replaces or removes anything.

Andy      Approve.
```

```
Brain: HydraTeam                                       2026-12-14
  Date        "in June 2027"                           vague       current
  Start time  "about 8am"                              vague       current
  Start place "somewhere central, maybe the park"      vague       current
  Route       "loop of about 60 km"                    vague       current
  Riders      "maybe 20"                               vague       current
  To do       Gav: council road closures               open
  To do       James: food stops                        open
```

### Scene 4: The riders' page is made (Tue 15 Dec 2026)

Andy creates **HydraRide** and invites James and Gav as Admins. They add the facts a rider will need. The loose discussion and the to-dos stay in HydraTeam.

```
Andy      Creates a shared brain: "HydraRide".
Andy      Invites James and Gav as Admins (join links).
Andy      (in HydraRide) The Hydra Ride is in June 2027. About 8am start,
          around 60 km.
CaCi      + Date: in June 2027
          + Start time: about 8am
          + Route length: about 60 km
Andy      Approve.
```

### Scene 5: The date narrows to early June (Mon 18 Jan 2027)

At the second meeting the three agree to avoid the late-June bank holiday weekend. Andy types into HydraRide. The new fact **narrows** the old one. It does not contradict it.

```
Andy      (in HydraRide) We're going for early June, not late.

CaCi      This narrows an existing fact:
            Date  "in June 2027"  ->  "early June 2027"
          I'll keep "in June 2027" as an earlier version and treat
          "early June 2027" as the current one.
          [ Approve ]  [ Keep both as equal ]  [ Cancel ]

Andy      Approve.
```

```
Brain: HydraRide                                       2027-01-18
  Date  "early June 2027"        Andy, 2027-01-18      vague       CURRENT
        earlier: "in June 2027"  Andy, 2026-12-15      narrowed by the line above
```

### Scene 6: The date is confirmed (Mon 8 Feb 2027)

Gav has checked the council calendar. The date is now exact and confirmed. Andy dictates all the changes from the meeting at once.

```
Andy      (in HydraRide) It's confirmed: Sunday June 6th 2027. We start at
          9, not 8, because of the road closure until half eight. Start
          from Riverside Park car park. Route is longer now, about 80 km
          along the canal path. Max 30 riders.

CaCi      I'd change HydraRide like this:
            Date         "early June 2027" -> "Sunday 6 June 2027" (confirmed)
            Start time   "about 8am" -> "9:00"   (moved: road closure)
            Start place  new: "Riverside Park car park"
            Route length "about 60 km" -> "about 80 km"
            Route        new: "along the canal path"
            Riders       new: "max 30"
          Earlier versions are kept. The current ones are the new ones.
          [ Approve all ]  [ Review one by one ]  [ Cancel ]

Andy      Approve all.
```

```
Brain: HydraRide                                       2027-02-08
  Date          Sunday 6 June 2027           CONFIRMED  current
                  history: "early June 2027" (2027-01-18)
                           "in June 2027"    (2026-12-15)
  Start time    9:00                         current
                  history: "about 8am"       (2026-12-15)
  Start place   Riverside Park car park      current
  Route         about 80 km, canal path      current
                  history: "about 60 km"     (2026-12-15)
  Riders        max 30                       current
```

Meanwhile in HydraTeam, the same meeting's private notes go in. Nothing in this note goes to riders.

```
Andy      (in HydraTeam) Meeting 3. Budget: we need £35 a head to cover
          two food stops. If under 25 riders we cancel. James to book the
          cafe, Gav to ask the village hall about the second stop.
CaCi      + Price needed: £35 per rider to cover two food stops
          + Cancel if fewer than 25 riders
          + James: book the cafe
          + Gav: village hall for the second stop
Andy      Approve.
```

### Scene 7: A stale note is caught (Mon 1 Mar 2027)

Gav, working from his old notes, adds the start time as 8am. The Brain does not silently overwrite the confirmed 9:00. It asks.

```
Gav       (in HydraRide) Start is 8am. Riders should arrive 30 minutes
          before the start.

CaCi      HydraRide already holds:
            Start time  9:00   (Andy, 8 Feb, "moved: road closure")
          Your note says 8am. Which is right?
          [ Keep 9:00 ]  [ Use 8am ]  [ Keep both and mark as unsure ]

Gav       Keep 9:00. Mine was from the first meeting.

CaCi      Done. Nothing in HydraRide changed. Your note also says riders
          should arrive 30 minutes before the start. Add "Arrive 30
          minutes before the 9:00 start (8:30)"?
          [ Add ]  [ No ]
Gav       Add.
```

```
Brain: HydraRide                                       2027-03-01
  Start time  9:00                    current (kept, Gav's 8am rejected)
  Arrive      30 min before (8:30)    Gav, 2027-03-01   current
```

### Scene 8: The route settles (Mon 15 Mar 2027)

```
James     (in HydraRide) Food stops: Mill Cafe at 35 km, then the village
          hall at 60 km. Finish back at the park around 3.
CaCi      + Food stop 1: Mill Cafe, 35 km
          + Food stop 2: village hall, 60 km
          + Finish: Riverside Park, about 15:00
          No older fact is replaced.
James     Approve.
```

### Scene 9: Asking the Brain (any time after)

Anyone can ask in plain words. The answer uses the current fact and can tell you how it changed.

```
Gav       When is the ride?
CaCi      Sunday 6 June 2027, confirmed. Start 9:00 at Riverside Park
          car park.

Gav       Did the date move?
CaCi      Yes. It was "in June" on 15 Dec, narrowed to "early June"
          on 18 Jan, and confirmed as Sunday 6 June on 8 Feb. [Proposed]

Gav       Did the start time move?
CaCi      Yes. It was "about 8am" and became 9:00 on 8 Feb because of the
          road closure. Your note on 1 Mar saying 8am was not used.
```

### The relevance rules this shows

| Situation | Example | What the Brain does |
| --- | --- | --- |
| New fact **narrows** an old one | "in June" then "early June" | New one is current; old is kept as an earlier version |
| New fact **confirms** an exact value | "early June" then "Sunday 6 June, confirmed" | New one is current and marked confirmed |
| New fact **contradicts** the old | "8am" then "9, not 8" | New one is current when the note says it moved; both kept |
| A later note **repeats** an old value | Gav's "8am" on 1 Mar | Brain asks; the current confirmed fact stays unless a person says otherwise |
| Vague versus exact | "about 60 km" then "about 80 km" | Newer wins; if the older were exact and the newer vague, it would ask |
| Same fact twice | Andy and James both write 9:00 | One fact, no duplicate |

Every change keeps who, when and what it replaced, so "what did we think in January?" can be answered. [Proposed: today R-014 deletes the old fact and keeps only a short log.]

---

## Act 3: Opening sign-up (April 2027)

### Scene 10: The join link (Tue 6 Apr 2027, two months before)

Andy makes a join link for HydraRide with the role **member** (comment only), with a use limit of 30 and an expiry. He posts it on the club page and in a group chat.

```
Andy      HydraRide > Invite > Make a join link
CaCi      Role: member (comment only)   Uses: 30   Expires: 2027-05-06
          Approval: off
Andy      Make link.
Andy      Posts: "Hydra Ride, Sunday 6 June. Sign up here: <link>"
```

### Scene 11: Riders join (Tue 6 to Wed 7 Apr 2027)

Each rider follows the link and sees a sign-up screen that makes plain what they are joining.

```
Rider1    Opens the link.
CaCi      You've been invited to HydraRide (Hydra Ride, Sunday 6 June
          2027). Make a free account to join.
          What you get:
            My brain       yours: only you can read and write it
            HydraRide      you can read it and comment on it
          [ Create account and join ]
Rider1    Create account and join.
CaCi      Welcome. You are in HydraRide.
          Your own brain is empty. It is yours alone.
```

Riders 2 to 5 do the same over the next two days. Each now has a personal brain, a link to HydraRide and a free account. Nobody else can read their brain.

```
Brain: HydraRide
  Members: Andy (owner), James (Admin), Gav (Admin),
           Rider1, Rider2, Rider3, Rider4, Rider5 (members)
  Riders hold no write access here, but can comment.
```

### Scene 12: The join details and payment link (Mon 12 Apr 2027)

```
Andy      (in HydraRide) Sign-up is now open. Cost £35, which covers two
          food stops. Pay here: https://pay.example/hydra-ride-2027
          Places are limited to 30. Please also add your name and an
          emergency contact to your own brain and share it with the
          organisers.

CaCi      + Price: £35 (two food stops)
          + Pay link: https://pay.example/hydra-ride-2027
          + Sign-up: open, 30 places
          + Riders: please add name and an emergency contact
          Replaces: "Riders: max 30" is now part of "Sign-up: open, 30 places".
Andy      Approve.
```

**All five riders are notified** that HydraRide has changed and they should join and pay. [Proposed: today nothing notifies a person; see the last section.]

### Scene 13: A rider adds their own details (Mon 12 Apr 2027)

The rider writes in their own brain. HydraRide never sees this text.

```
Rider1    (in My brain) My name is Alex Rider. My emergency contact is
          my partner Sam Rider, 07700 900001.
CaCi      + Name: Alex Rider
          + Emergency contact: Sam Rider (partner), 07700 900001
          These stay in your brain only.
Rider1    Approve.

CaCi      HydraRide's organisers asked riders for name and emergency
          contact. Share them with the HydraRide organisers for the
          ride? They'll see only these two items, only while you are
          signed up. [ Share ] [ Not now ]  [Proposed]
Rider1    Share.
```

Without sharing, the final list in Act 5 would show a gap for that rider.

### Scene 14: Paying (Mon 12 Apr 2027 onward)

The rider uses the pay link. The payment provider (for example Stripe) handles the card. CaCi never sees card details.

```
Rider1    Taps "Pay £35" in HydraRide, completes payment with the
          provider.
Provider  Tells HydraRide: payment of £35.00 from account Rider1,
          reference pi_demo_0001, 2027-04-12 18:02. [Proposed]
CaCi      (in HydraRide) + Rider1: paid £35, 2027-04-12 18:02, ref pi_demo_0001
Rider1    sees: "You're in. Paid £35 on 12 Apr."
```

```
Brain: HydraRide                                       as of 2027-05-10
  Rider1   signed up 2027-04-06   paid 2027-04-12 18:02   £35   confirmed
  Rider2   signed up 2027-04-06   paid 2027-04-12 19:40   £35   confirmed
  Rider3   signed up 2027-04-07   paid 2027-04-13 08:15   £35   confirmed
  Rider5   signed up 2027-04-07   paid 2027-05-03 12:30   £35   confirmed
  Rider4   signed up 2027-04-07   not paid                      holding
```

HydraRide holds only the account handle, the dates, the amount and the provider reference. **No names, no phone numbers.**

### Scene 15: A rider comments (Wed 14 Apr 2027)

```
Rider2    (comment on "Start place") Is there bike parking at
          Riverside Park?
Gav       (reply) Yes, racks by the café. Adding it.
Gav       (in HydraRide) Bike racks by the café at Riverside Park.
CaCi      + Start place note: bike racks by the café
Gav       Approve.
```

A rider's comment is a comment, not a fact. Only an Admin or owner turns it into one.

---

## Act 4: Running sign-up (April to May 2027)

### Scene 16: A sign-up check (Mon 26 Apr 2027)

James, a free account, asks. He does not use the model for this: the check is counted by the code.

```
James     Sign-up check
CaCi      HydraRide, Sunday 6 June 2027, 30 places
            Signed up:    5     Paid: 3     Waiting to pay: 2
            Places left:  25    Minimum to go ahead: 25 riders
            Signed up                            Paid
            Rider1  6 Apr                        12 Apr 18:02
            Rider2  6 Apr                        12 Apr 19:40
            Rider3  7 Apr                        13 Apr 08:15
            Rider4  7 Apr                        waiting
            Rider5  7 Apr                        waiting
            Total taken: £105
```

### Scene 17: Andy's Pulse sees the gap (Tue 27 Apr 2027)

Andy opens the app. A Pulse runs over all his brains with a good model. It writes its insights into the brains as plain facts with provenance. [Proposed]

```
Pulse (for Andy, 27 Apr 2027)
  Needs attention
    - Sign-up is 5 of 30, with 25 needed to go ahead. 3 have paid.
    - Rider4 and Rider5 have not paid since 7 Apr.
    - "James: book the cafe" has been open since 15 Mar.
    - "Gav: village hall for the second stop" has been open since 15 Mar.
  Changed since you last looked
    - Rider1 to Rider3 paid. James ran a sign-up check on 26 Apr.
  Worth knowing
    - Cancellation point: fewer than 25 riders (HydraTeam, 8 Feb).
```

James and Gav, who have no Pulse of their own, still see the facts stored from it (they can read them in HydraTeam).

### Scene 18: Late payments (3 May and 24 May)

```
Rider5    Pays on 3 May.
CaCi      (in HydraRide) + Rider5: paid £35, 2027-05-03 12:30
Andy      (comment on Rider4) Hi, a nudge about the Hydra Ride payment.
```

Rider4 pays on 24 May after Andy messages them.

---

## Act 5: The final list (Mon 31 May 2027)

### Scene 19: Andy asks for the final list

The list is built from HydraRide's sign-up records and from each rider's own shared items. It is generated by code, in a view, not typed by hand.

```
Andy      Final sign-up list
CaCi      Hydra Ride, Sunday 6 June 2027, start 9:00, Riverside Park
          5 riders, all paid (£175)
            #  Rider   Name           Emergency contact
            1  Rider1  Alex Rider     Sam Rider (partner) 07700 900001
            2  Rider2  Jo Rider       Pat Rider (parent)  07700 900002
            3  Rider3  Chris Rider    Lee Rider (partner) 07700 900003
            4  Rider5  Sam Rider      Max Rider (sibling) 07700 900005
            5  Rider4  (not shared)   (not shared)

          1 gap: Rider4 has not shared a name and emergency contact.
          [ Ask Rider4 ]  [ Download CSV ]  [ Print ]
```

```
Andy      Ask Rider4.
CaCi      (comment to Rider4) Please add your name and an emergency
          contact to your own brain and share it with the organisers.
Rider4    (in My brain) My name is Kim Rider. Emergency contact: Dee
          Rider (partner), 07700 900004.   Approves, shares.
Andy      Final sign-up list
CaCi      ... all five complete.
```

Only Andy, James and Gav see this list. Riders see the ride facts and their own status, not each other's contacts. After the event the sharing ends and the organisers lose access to those items.

---

## Act 6: Event day (Sun 6 June 2027)

### Scene 20: Andy opens the app

```
Pulse (for Andy, Sun 6 June 2027, 07:15)
  Today
    - Start 9:00 at Riverside Park car park; arrive from 8:30.
    - 5 riders signed up and paid (£175). All emergency contacts in.
    - Food stops: Mill Cafe at 35 km, village hall at 60 km.
  Still open
    - "Gav: village hall for the second stop": no confirmation recorded.
  Facts that changed in the last 7 days
    - None.
```

All of this is stored as plain data with no computation built in. That is what lets each person be shown a different view of it:

| View | For | Built from |
| --- | --- | --- |
| Registration list | Andy, James, Gav | Sign-up records and shared rider items |
| One rider's page | Andy, James, Gav | That rider's sign-up status, payment and shared items |
| The ride facts | Everyone in HydraRide | Current facts of HydraRide, with "changed" marks |
| My status | A rider | Their own sign-up, payment and comments |
| Open jobs | Andy, James, Gav | To-dos in HydraTeam, extracted by Pulse |

### Scene 21: After the ride (Mon 7 June 2027)

```
Andy      (in HydraTeam) Ride done. All 5 finished. Mill Cafe were great,
          village hall a bit slow. Next year try 8:30 and a bigger group.
CaCi      + Hydra Ride 2027: all 5 riders finished
          + Mill Cafe: good
          + Village hall: slow, try another stop
          + Next year: start 8:30, aim for more riders
Andy      Approve.
```

### Epilogue: next year

Andy starts the 2028 ride by copying the facts that still hold. Last year's riders are already members of HydraRide and see the new date as soon as it is confirmed. [Proposed: not designed]

---

## The fact trail for "When is the ride?"

| When | Who | Wording | Status after |
| --- | --- | --- | --- |
| 2026-12-14 | Andy (HydraTeam) | "in June 2027" | current |
| 2026-12-15 | Andy (HydraRide) | "in June 2027" | current |
| 2027-01-18 | Andy | "early June 2027" | narrowed; the line above is earlier |
| 2027-02-08 | Andy | "Sunday 6 June 2027", confirmed | **current, confirmed** |

## What the story needs that does not exist yet

Everything marked **[Proposed]** above. The earlier story already lists the larger gaps; this script makes them concrete:

1. **Plans.** A Free and a Full account, who may create shared brains and who may Pulse.
2. **Comment-only members.** A role that reads and comments but adds no facts.
3. **Facts with history.** Keep the original and the newer fact, say which is current, answer "when did it change". Today (R-014) the older fact is deleted.
4. **Narrow, confirm, contradict.** The Brain must tell a refinement from a contradiction, and ask when a later note repeats an old value (Scene 7).
5. **Stored Pulse insights** as facts with provenance, readable by people without a Pulse.
6. **Notifications** when a brain changes (Scene 12), against the "CaCi is the brain, not a reminder engine" direction.
7. **Payment confirmation from a provider** into HydraRide (Scene 14). Today CaCi has no public port, so it cannot receive a webhook; an owner confirms payments by hand (R-026 D13).
8. **Sharing items from a personal brain** with a brain's organisers, with consent and an end (Scene 13 and Act 5).
9. **No personal details in the shared brain**, with sign-up records keyed by account handle (R-026 stores claims against a person today).
10. **Per-person views** (Act 6) over plain data.
11. **Comments** distinct from facts (Scene 15).
12. **Carrying a brain into next year** (epilogue).

None of these is decided. Each would need its own spec, sized to risk (R-025 and R-026 for payments and sign-up; a new one for history and for personal-detail sharing, which touch privacy).
