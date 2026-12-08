---
description: Run the next task, or the next N tasks, from .gsd/PLAN.md, each gated and committed
argument-hint: [N | all | T-nnn]
---

Arguments: $ARGUMENTS
- empty: run one task (the first unchecked one).
- a number `N`: run up to N tasks in order.
- `all`: run every unchecked task in the current milestone.
- a task id such as `T-352`: run that one task only.

1. Read `system_prompt.md`, `.gsd/STATE.md`, `.gsd/PLAN.md`, and the spec sections the first task references.
2. State the run in 2–3 lines: which tasks, in what order, and how each will be verified. If any task in the run is clearly too big, split it in PLAN.md and stop.
3. For each task, in order:
   1. Set it as **Current task** in STATE.md and read any spec section it references that you have not read yet.
   2. Implement only this task. Anything else you notice goes to the Backlog in PLAN.md.
   3. Run `npm run gate` and the task's acceptance check. Fix within the task's scope and re-run until green.
   4. Check the task off in PLAN.md and make one conventional commit for it, referencing its id (stage only this task's files and the `.gsd/` updates). Do not push.
   5. Say in one line what was committed, then go on to the next task.
4. Stop at once, leaving the current task uncommitted, on any stop condition in `system_prompt.md` (*The GSD loop*): a gate still red after three fix attempts, a decision the spec does not settle, a task bigger than one commit, anything needing the owner, or work outside the milestone.
5. At the end of the run, update STATE.md (position, blockers), append any dated decisions to `.gsd/LOG.md` and commit those with the last task, or alone as `docs: state after T-nnn` if the run stopped early.
6. Report: the commits made (hash, message), each gate result, what stopped the run if it stopped early, and the next unchecked task. Never claim a task done whose gate was not run.
