# Draft scenarios

Scenarios written before the code they test, kept out of `../scenarios/` so the usual run does not include them; each question that waits
for a spec says so with `needs`. Run one folder of drafts with:

```
npm run brain-eval -- --demo --scenarios dev/brain-eval/drafts --arms brain --repeat 1
```

There are none at present. The two drafts written for R-030 and R-029 on 2026-12-15, `hydra-ride-three-years.json` and
`thursday-yoga-term.json`, moved to `../scenarios/` when R-029 was built (T-441, 2026-12-18). Their fields are described in
`../scenarios/README.md`.
