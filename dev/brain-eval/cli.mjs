// The brain-eval command with everything it touches passed in, so it is tested without a model, a key, a disk or a clock.
import { createHash } from 'node:crypto';
import { parseArgs, resolveModels, USAGE } from './args.mjs';
import { compareRuns } from './compare.mjs';
import { rescoreRun } from './rescore.mjs';
import { RULES_VERSION } from './score.mjs';
import { narrowTo } from './scenario.mjs';
import { padScenario } from './pad.mjs';
import { seedFacts } from './seed-facts.mjs';
import { formatReport, summarise } from './report.mjs';
import { plannedCalls, runEval } from './runner.mjs';
import { NO_ANSWER } from './brain-arm.mjs';
import { checkSaved, SAVED_KIND, SAVED_VERSION } from './saved-brain.mjs';

/** The status context budgets of --context-chars and --check-chars (B4), as product limits; empty for the product's own. */
export function statusLimitsOf(args) {
  return { ...(args.contextChars === undefined ? {} : { maxTotalChars: args.contextChars }), ...(args.checkChars === undefined ? {} : { maxCheckChars: args.checkChars }) };
}

export const hashOf = (scenario) => createHash('sha256').update(JSON.stringify(scenario)).digest('hex').slice(0, 16);
/** What a saved brain depends on (R-027 D22): the scenario's id and notes, so adding or changing a question, or what a note expects or settles (R-031), keeps its saved brains usable. */
export const notesHashOf = (scenario) => hashOf({ id: scenario.id, notes: scenario.notes.map((note) => ({ ...note, expect: undefined, closes: undefined })), ...(scenario.brains === undefined ? {} : { brains: scenario.brains }) });

/**
 * @param io.argv  arguments after the command
 * @param io.env   the environment (only ANTHROPIC_API_KEY is read, and never printed or saved)
 * @param io.lib   the product pieces (see `runBrainArm`) plus `createAnthropicClient`, `readAnthropicKey`, `DEFAULT_TIERS`, `createDemoModelClient`
 * @param io.defaultControls  the shipped controls, used when `--controls` is not given
 * @param io.defaultScenarios folder used when `--scenarios` is not given
 * @param io.loadControls async (dir) => `{ ok: true, value }` or `{ ok: false, problems }`
 * @param io.loadScenarios async (dir) => `{ ok: true, scenarios }` or `{ ok: false, problems }`
 * @param io.readJson async (path) => a saved result (for --compare)
 * @param io.save  async (dir, name, json) => path
 * @returns the exit code
 */
