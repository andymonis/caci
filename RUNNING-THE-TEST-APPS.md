# Running the test applications

A short guide to the things you can start on your own machine. Everything here is for development and testing:
nothing is published, and the tools in `dev/` refuse to run in production.

You need **Node 22.13 or later** and, once, `npm install` in the project folder. Each command below builds the
project first, so you do not need to build by hand.

## 1. The CaCi web app (the real thing, on your laptop)

```
npm run serve
```

Open the address it prints (usually `http://127.0.0.1:8080/`). **Register yourself first**: the first account
becomes the administrator. Notes are filed by the free **demo model**, so nothing leaves your machine.

- Your data is in `./data/` (`graphs.db`, `users.db`). Delete that folder to start again from nothing.
- Another port or folder: `CACI_PORT=9090 CACI_DATA_DIR=/tmp/caci-test npm run serve`
- Stop with Ctrl+C.

**With the real model (Anthropic).** Put your key in the file `set-key.sh` uses, then:

```
npm run live
```

Everything you type is then sent to Anthropic and costs a little money. Do not use other people's data.

## 2. The graph explorer (see the graph being built)

```
npm run dev:explorer
```

Open the address it prints. Pick a scenario, watch nodes and links appear, try the Query panel, or use
**Capture a note** to propose, preview and approve a filing. Add `-- --db ./data/explorer.db` to keep the data
between runs.

## 3. The LLM lab (see exactly what is sent to the model)

```
npm run dev:lab
```

Pick a scenario (the free scripted model) and press Run. You see the three parts of each message (the request,
the context, the controls), the raw reply, what the guard said and the tokens. **Compare** runs one note on several
models. A real call happens only if a key is found **and** you tick the "real model" switch.

To try changed instructions or limits without deploying them:

```
cp -r controls /tmp/candidate        # edit the files in /tmp/candidate
npm run dev:lab -- --controls /tmp/candidate
```

## 4. The evaluation (is the model any good at this?)

```
npm run eval -- --scripted                          # checks the tool itself: free, nothing sent
npm run eval -- --capability status --scripted      # the same for status updates
npm run eval -- --models fast,balanced,deep         # shows the plan for a real run and sends nothing
npm run eval -- --models fast,balanced,deep --yes   # the real run: costs money, sends the sample notes to Anthropic
```

A real run needs `ANTHROPIC_API_KEY` in the environment (`source ./set-key.sh` first). Results are saved in
`eval-results/`. Add `--repeat 3` for steadier numbers, and `--controls /tmp/candidate` to run the same set against
changed instructions (compare the two reports). More options: `npm run eval -- --help`.

## 5. The brain evaluation (does the brain beat replaying the text?)

```
npm run brain-eval -- --demo                        # free: checks the plumbing with a stand-in model
npm run brain-eval                                  # shows the plan for a real run and sends nothing
npm run brain-eval -- --yes                         # the real run: costs money, sends the invented scenarios to Anthropic
npm run brain-eval -- --yes --pad 0,100,300         # also with filler notes, to test volume
npm run brain-eval -- --compare before.json after.json   # what changed between two saved runs
```

It files invented dated notes into the brain and asks questions (such as "what tablets does Mum take?" after a dose changed), then asks the same questions with all the notes shown as plain text, and scores both by rules. Needs `ANTHROPIC_API_KEY` for a real run. Results are saved in `brain-eval-results/`. The scenarios are in `dev/brain-eval/scenarios/` (read `REVIEW.md` there first). Only invented text goes in a scenario.

## 6. The automated tests

```
npm test            # all the tests
npm run gate        # the full check: types, lint, tests and the public API report
```

Run `npm run gate` before every commit.

## 7. Other tools

| Command | What it does |
|---|---|
| `npm run llm:try` | Sends one sample note to the real API (needs a key; costs a little) |
| `npm run bench:sqlite` | Times the database at 10,000 items (add `-- --size smoke` for a quick one) |
| `npm run users -- recover-admin <username>` | Sets a new password for a locked-out administrator (reads it from the terminal) |
| `npm run backup -- --dest ./backups` | Takes a snapshot of the data |
| `npm run restore -- <snapshot folder> --yes` | Puts a snapshot back (stop the service first) |

## 8. The time tool (see what happens next week, or next year)

```
npm run dev:time
```

It starts the real web app on a clock you can move, and prints two addresses: **the app** (`http://localhost:8090/`)
and **the page that moves its time** (`http://127.0.0.1:4319/`): a day, a week, a month or a year on, or to a date.
Register in the app first: it has its own accounts and its own data, in `./data-time/`, never your `./data/`. It uses
the free demo model, so nothing leaves your machine.

- **After a move, ask again** in the app (press Pulse, or type `/events`): what is on its screen stays as it was.
- **Time only goes forward.** To go back, stop it and start with a fresh folder: `npm run dev:time -- --data ./data-time-2`.
- **Stop it and start it again** and it goes on from the time you reached. The daily clean-ups (old change log entries,
  usage records) run only then, not when you move the time.
- A jump of a year or more signs you out: sign in again.
- `TIME_APP_PORT` and `TIME_CONTROL_PORT` change the ports.

**Checking a circle that repeats every year, by hand:**

1. Start with a fresh folder, register, and at `/admin` make a circle that repeats **every year**: the first edition is
   this year's or next year's, with a date a few months ahead.
2. In the app, open the circle and send `Please pay £25 to enter.` The preview says it is about that edition. Approve it.
3. Move the time to 14 days after the date. Send `Rider1 has brought a mat.`: the preview still gives that edition. Discard it.
4. Move a day on and send it again: the preview now gives **the next year's**, and offers to start it. Discard it, and look
   at the circle's page in `/admin`: the new edition is **not** there.
5. Send `Please pay £30 to enter.`, give the new edition its date and approve it. It is there now, and `/payments` lists
   both requests, each with its own year's words.

## Good to know

- **Demo model vs real model.** The demo model is free and deterministic but is not a classifier; use it to try the
  flow. Only the real model tells you about quality.
- **Keys.** Never type a key on a command line. `set-key.sh` is `source`d, not run: `source ./set-key.sh`.
- **Starting again.** `./data/` holds the web app's data; the time tool keeps its own in `./data-time/`; the explorer and lab keep theirs in memory unless told otherwise.
- **Something odd after pulling changes?** Run `npm install`, then try again.
- **The Raspberry Pi** has its own instructions in the README ("Running on a Raspberry Pi").
