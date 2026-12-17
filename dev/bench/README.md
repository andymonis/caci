# SQLite benchmark (local development only)

`npm run bench:sqlite` builds the NFR-05 graph (10,000 items, 1,000 categories, 100,000 edges, deterministic from a seed, with a skewed number of links per category and one category of 5,000 items) through the real `write`, in batches, on a real SQLite file in a temporary folder (deleted afterwards), and times the library's own operations. The memory adapter is run too, only as a reference. Never published; the gate runs only a tiny `smoke` size to check the plumbing.

```
npm run bench:sqlite                          # full size, sqlite and memory, 30 samples each
npm run bench:sqlite -- --adapters sqlite     # skip the reference
npm run bench:sqlite -- --size smoke --samples 5 --no-save
```

Measured (p50, p95, max in milliseconds): the items of one category (a page of 50), the categories of one item, `describeGraph`, the first page and page 100 of the 5,000-item category (the cost of reaching a cursor), one single-operation write and one 1,000-operation write. NFR-05's target is a single-category lookup under 20 ms at p95 ("OVER TARGET" is printed if not). The three-clause set query is measured after M4b. Results are saved as JSON in `bench-results/` (git-ignored).

Numbers depend on the machine; compare runs on the same one. Anything over target belongs in the PLAN Backlog with its number.

## Retrieval through the graph (R-027 RB-14)

`node dev/bench/retrieval.mjs [--facts 10000] [--samples 30]` (after `npm run build`) builds a brain of the Hydra Ride scenario's notes as facts plus seeded facts (`dev/brain-eval/seed-facts.mjs`, 10,000 by default) on a real SQLite file in a temporary folder (deleted afterwards), then times the answer context for typed questions, which finds its facts through the categories. Target: under 200 ms at p95. Measured on 2026-12-10 on this laptop: 10,026 facts, p50 32.5 ms, p95 41.9 ms. Since R-030 it also times both through one member's view of the brain, which leaves out about nineteen facts in twenty; measured on 2026-12-15: questions p95 183 to 187 ms over three runs, a check p95 about 73 ms (the whole brain: about 95 ms and 55 ms). A member's read is dearer because finding their newest facts means passing over the hidden ones. Since R-029 half the facts are filed under an edition's year and one in ten as standing, and the questions are timed again as a brain that repeats, which also reads the named year's and the standing index (at most 200 of each into the context); measured on 2026-12-17 over three runs: questions p95 83 to 89 ms (the whole brain) and 168 to 171 ms (a member), and as a brain that repeats 132 to 136 ms and 184 to 190 ms.
