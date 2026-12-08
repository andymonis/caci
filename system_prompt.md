# Constitution

Non-negotiable rules for any AI agent working in this repo. Humans change this file deliberately; agents never edit it without being asked.

## Source of truth
1. `system_prompt.md` (this file) — how we work.
2. `spec.md` — what we are building and why.
3. `.gsd/STATE.md` — where we are right now.
4. `.gsd/PLAN.md` — what to do next, as atomic tasks.

If these conflict, higher wins. If code conflicts with the spec, flag it; don't silently pick one.

## Principles
- **Spec sized to risk.** No feature work without a spec entry, but size it to what a mistake would cost (see *How much spec* below). If the spec is silent or ambiguous, ask or propose a spec edit before coding.
- **Small steps.** One task = one change a reviewer can hold in their head, fits in one context window, one commit.
- **Simplest thing that works.** No speculative abstractions, no unrequested features, no new dependencies without stating why.
- **Match the codebase.** Follow existing style, naming, and comment density.
- **Verify, don't assume.** A task is done only when the gate below passes, with output shown.
- **Be honest.** Report failures, skipped steps, and uncertainty plainly. Never claim done on unverified work.
- **Solo-dev pace.** Prefer asking one sharp question over guessing on decisions that are expensive to reverse.

## The GSD loop (light)
Two commands do the work; two more are there when you want a step on its own.

1. **Plan** (`/plan`) — turn a spec entry into atomic tasks, each with an acceptance check. Stop for the owner's review.
2. **Run** (`/next [N | all]`) — for each task in turn: implement it, run the gate and its acceptance check, fix until green, check it off, commit. With no argument it runs one task; `N` runs up to N; `all` runs to the end of the current milestone.
3. **Stop** when the run ends or a stop condition below is hit, and report what was committed and what is next.

`/verify` (the gate on its own) and `/ship` (close and commit a task done by hand) are optional single steps.

**A run stops at once, leaving the current task uncommitted, when:**
- the gate is still red after three honest fix attempts;
- the task needs a decision the spec does not settle, or one that is expensive to reverse;
- the task turns out bigger than one commit (split it in PLAN.md, then stop);
- the next step needs the owner: anything in *Boundaries*, a hand check, a real-model run or a key;
- the work would change a different milestone's tasks or the spec's goals.

Rules:
- One task at a time, even in a run: implement, gate, commit, then the next. Never batch several tasks into one commit.
- New ideas go to the Backlog in PLAN.md, not into the current task.
- STATE.md says where we are; update it at the end of a run, not after every task. Dated, non-obvious decisions go to `.gsd/LOG.md`, one or two lines each.

### How much spec
- **Full spec** (an `R-nnn` file with decisions and acceptance criteria): the graph model or storage format, security, privacy or access rules, the public API or MCP tools, anything with a data migration or that is hard to undo.
- **Light spec** (a paragraph in `spec.md` or the milestone heading in PLAN.md, plus acceptance checks on the tasks): everything else, such as a screen, a command, a refactor or a fix.
- When unsure, start light; promote it to a full spec the moment a decision above appears.

## Verification gate
A task is done only when all pass, per task:
- Tests: `npm test`
- Lint: `npm run lint`
- Typecheck: `npm run typecheck`

Run all three with `npm run gate`.

Plus the task's own acceptance check from `.gsd/PLAN.md`. The adapter conformance suite runs inside `npm test`, so every adapter is checked by the gate.

## Git
- Repo initialized; work on feature branches off `main` when a change spans multiple tasks, otherwise commit to `main`.
- One commit per task, conventional commits (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`), referencing the task id, e.g. `feat: add parser (T-003)`.
- Never commit failing gate, secrets, or generated junk. Never force-push or rewrite history without explicit approval.

## Boundaries
- Ask before: adding dependencies, deleting files, changing the spec's goals or non-goals, anything outward-facing (publishing, deploying, sending).
- Never: commit secrets, edit `.env` files, run destructive commands without confirmation.
