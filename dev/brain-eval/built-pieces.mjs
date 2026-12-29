// The built product pieces the brain arm needs (from `dist`), shared by the command and the explorer's replay tab.
// Nothing here reads the environment or creates a model client.
import { checkTextsOrThrow } from '../shared/controls.mjs';

const dist = async (path) => import(`../../dist/${path}`);

export async function loadBuiltPieces() {
  const [app, caci, memory, graph, llm, testing, anthropic, users, controlsFiles, circles, scopes, ledger] = await Promise.all([
    dist('app/index.js'), dist('caci/index.js'), dist('graph_store/adapters/memory/index.js'), dist('graph_store/index.js'), dist('llm/index.js'),
    dist('llm/testing/index.js'), dist('llm/anthropic/index.js'), dist('users/index.js'), dist('service/controls-files.js'),
    dist('circles/index.js'), dist('scopes/index.js'), dist('ledger/index.js'),
  ]);
  const lib = {
    createMemoryAdapter: memory.createMemoryAdapter, createGraph: graph.createGraph, query: graph.query, write: graph.write,
    createUserController: users.createUserController, createMemoryUserStore: users.createMemoryUserStore, createMemorySessionStore: users.createMemorySessionStore,
    createPasswordHasher: users.createPasswordHasher, createLoginThrottle: users.createLoginThrottle, createRegistrationThrottle: users.createRegistrationThrottle,
    createController: app.createController, createItemIdGenerator: app.createItemIdGenerator, createCaciController: caci.createCaciController,
    createLlm: llm.createLlm, createLlmConfig: llm.createLlmConfig, createDemoModelClient: llm.createDemoModelClient, createScriptedModelClient: testing.createScriptedModelClient,
    DEFAULT_TIERS: llm.DEFAULT_TIERS, createAnthropicClient: anthropic.createAnthropicClient, readAnthropicKey: anthropic.readAnthropicKey,
    checkTexts: checkTextsOrThrow(controlsFiles),
    withMonthLinks: app.withMonthLinks,
    // for scenarios with shared brains (R-030)
    createMemoryCircleStore: circles.createMemoryCircleStore, createMemoryEntryStore: circles.createMemoryEntryStore, createCirclePeople: circles.createCirclePeople, newEntryHandle: circles.newEntryHandle,
    // for brains that repeat (R-029)
    createMemoryEditionStore: circles.createMemoryEditionStore, createEditionFiling: circles.createEditionFiling,
    // for showing filing the words of earlier notes (T-455)
    createMemoryLedgerStore: ledger.createMemoryLedgerStore,
    circleGraphId: scopes.circleGraphId, createScopeResolver: scopes.createScopeResolver,
  };
  return { lib, controlsFiles };
}
