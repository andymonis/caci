# Draft scenarios (shared brains and several people)

Scenarios for R-030 (individual visibility) and R-029 (editions), written before the code they test (2026-12-15). The brain-eval
runs them, but they stay out of `scenarios/`, so that the usual run does not include them, until R-029 is built: some of their questions
cannot be answered well before that, and say so with `needs`.

```
npm run brain-eval -- --demo --scenarios dev/brain-eval/drafts --arms brain --repeat 1
```

| File | What it tests |
|---|---|
| `hydra-ride-three-years.json` | A yearly ride over 2027 to 2029: two shared brains (the organisers' meeting notes, and the event brain riders read), years not mixed, last year askable, nothing of the organisers' brain reaching a rider |
| `thursday-yoga-term.json` | A weekly class over a term: standing facts against one class's facts, payments per class, a cancelled week, a one-off time change, a change for good from a date, a block of 6 classes |

Their fields (`brains`, `brain`, `by`, `as`, `mustNot`, `needs`) are described in `../scenarios/README.md`. A rider's id is their name in the
notes, in lower case; their entry has the name as the notes write it and is linked to them from the start.