export async function main(io) {
  const { lib, stdout, stderr, now = Date.now } = io;
  const parsed = parseArgs(io.argv);
  if (!parsed.ok) {
    stderr(`${parsed.message}\n`);
    return 2;
  }
  const args = parsed.value;
  if (args.help) {
    stdout(`${USAGE}\n`);
    return 0;
  }

  if (args.compare !== undefined) {
    const runs = [];
    for (const file of args.compare) {
      try {
        runs.push(await io.readJson(file));
      } catch (error) {
        stderr(`Could not read ${file}: ${error.message}\n`);
        return 2;
      }
    }
    const compared = compareRuns(runs[0], runs[1], { force: args.force });
    if (!compared.ok) {
      stderr(`${compared.message}\n`);
      return 2;
    }
    stdout(`${compared.text}\n`);
    return 0;
  }

  const loaded = await io.loadScenarios(args.scenarios ?? io.defaultScenarios);
  if (!loaded.ok) {
    stderr(`The scenarios have problems:\n${loaded.problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 2;
  }
  if (args.as !== undefined) {
    loaded.scenarios = loaded.scenarios.map((s) => narrowTo(s, args.as)).filter((s) => s !== undefined);
    if (loaded.scenarios.length === 0) {
      stderr(`No scenario has a question asked by ${args.as.join(' or ')} (--as needs scenarios with brains).\n`);
      return 2;
    }
  }
  if (args.rescore !== undefined) {
    let saved;
    try {
      saved = await io.readJson(args.rescore);
    } catch (error) {
      stderr(`Could not read ${args.rescore}: ${error.message}\n`);
      return 2;
    }
    const describe = (s) => ({ id: s.id, hash: hashOf(s), notes: s.notes.length, questions: s.questions.map((q) => ({ id: q.id, kind: q.kind })) });
    const rescored = rescoreRun(saved, loaded.scenarios, describe, { force: args.force });
    if (!rescored.ok) {
      stderr(`${rescored.message}\n`);
      return 2;
    }
    const run = rescored.value;
    stdout(`Re-scored with rules version ${run.rescored.rulesVersion} (was ${run.rescored.previousRulesVersion}); ${run.rescored.changedVerdicts} verdicts changed.\n\n${formatReport({ results: run.results, filing: run.filing ?? [], meta: { mode: run.mode, repeat: run.repeat, aborted: run.aborted === true, controls: run.controls ?? 'the shipped controls/ folder', fileWith: run.fileWith, seed: run.seed, replace: run.replace } })}\n`);
    const base = args.rescore.split(/[\\/]/).pop().replace(/\.json$/, '');
    try {
      const path = await io.save(args.out, `${base}-rescored.json`, run);
      stdout(`\nSaved: ${path}\n`);
    } catch (error) {
      stderr(`Could not save the results: ${error.message}\n`);
    }
    return 0;
  }
  let scenarios = loaded.scenarios;
  if (args.only !== undefined) {
    const known = new Set(scenarios.map((s) => s.id));
    const missing = args.only.filter((id) => !known.has(id));
    if (missing.length > 0) {
      stderr(`No such scenario: ${missing.join(', ')}. Scenarios: ${[...known].join(', ')}\n`);
      return 2;
    }
    scenarios = scenarios.filter((s) => args.only.includes(s.id));
  }

  // a scenario with shared brains runs in the brain arm only, without filler or seeded facts; in a wider run it is left out of the rest
  const withBrains = scenarios.filter((s) => s.brains !== undefined).map((s) => s.id);
  if (withBrains.length > 0 && !args.arms.includes('brain')) {
    stderr(`${withBrains.join(', ')}: a scenario with shared brains runs in the brain arm only, so this run has nothing to do with it. Add --arms brain.\n`);
    if (withBrains.length === scenarios.length) return 2;
  } else if (withBrains.length > 0 && (args.arms.includes('replay') || [...args.pad, ...args.seedFacts].some((n) => n > 0))) {
    stdout(`Note: ${withBrains.join(', ')} ${withBrains.length === 1 ? 'has' : 'have'} shared brains, so they run in the brain arm only, with no filler and no seeded facts.\n`);
  }

  let controls = io.defaultControls;
  if (args.controls !== undefined) {
    const result = await io.loadControls(args.controls);
    if (!result.ok) {
      stderr(`The controls in ${args.controls} are not valid:\n${result.problems.map((p) => `  - ${p}`).join('\n')}\n`);
      return 2;
    }
    controls = result.value;
  }
  const controlsLabel = args.controls ?? 'the shipped controls/ folder';

  for (const scenario of scenarios.filter((s) => s.brains === undefined)) {
    for (const pad of args.pad) {
      try {
        padScenario(scenario, pad, args.seed);
      } catch (error) {
        stderr(`Cannot pad ${scenario.id} with ${pad} notes: ${error.message}\n`);
        return 2;
      }
    }
    for (const size of args.seedFacts) {
      try {
        seedFacts(scenario, size, args.seed);
      } catch (error) {
        stderr(`Cannot seed ${scenario.id} with ${size} facts: ${error.message}\n`);
        return 2;
      }
    }
  }

  let saved;
  if (args.fromBrain !== undefined) {
    try {
      saved = await io.readJson(args.fromBrain);
    } catch (error) {
      stderr(`Could not read ${args.fromBrain}: ${error.message}\n`);
      return 2;
    }
    const fits = checkSaved(saved, { scenarios, pads: args.pad, seedSizes: args.seedFacts, seed: args.seed, describe: (s) => ({ id: s.id, hash: notesHashOf(s) }) });
    if (!fits.ok) {
      stderr(`${fits.message}\n`);
      return 2;
    }
  }

  const [fileWith] = resolveModels([args.fileWith], lib.DEFAULT_TIERS);
  const answerWith = args.answerWith.includes('none') ? [NO_ANSWER] : resolveModels(args.answerWith, lib.DEFAULT_TIERS);
  const resolved = Object.fromEntries([fileWith, ...answerWith].map((m) => [m.label, m.none ? 'no model' : m.choice.tier ? lib.DEFAULT_TIERS[m.choice.tier] : m.choice.model]));
  const plan = plannedCalls({ scenarios, arms: args.arms, answerWith: answerWith.filter((m) => !m.none), repeat: args.repeat, pads: args.pad, seedSizes: args.seedFacts, fromSaved: saved !== undefined });
  const mode = args.demo ? 'demo' : 'real';

  let makeClient;
  if (args.demo) {
    makeClient = () => lib.createDemoModelClient();
  } else {
    const key = lib.readAnthropicKey(io.env);
    if (!key.ok) {
      stderr(`A real run needs a key: ${key.error.message}. Use --demo to check the plumbing without one.\n`);
      return 1;
    }
    if (!args.yes) {
      stdout(
        [
          `Controls: ${controlsLabel}`,
          `Scenarios: ${scenarios.length} (${scenarios.reduce((n, s) => n + s.notes.length, 0)} notes, ${scenarios.reduce((n, s) => n + s.questions.length, 0)} questions)`,
          ...(args.pad.some((n) => n > 0) ? [`Filler: ${args.pad.join(', ')} notes per scenario (seed ${args.seed}); the scenarios run once for each.`] : []),
          ...(args.contextChars !== undefined || args.checkChars !== undefined ? [`Context budgets: ${args.contextChars ?? 'the product\'s'} characters for a question, ${args.checkChars ?? 'the product\'s'} for a check.`] : []),
          ...(args.seedFacts.some((n) => n > 0) ? [`Seeded facts: ${args.seedFacts.join(', ')} per brain (seed ${args.seed}), written without a model; the brain arm runs once for each size${args.arms.includes('replay') ? ', the replay arm at size 0 only' : ''}.`] : []),
          ...(saved !== undefined ? [`Brains: rebuilt from ${args.fromBrain} (filed ${saved.savedAt ?? 'at an unknown time'} with ${saved.fileWith ?? 'an unknown model'}); nothing is filed.`] : []),
          ...(args.saveBrain !== undefined ? [`The filed brains will be saved to ${args.saveBrain}.`] : []),
          ...(args.arms.includes('brain') && saved === undefined ? [args.noReplace ? 'Filing: every note is added, none replaces an older one (--no-replace).' : 'Filing: a note that changes an older one may replace it, as the product does.'] : []),
          ...(args.as === undefined ? [] : [`Only what ${args.as.join(', ')} ask, and only the brains they are in.`]),
          `Arms: ${args.arms.join(', ')}; each question asked ${args.repeat} time${args.repeat === 1 ? '' : 's'} of each answering model.`,
          `Planned: about ${plan.total} real calls (${plan.filing} filing, ${plan.brain} brain answers, ${plan.replay} replay answers).`,
          ...(args.arms.includes('brain') ? [`  files with ${fileWith.label} = ${resolved[fileWith.label]}`] : []),
          ...answerWith.map((m) => (m.none ? '  no answering model: each context is built and scored for retrieval, and no question is asked' : `  answers with ${m.label} = ${resolved[m.label]}`)),
          'This sends every note and question in the scenarios to Anthropic and costs money. Use invented text only.',
          'Nothing was sent. Add --yes to run it.',
          '',
        ].join('\n'),
      );
      return 0;
    }
    const client = lib.createAnthropicClient({ apiKey: key.value });
    makeClient = () => client;
  }

  stderr(`Running about ${plan.total} ${mode} call${plan.total === 1 ? '' : 's'}…\n`);
  const startedAt = now();
  const { results, filing, aborted, brains } = await runEval({
    lib, controls, scenarios, arms: args.arms, fileWith, answerWith, repeat: args.repeat, order: args.order, windowTokens: args.window, pads: args.pad, seedSizes: args.seedFacts, seed: args.seed, replace: !args.noReplace, makeClient, signal: io.signal, statusLimits: statusLimitsOf(args),
    record: args.saveBrain !== undefined, ...(saved === undefined ? {} : { saved }),
    onResult: (r, n) => stderr(`[${n}] ${r.arm} ${r.model} · ${r.scenario}/${r.question}${r.run > 1 ? ` #${r.run}` : ''}: ${r.pass ? 'pass' : 'FAIL'}\n`),
  });

  const meta = { mode, repeat: args.repeat, aborted, controls: controlsLabel, fileWith: fileWith.label, seed: args.seed, replace: !args.noReplace, contextChars: args.contextChars ?? null, checkChars: args.checkChars ?? null };
  stdout(`\n${formatReport({ results, filing, meta })}\n`);

  const stamp = new Date(startedAt).toISOString().replace(/[:.]/g, '-');
  const json = {
    kind: 'brain-eval', rulesVersion: RULES_VERSION, startedAt: new Date(startedAt).toISOString(), mode, controls: args.controls ?? null, repeat: args.repeat, arms: args.arms, ...(args.as === undefined ? {} : { as: args.as }), order: args.order, windowTokens: args.window, pads: args.pad, seedFacts: args.seedFacts, seed: args.seed, replace: !args.noReplace, contextChars: args.contextChars ?? null, checkChars: args.checkChars ?? null,
    fileWith: fileWith.label, answerWith: answerWith.map((m) => m.label), models: resolved, aborted,
    scenarios: scenarios.map((s) => ({ id: s.id, hash: hashOf(s), notes: s.notes.length, questions: s.questions.map((q) => ({ id: q.id, kind: q.kind })) })),
    summary: summarise(results), filing, results,
  };
  try {
    const path = await io.save(args.out, `${stamp}-${mode}.json`, json);
    stdout(`\nSaved: ${path}\n`);
  } catch (error) {
    stderr(`Could not save the results: ${error.message}\n`);
  }
  if (args.saveBrain !== undefined) {
    const byId = new Map(scenarios.map((s) => [s.id, s]));
    const file = {
      kind: SAVED_KIND, version: SAVED_VERSION, savedAt: new Date(startedAt).toISOString(), mode, seed: args.seed, replace: !args.noReplace, controls: args.controls ?? null, fileWith: fileWith.label, fileModel: resolved[fileWith.label], aborted,
      entries: brains.map((b) => ({ ...b, hash: notesHashOf(byId.get(b.scenario)) })),
    };
    const cut = Math.max(args.saveBrain.lastIndexOf('/'), args.saveBrain.lastIndexOf('\\'));
    try {
      const path = await io.save(cut === -1 ? '.' : args.saveBrain.slice(0, cut) || '/', args.saveBrain.slice(cut + 1), file);
      stdout(`Saved the filed brains: ${path}${aborted ? ' (the run stopped early, so only the brains it finished are in it)' : ''}\n`);
    } catch (error) {
      stderr(`Could not save the brains: ${error.message}\n`);
    }
  }
  return 0;
}
