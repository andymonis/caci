# Brain reliability analysis

**Date:** 2026-12-10 · @Andy
**Status:** analysis and proposal; nothing here is decided. It builds on [the PoC review](2026-12-08-caci-brain-poc-review.md) and [the Hydra Ride story](../stories/2026-12-08-hydra-ride.md), and re-reads every saved real brain-eval run (`brain-eval-results/`, git-ignored).

## Summary

Filing facts into the brain is now close to reliable on small brains: with fact-level items (F1) the brain passed 177 of 180 answers (98.3%), above replay's best of 96%. But the brain does not yet do the job it exists for. At answer time it sends the **newest facts that fit in 12,000 characters** and ignores the graph's links, so it hits the same wall as replay, only sooner: by estimate at roughly 60 to 80 facts. No test so far has used a brain larger than 32 facts.

The next phase should make the answer step choose facts **through the graph**, keep superseded facts as **history** instead of deleting them, and test at **Hydra Ride scale**, mostly with checks that cost nothing.

## 1. What the tests show

All real runs on record. "Lost at" is where the brain-eval's diagnostic places each failure: filing (never stored), replace (deleted by a later note), answer (stored and in the context, but not said).

| Run | Brain under test | Scenarios, answers | Brain pass | Replay pass | Main losses |
| --- | --- | --- | --- | --- | --- |
| 14 Oct | Add only (before V1) | 8, 792 (3 models, 3 repeats) | 86 / 89 / 87% (fast / balanced / deep) | 96 / 96 / 92% | filing 5–6, answer 1–8 per model |
| 19 Oct 14:09 | V1: whole notes replaced | 12, 1,080 | not usable | not usable | credit ran out mid-run (about 30 errors per cell); of the rest, 24 losses per model at replace |
| 19 Oct 18:58 | F1: facts, `maxFacts` 8 | 12, 180 (fast, 3 repeats) | **98.3%** (177/180) | not run | answer 3 (one question), filing 0, replace 0 |
| 19 Oct 19:47 | F1 off: `maxFacts` 1 | 12, 180 (fast, 3 repeats) | 85.6% (154/180) | not run | replace 24, answer 2 |
| 19 Oct 20:27 | F1, one scenario re-run | 1, 18 | 15/18 | not run | 3 timeouts |

What this says:

- **F1 fixed the loss V1 introduced.** On identical scenarios, splitting notes into facts took the brain from 85.6% to 98.3%. Whole-note replacement deleted details that the new note did not repeat (the ward of an appointment, a birthday); fact-level replacement deleted none.
- **The remaining failures are in the answer step.** All three F1 failures were one question (`contact-details-change/landlord-address`): the right fact was in the brain and in the context, and the fast model replied "No information about your landlord's address". Same answer in all three repeats.
- **The tests say nothing about scale.** Every run used no filler notes (`pads [0]`); the largest context held 32 entries. With 60 questions, one failure moves the rate by 1.7 points.
- **Correction to the 8 December review.** It says the F1 before-and-after runs were not done. They were run on 19 October; STATE.md and LOG.md do not record them.

## 2. Where a fact can be lost

The pipeline has six points where a fact can go missing. The tests have exercised only the first two.

| Step | How the fact is lost | Today's protection | Seen in tests | At scale |
| --- | --- | --- | --- | --- |
| 1. Filing: extraction | The model leaves a fact out of the note | The guard checks shape, not completeness | 5–6 per model (14 Oct); 0 with F1 | Unchanged |
| 2. Filing: wrong replace | A later note deletes a fact that should survive | Model names candidate numbers only; preview; ledger keeps the text 90 days | 24 per run (V1); 0 with F1 | Worse: more look-alike candidates, and a delete cannot be undone from the graph |
| 3. Filing: missed replace | The old fact is not among the 12 candidates, so old and new both stay | Ranking by shared words and `key` | Not measured | Worse, plus the read-limit defect below |
| 4. Filing: category drift | A duplicate category splits a subject in two | First 500 categories by id, cut to 4,000 characters (R-021) | Not measured | Worse |
| 5. Answer: context choice | The fact is not among the entries sent to the model | **Newest first until 12,000 characters** (`src/caci/status-context.ts`) | Never (at most 32 entries) | **The main risk**: older facts drop out silently |
| 6. Answer: reading | The fact is in the context but not used | Prompt and guard | 3 of 180 | Grows with context size: the "lost in the middle" effect replay suffers from |

**A read-limit defect.** Ids sort in creation order (`note-<time>-…`, `src/app/ids.ts`). Both the answer context (`maxReadPerScope` 2,000) and the filing candidates (`maxRead` 2,000) read items in id order and stop at 2,000. Past 2,000 facts in one brain, both see only the **oldest** 2,000: new facts never reach an answer and are never offered for replacement. Found by reading the code; a test with a 2,500-fact brain would confirm it without a model.

**How many facts fit.** Each entry is the fact's title and summary, the brain's name and room for category names, about 150 to 200 characters for a typical fact. Within 12,000 characters that is roughly 60 to 80 facts across every brain the person reads. One Hydra meeting note becomes 5 to 8 facts, so HydraTeam alone passes that within about ten meetings. This is an estimate from the code, not a measurement.

