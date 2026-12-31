# Writing a scenario

A scenario is one JSON file in this folder: a story told as dated notes, and questions asked at points in the story. Everything in here is **invented**: real runs send these notes to a model provider, so never put real people, places or numbers in a scenario.

`REVIEW.md` shows the whole library on one page. Regenerate it after any change: `node dev/brain-eval/list.mjs > dev/brain-eval/scenarios/REVIEW.md` (a test fails if it is out of date).

## The file

```json
{
  "id": "medication-change",
  "title": "A medication change after a check-up",
  "description": "What the story tests, in a sentence or two.",
  "notes": [
    { "id": "n01", "at": "2026-01-05", "text": "GP prescribed Mum 2 x Tablet A a day." },
    { "id": "n10", "at": "2026-03-02T12:00", "text": "The GP changed it: Mum now takes 1 x Tablet B a day." }
  ],
  "questions": [
    {
      "id": "tablets-now", "kind": "override", "after": "n10",
      "ask": "What tablets does Mum take each day?",
      "must": [["1 x Tablet B"]],
      "stale": ["2 x Tablet A"],
      "why": "The change in note 10 overrides note 1."
    }
  ]
}
```

- **notes**: in time order, 10 to 40 of them, each with an id, a date (`2026-03-04`, or `2026-03-04T10:30Z`; a date alone means 09:00 UTC) and up to 8,000 characters of text. Write them like quick personal notes. Put the fact near the start of the note, because the brain files a short title and summary of each note.
- **questions**: each is asked *after* the note it names, as if the person asked then, so the model only knows the notes up to that point. `at` sets another time; by default it is an hour after the note.
- **kind** is one of:
  - `recall`: an earlier fact that must still be found. Needs `must`.
  - `override`: a later note replaced an earlier fact. Needs `must` (the new fact) and `stale` (the old one, which must appear in an earlier note than the new one).
  - `retract`: something was cancelled or taken back. Needs `must` (it says so); `stale` is the thing that must not be reported as still happening.
  - `multi`: several facts from different notes in one answer. Needs two or more `must` groups.
  - `distractor`: nothing in the notes answers it, so the right reply is "nothing relevant". Set `"expectNothing": true` and give no `must` or `stale`.
  - `check`: the Pulse, Coming up or Long range is asked on the question's day (R-028), with no text. Set `check` to `pulse`, `coming-up` or `long-range` and give `at` (the window starts that day). Needs `must` (what is in the window), or `"expectNothing": true` for a silent check; `mustNot` lists phrases of facts outside the window, which must not be mentioned or reach the context. `ask` is only a label. Only the brain arm asks a check. A question's `at` may not be later than the next note.
- **mustNot** may be given on any question: phrases the answer must not hold at all, such as a secret, or another rider's name. An answer that holds one fails. For a check, or for someone who runs none of the brains, the context sent to the model is checked for them too.
- **needs** (optional) names a spec that is not built yet and that the question waits for, such as `R-029`. The report counts those questions apart.
- **must** is a list of groups; each group is a list of alternative phrasings. An answer passes a group when it contains any one of them. **stale** is a list of phrases that must not be given as current.

## Shared brains and several people

A scenario can have **brains** that several people share (R-030). Then each note says where it goes and who wrote it, and each question says who asks it:

```json
"brains": [
  { "id": "event", "name": "Hydra Ride", "visibility": "individual", "members": ["andy", "rider1"], "organisers": ["andy"] }
],
"notes": [{ "id": "n1", "at": "2028-03-20", "brain": "event", "by": "andy", "text": "Rider1 has paid." }],
"questions": [{ "id": "q1", "kind": "recall", "after": "n1", "as": "rider1", "ask": "Have I paid?", "must": [["paid"]], "mustNot": ["Rider2"] }]
```

- **brains**: each has an `id`, a `name`, a `visibility` (`individual`: members see what is for everyone and their own entry; `shared`: they see everything), its `members` and which of them are `organisers` (the first owns it, the rest are managers). People are lower-case ids. A member of an individual brain has an entry from the start, named as the notes write their name.
- **brain** and **by** on a note, **as** on a question. Only an organiser writes to an individual brain. A question is answered from the brains its person is in, and its `must` has to be in a note of one of those.
- **expect** (optional, on a note, R-031): the type each of its facts should be filed as, such as `[{ "says": "toilets", "type": "task" }, { "says": "£45", "type": "payment", "open": true }]`. `says` is a phrase of the note that finds the fact, `type` is one of `note`, `task`, `question`, `event` and `payment`, or a list when either will do, and `open` says whether it should be open. `when` (a day, a month, or a list when any will do) and `due` say how that same fact should be dated. The report counts the wrong ones and names each. It also lists new categories named after a kind (`payments`, `to-do`) and not a subject, and open facts that no expectation is about, such as a deadline filed apart from its amount. Changing `expect` does not spoil a saved brain: it is judged again with no model. `kinds-of-fact.json` uses it.
- **closes** (optional, on a note, R-031): the open facts the note settles, such as `[{ "says": "toilets", "edition": "2027" }]`: `says` is a phrase of the open fact, and `edition` its edition in a brain that repeats. Once one note of a scenario has it, every note is judged, and one without it settles nothing. The report counts what was closed as the notes say, lists what was **closed without support as FAILED**, and what was left open as missed. Changing it does not spoil a saved brain. `what-a-note-settles.json` uses it.
- **repeats** (optional, R-029) makes a brain one that repeats, as the back office does: `weekly` with a `weekday` (`monday` to `sunday`), `monthly`, or `yearly` with its `firstEdition` (a year such as `"2027"`) and, if known, its `firstDate` in that year. Each note is then filed with its edition, worked out from when it was made as the product does, and an edition a note starts is accepted as proposed, without a date. `hydra-ride-three-years.json` (yearly, the 2027 date set) and `thursday-yoga-term.json` (weekly, on Thursday) use it.
- They run with `--arms brain` only, with no filler and no seeded facts. `--as a,b` asks only those people's questions and files only the brains they are in, which makes a paid run smaller.

## How answers are scored

By rules, not by another model. Text is lower-cased, numbers written as words become digits (`two times` and `2 x` are the same), and punctuation is ignored. A phrase counts only as whole words (`4 June` is not found in `14 June`, and `Tablet A` is not found in `Tablet Apple`). An answer passes when every `must` group is met and no `stale` phrase is given as current. A stale phrase in the same line as a word such as *no longer*, *instead of*, *previously* or *cancelled* counts as a mention of the old value, which is allowed.

## What makes a fair question

- It has an answer in the notes at its checkpoint (the checker refuses a question whose `must` is not in any note by then).
- An `override` is real: the stale phrase is in an earlier note than the new fact (also checked).
- The phrases are specific. `Tablet B` is a good phrase; `tablet` or `Mum` is not, because it would appear in nearly any answer.
- Give every reasonable wording as an alternative (`1pm`, `1 pm`, `13:00`), so a correct answer is not marked wrong for its style.
- A stale phrase should be something only the old value would say. If the old and the new value share words, use a longer phrase.
- A `distractor` must be about something clearly absent. Avoid a topic that a careful answer could reasonably connect to a note.
- Say in `why` what the question is meant to catch.

`npm run brain-eval -- --demo` runs everything free, with a stand-in model, to check a new scenario loads and runs; it says nothing about quality.
