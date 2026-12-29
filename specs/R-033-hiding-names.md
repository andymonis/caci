# Hiding Names: Each Circle Holds Its Own Key — Requirement for the Future

**ID:** R-033. **Status: an idea to explore, recorded 2026-12-26. Not planned and not confirmed; nothing is built.** H1 to H4 are the owner's (H1 and H2 2026-12-15, in R-030; H3 and H4 2026-12-26); the rest is proposed. This is the *pseudonymisation* release gate: it must be met before anyone else's data is held, hosted or not. It is one of the gates, not all of them.

## The idea

A circle holds a private **register** of who is who: `rider_7k2m9x` is Sue. The brain and the language model only ever see the handle. The names come back at the last moment, for people allowed to see them. Destroy the circle and its key goes too, so nothing left behind can be turned back into names.

## Decisions

| ID | Decision | Reason |
|----|----------|--------|
| H1 | **Owner: a person is a handle, not a name**, in the brain and to the model. | Names need not leave. |
| H2 | **Owner: only an owner or administrator can turn a handle back into a name**, when needed, such as for a register of attendance. | Least access. |
| H3 | **Owner: the circle owns the register**, which is part of the case for Circles as a separate service (R-032 D19). | The brain can be read without learning who anyone is. |
| H4 | **Owner: destroying the circle destroys its key**, so the names cannot be rebuilt. | Protects people after the circle ends. |
| H5 | **Each circle has its own random key.** It encrypts the register **and the circle's facts and change log**, not the register alone. | Without names, the words of a note can still identify someone. Only making the words unreadable gives H4 its full meaning. |
| H6 | **Keys are kept apart from the data, and never in the same backup.** A restored backup of a destroyed circle must stay unreadable, and a list of destroyed circles is checked on every restore. | Otherwise last night's backup brings everything back. |
| H7 | **The same person has a different handle in each circle.** | Two circles cannot be compared to find someone. |
| H8 | **Replaced on the way in, restored on the way out,** both on our side, for notes **and** questions ("has Sue paid?"). Previews and answers show names to those allowed; anyone else sees the handle or "a rider". | The person writes and reads naturally; only the model's side is changed. |
| H9 | **A name the register does not know is caught before sending, without a model:** the preview asks "Is *Priya* a person?". Phone numbers, emails and postcodes are caught by their form. | Asking a model to find names would send the names. |
| H10 | **Removing one person destroys their line in the register.** Their facts stay, about nobody who can be named. | One person can ask to be forgotten without ending the circle. |
| H11 | **Destroying a circle is final, so it waits:** locked at once, key destroyed after a short period (proposed 7 days) in which the owner can change their mind. | A lost key is a lost circle; nobody can help. |
| H12 | **A personal brain works the same way**, as a circle of one (R-032 D20). | One set of rules. |

## What it does and does not protect

**Protects:** names from the model provider; names from anyone who gets the database without the keys; everything in a destroyed circle, on our side, once its key is gone.

**Does not protect:**

1. **Someone recognisable without a name.** "The landlord at 3 Park Close" or "the rider with the broken hip" still points to one person.
2. **What has already left:** exports, screenshots, what members remember, and what the provider keeps for as long as its terms allow (by then without names).
3. **A name nobody caught** in a note (H9 lowers this; it cannot remove it).
4. **Against whoever runs the service** while the circle exists: the running service can use the key.

**It is still personal data in law while the key exists**, and may be afterwards if someone can be recognised. So the other gates remain: a lawful basis, an agreement with the provider, a risk assessment, and who may use the service. Proper advice is needed before release.

## What to find out first

1. **Do answers get worse?** Run the brain-eval's invented scenarios with handles in place of names, and compare. Cheap, needs no product code, and could change the design. It needs a spending limit from the owner.
2. **How many names are missed?** Try name-spotting on invented notes in real styles: nicknames, first names that are also words (Mark, Will, Grace), misspellings, "Mum".
3. **Does encrypting facts slow retrieval?** Searching reads facts and compares words, so they must be decrypted first. Measure on a large brain.
4. **Where do keys live?** On the Pi, a file apart from the database and its snapshots; hosted, a key service behind a port (R-032 D16).

## What V1 already has

Entries in an individual circle already have a random handle, a name and an account in one table (R-030 D7), so the register has a start. Today a fact's words still hold the name as typed, the names go to the model, and the database, change log and snapshots are not encrypted.

## When

Its own milestone, after types (R-031) and **before anyone outside the household uses CaCi**. It does not need V2, but V2's Circles service is its natural home.
