# Brain evaluation (local development only)

Asks one question: **does the CaCi brain answer questions about a person's notes better than keeping all the notes as text and replaying them?** It files invented, dated notes through the real product path, asks questions at chosen points, and scores the answers by rules. **It is never part of the library or the published package, and only invented text belongs in a scenario.** The design is in `specs/R-013-brain-evaluation.md`; the overview is in the main README under *Testing the brain against replaying the text*.

```
npm run brain-eval -- --demo     # free: a stand-in model checks the plumbing, says nothing about quality
npm run brain-eval               # plans a real run and prints it; sends nothing
npm run brain-eval -- --yes      # makes the real calls
```

A real run needs `ANTHROPIC_API_KEY` in the environment (`source ./set-key.sh` if you keep the key in the vault file), **costs money, and sends every note and question in the scenarios to Anthropic**. That is why it prints a plan and stops unless you add `--yes`. The key is read once, passed to the client and never printed or saved.

## Options

| Option | Meaning |
|--------|---------|
| `--scenarios DIR` | the folder of scenario files (default `dev/brain-eval/scenarios`) |
| `--only a,b` | run only these scenario ids |
| `--as a,b` | scenarios with shared brains: ask only these people's questions, and file only the notes of the brains they are in |
| `--file-with m` | the model that files the notes into the brain: a tier (`fast`, `balanced`, `deep`) or an exact model id (default `fast`) |
| `--answer-with a,b` | the models that answer (default `fast`, the cheapest; add `balanced,deep` to compare models). `none` builds each context exactly as for an answer and scores **retrieval recall** (did every fact the question needs reach the context?) with no answer model: free with `--from-brain`. Brain arm only, not mixed with models |
| `--arms a,b` | `brain`, `replay` or both (default both) |
| `--repeat n` | times each question is asked of each model, 1 to 10 (default 3) |
| `--order o` | replay order: `oldest-first` (default) or `newest-first` |
| `--window n` | replay: a transcript above about n tokens is not sent (default 150000) |
| `--context-chars n` | brain: the most characters of facts sent with a question, 1,000 to 200,000 (default: the product's, 60,000) |
| `--check-chars n` | brain: the same for a check, the Pulse, Coming up and Long range (default: the product's, 60,000). The report gives the size of the contexts sent, questions and checks apart (B4) |
| `--pad n,m` | filler notes mixed into each scenario, one number or a list such as `0,100,300` (default 0) |
| `--seed-facts n,m` | facts written straight into each brain with no model, before and between the scenario's notes, to test a big brain at no cost: one number or a list such as `0,500,2000` (default 0). A third look like the scenarios' facts (other events, people, riders); none holds a question's answer. The brain arm runs once per size, the replay arm at size 0 only. Cannot be a list together with `--pad` |
| `--seed n` | seed for the filler and the seeded facts, so a run can be repeated (default 1) |
| `--save-brain FILE` | after filing, save every brain to FILE: the change to the graph after each note, since questions are asked part-way through, with each filing's record. Written only when asked, never under the repository by default |
| `--from-brain FILE` | rebuild the brains from FILE instead of filing, so no filing model is called and only the answers cost; refused when a scenario has changed since, or a filler or seed size of the run is not in the file |
| `--controls DIR` | try a candidate folder of LLM controls instead of `controls/`; it is checked first |
| `--compare A B` | compare two saved results and exit; no model is called |
| `--rescore FILE` | re-score a saved result with the current rules, offline (no model, no key), and save it beside the original as `NAME-rescored.json` |
| `--no-replace` | file every note as an addition, never replacing an older note (the brain as it worked before R-014), to measure what replacing costs or gains |
| `--force` | with `--compare` or `--rescore`: go on even if the scenarios or questions have changed |
| `--demo` | use the free demo model; refuses `--yes` |
| `--yes` | actually call the real models |
| `--out DIR` | where results are saved (default `brain-eval-results`, git-ignored) |

## From real notes to a scenario

Real notes can become scenarios (R-017). On the machine that holds the data (the Pi, or a copy of its data folder), export the brain as a draft:

```
npm run export-brain -- --user ann --out ~/ann-draft.json --format scenario
npm run export-brain -- --circle c0123456789abcdef --out ~/club-draft.json --format scenario
```

The draft has the **words that were typed** as dated notes (older facts from before the words were recorded become notes of the form `title: summary`) and **no questions**: the brain-eval refuses it, naming the missing questions, until you add some. Write each question by hand (`kind`, `after` a note id, `ask`, what the answer `must` contain, what it must not give as current in `stale`, and a `why`), then copy the file into a scenarios folder and run it as usual (`--scenarios DIR`). The file holds **real notes**: keep it out of the repository and do not send it anywhere; a real run sends the notes to the model.

## What is in here

| File | What it does |
|------|--------------|
| `scenario.mjs` | the scenario format, the loader and the validator (every problem listed at once) |
| `text.mjs`, `score.mjs` | the scoring rules: normalisation, whole-word phrase matching, stale phrases and the cues that excuse them |
| `brain-arm.mjs` | the brain arm: the real stack in memory, notes filed at their dates, questions as status requests, and the diagnostic |
| `shared-arm.mjs` | the brain arm for a scenario with shared brains and several people (R-030): notes filed by their writer to their brain, entries linked, questions asked as their person |
| `closings.mjs` | whether each note closed what it settles, and nothing else (R-031) |
| `types.mjs` | whether each fact was filed as the type its note states, and which new categories are named after a kind (R-031) |
| `replay-arm.mjs` | the replay arm: the same capability, shown every raw note |
| `replay.mjs`, `built-pieces.mjs` | one scenario run through the brain arm with a running commentary (the graph after each note, where each needed fact stands, what each answer was shown), for the explorer's Replay tab; and the built product pieces both the command and that tab load |
| `pad.mjs` | the seeded filler |
| `saved-brain.mjs` | saved filed brains: the change after each note, rebuilt without a model (R-027 D22) |
| `seed-facts.mjs` | seeded scale brains: facts generated without a model and written straight into the graph (R-027 D21) |
| `args.mjs`, `runner.mjs`, `report.mjs`, `compare.mjs`, `rescore.mjs`, `cli.mjs`, `run.mjs` | the options, running, the report, comparing two runs, re-scoring a saved run, the command |
| `list.mjs` | prints the whole library on one page (`scenarios/REVIEW.md`) |
| `scenarios/` | the invented scenarios, a `README.md` on writing one and `REVIEW.md` |

`*.test.mjs` and `*.test-util.mjs` are tests and their helpers.

## Honest limits

Invented scenarios show whether the mechanism works, not how real notes behave. Rules miss correct answers given in other words. Real models vary, so use repeats and compare runs. The brain currently stores both the old and the new fact and does not resolve changes when storing; this tool measures how that works out and does not change it.