## 3. The principle: the graph is written but not read

The bipartite links are filed with care: every fact is linked to its subjects ("Hydra Ride", "start time", "Rider4"). But the answer step reads them only to print "filed under …" beside an entry. It never uses them to choose which facts to send.

So today's brain is a shorter, de-duplicated replay. It beats raw replay on small brains because it holds no stale values and less text. It has the same weakness as replay, because selection is by recency and size, not by relevance.

What the graph makes possible is **retrieval by subject**: from the question to its categories, from those categories to their linked facts (depth 1), and to related facts through shared categories (depth 2), within a budget. Two properties matter for "100% or very close":

- **It is deterministic and inspectable.** The same question on the same brain gives the same context, and you can see why each fact is there. The Replay tab and the diagnostic already split "in brain", "in context" and "in answer".
- **It can be measured without a model.** Whether each question's needed fact reached the context is a code check, so retrieval can be tuned at no cost, and the model is paid only to test the last step.

## 4. What the Hydra Ride story asks of the brain

| Story need | Scene | Brain change |
| --- | --- | --- |
| Keep the original and the new fact; know which is current; answer "did the date move?" | 5, 6, 9 | **History**: a replaced fact is marked superseded (who, when, replaced by), not deleted. Answers use current facts; a history question gets the chain. Reverses R-014 D1. |
| Tell narrowing, confirming and contradicting apart | 5, 6 | A relation on each replacement (narrows, confirms, corrects) |
| A stale note must not overwrite a confirmed fact | 7 | **Ask, don't replace**, when a note would replace a confirmed or newer fact |
| "When is the ride?" over hundreds of facts in two brains | 9, 17 | Retrieval by subject (section 3) |
| The same fact written twice | Relevance rules | One fact per `key`; no duplicate |
| Sign-up totals and money taken | 16, 17 | Counted by code from records, never added up by the model |
| Pulse over every brain Andy reads | 17, 20 | The same retrieval, filtered by the date window |

The `group-event-plans-change` scenario (24 notes, 20 questions, added on 8 December and not yet committed) already covers most of this, including two history questions that a deleting brain must fail.

## 5. Proposed next phase: a reliable brain, tested on the Hydra Ride

In order; each step is measured before the next starts.

1. **Fix the read limit.** Read the newest items, not the oldest, in both readers. Acceptance: a gate test with a 2,500-fact brain, no model.
2. **Hydra-scale scenarios.** Grow the Hydra scenario with filler to about 500 facts across a team brain and a ride brain, and add a code-only **retrieval recall** score: for each question, was every needed fact in the context? Free to run.
3. **Retrieval through the graph.** Choose answer context from the question's subjects and keys, with recency as a tiebreak. Target: retrieval recall 100% at 500 and 2,000 facts, measured free; then one cheap real run.
4. **History instead of deletion.** Superseded facts stay, marked; the context holds current facts only; history questions get the chain. Needs a full spec, because it changes R-014 and the stored data.
5. **The conflict path.** Ask the person when a note would replace a confirmed or newer fact.
6. **Then the Hydra product features** (account plans, roles, sign-up, sharing items from a personal brain), each with its own spec.

## 6. Testing on a small budget

- **Free first.** The demo model tests the machinery, and retrieval recall is a code check. Most of steps 1 to 3 can be built and tuned without a paid call.
- **What a run costs.** The 19 October F1 run (12 scenarios, 147 notes filed, 180 answers, fast model only, 3 repeats) used about 721,000 input and 39,000 output tokens: about **$0.92** at the Haiku 4.5 prices in `usage-prices.json`.
- **Day-to-day runs:** fast model, brain arm, `--repeat 1`, `--only` the scenarios that changed. Roughly a third of that, or less.
- **Milestone runs:** `--repeat 2` on the fast model, and one run on `balanced` at the end. The replay arm once per milestone at most: at 500 facts it sends the whole transcript with every question, so its cost grows with the brain.
- **What fewer repeats lose.** With one repeat and about 80 questions, one failure is 1.25 points, so differences under about 3 points are noise. Better to judge by failing questions (aim: none) than by a percentage.
- **Before a long run,** check the account balance: the 19 October 14:09 run was spoiled when credit ran out partway.

## 7. Decisions for you

1. **History:** keep superseded facts instead of deleting them, reversing R-014 D1? Recommended: yes; the Hydra story depends on it.
2. **Direction:** pause E1 (sign-up sheets, T-352 to T-368) and the care-circle work, and make the next milestone the reliable brain, with the Hydra Ride as its test? Recommended: yes.
3. **Scale target:** how many facts should one brain hold reliably? Proposed: 2,000 facts per brain, with up to 5 brains read for one Pulse.
4. **Test budget:** a ceiling per milestone, for example $3 of model calls?
5. **Conflicts:** when a note contradicts a confirmed fact, ask rather than replace (Scene 7)? Recommended: yes.
