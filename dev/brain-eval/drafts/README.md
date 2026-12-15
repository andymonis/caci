# Draft scenarios (not run yet)

Scenarios written ahead of the code they test (2026-12-15, for R-029, editions, and R-030, individual visibility). They are kept out of
`scenarios/` because they use fields the brain-eval does not read yet, and `loadScenarios` refuses unknown fields. They move
into `scenarios/` when the harness can run them.

| File | What it tests |
|---|---|
| `hydra-ride-three-years.json` | A yearly ride over 2027 to 2029: two shared brains (the organisers' meeting notes, and the event brain riders read), years not mixed, last year askable, nothing of the organisers' brain reaching a rider |
| `thursday-yoga-term.json` | A weekly class over a term: standing facts against one class's facts, payments per class, a cancelled week, a one-off time change, a change for good from a date, a block of 6 classes |

## Fields beyond the current format

- **scenario `brains`**: the shared brains, each `{ id, name, visibility, members, organisers }`. `members` are people's
  ids; `organisers` are those of them who are owners or managers; `visibility` is `shared` or `individual` (R-030: a member
  who is not an organiser sees what is for everyone and their own entries). A rider's id is their name in the notes, in lower case.
- **note `brain`**: the brain the note is filed to; **note `by`**: who wrote it (a member of that brain).
- **question `as`**: who asks; the answer may use only the brains they are a member of.
- **question `mustNot`** on any kind (today checks only): phrases the answer must not hold. For a rider these are the
  organisers' secrets and the other riders' names, so a leak fails the answer.

Every `must` phrase is in a note the asker can read at the checkpoint; the rest of the current rules hold unchanged
(checked by stripping the new fields and running `validateScenario`).
