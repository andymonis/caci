// A scenario run through the brain arm that keeps a running commentary (the events of `runBrainArm`), so a person can step
// through it: the graph after each note, where each fact a question needs stands, and what each answer was given.
import { runBrainArm } from './brain-arm.mjs';

const FAST = { label: 'fast', choice: { tier: 'fast' } };

/**
 * @param {object} p
 * @param {object} p.lib the library pieces (see `runBrainArm`)
 * @param {object} p.controls the LLM controls
 * @param {object} p.scenario a validated scenario
 * @param {boolean} p.replace whether a note that changes an older one replaces it, as the product does
 * @param {(who:object)=>object} p.makeClient supplies the model clients (a free demo one, or a real one the caller chose)
 * @param {AbortSignal} [p.signal]
 * @returns {Promise<{scenario:string, replace:boolean, events:object[], aborted:boolean}>}
 */
export async function runReplay({ lib, controls, scenario, replace, makeClient, signal }) {
  const events = [];
  const { aborted } = await runBrainArm({ lib, controls, scenario, fileWith: FAST, answerWith: [FAST], makeClient, replace, signal, onEvent: (event) => events.push(event) });
  return { scenario: scenario.id, replace, events, aborted };
}
