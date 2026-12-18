// Runs the chosen arms over the chosen scenarios, one scenario at a time.
import { runBrainArm } from './brain-arm.mjs';
import { padScenario } from './pad.mjs';
import { runReplayArm } from './replay-arm.mjs';
import { runSharedArm } from './shared-arm.mjs';
import { seedFacts } from './seed-facts.mjs';
import { savedEntry } from './saved-brain.mjs';

/**
 * The number of model calls a run makes at least (a repair or a refused filing can add or remove a few). Seeded facts
 * (R-027 D21) cost no call, but every seed size files and asks the scenarios again; the replay arm runs at seed size 0 only.
 */
export function plannedCalls({ scenarios, arms, answerWith, repeat, pads = [0], seedSizes = [0], fromSaved = false }) {
  // a scenario with shared brains runs in the brain arm only, with no filler and no seeded facts
  const solo = scenarios.filter((s) => s.brains === undefined);
  const shared = pads.includes(0) && seedSizes.includes(0) ? scenarios.filter((s) => s.brains !== undefined) : [];
  const notesOf = (list) => list.reduce((n, s) => n + s.notes.length, 0);
  const asked = (list) => list.reduce((n, s) => n + s.questions.length, 0) * answerWith.length * repeat;
  const filing = arms.includes('brain') && !fromSaved ? seedSizes.length * pads.reduce((n, pad) => n + notesOf(solo) + (pad > 0 ? pad * solo.length : 0), 0) + notesOf(shared) : 0;
  const brain = arms.includes('brain') ? asked(solo) * pads.length * seedSizes.length + asked(shared) : 0;
  const replay = arms.includes('replay') && seedSizes.includes(0) ? asked(solo) * pads.length : 0;
  return { filing, brain, replay, total: filing + brain + replay };
}

export async function runEval({ lib, controls, scenarios, arms, fileWith, answerWith, repeat, order, windowTokens, makeClient, signal, onResult, pads = [0], seedSizes = [0], seed = 1, replace = true, record = false, saved, statusLimits }) {
  const results = [];
  const filing = [];
  const brains = [];
  const stopped = () => signal?.aborted === true;
  for (const pad of pads) {
    for (const size of seedSizes) {
      const collect = (r) => {
        results.push({ ...r, pad, seedFacts: size });
        onResult?.(results.at(-1), results.length);
      };
      for (const original of scenarios) {
        // a scenario with shared brains runs in the brain arm only, with no filler and no seeded facts: elsewhere it is left out
        if (original.brains !== undefined && (pad > 0 || size > 0)) continue;
        const scenario = padScenario(original, pad, seed);
        if (arms.includes('brain')) {
          const entry = saved === undefined ? undefined : savedEntry(saved, original.id, pad, size);
          if (saved !== undefined && entry === undefined) throw new Error(`no saved brain for ${original.id} (filler ${pad}, seeded ${size})`);
          const r = scenario.brains !== undefined ? await runSharedArm({ lib, controls, scenario, fileWith, answerWith, makeClient, repeat, replace, record, statusLimits, ...(entry === undefined ? {} : { saved: entry }), signal, onResult: collect }) : await runBrainArm({ lib, controls, scenario, fileWith, answerWith, makeClient, repeat, replace, seedFacts: entry === undefined ? seedFacts(scenario, size, seed) : [], record, statusLimits, ...(entry === undefined ? {} : { saved: entry }), signal, onResult: collect });
          filing.push(...r.filing.map((f) => ({ scenario: scenario.id, pad, seedFacts: size, ...f })));
          if (record && !r.aborted) brains.push({ scenario: original.id, pad, seedFacts: size, filing: r.filing, steps: r.steps });
        }
        if (arms.includes('replay') && size === 0 && original.brains === undefined) await runReplayArm({ lib, controls, scenario, answerWith, makeClient, repeat, order, windowTokens, signal, onResult: collect });
      }
    }
  }
  return { results, filing, aborted: stopped(), ...(record ? { brains } : {}) };
}
