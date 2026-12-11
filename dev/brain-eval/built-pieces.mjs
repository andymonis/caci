// The built product pieces the brain arm needs (from `dist`), shared by the command and the explorer's replay tab.
// Nothing here reads the environment or creates a model client.
import { checkTextsOrThrow } from '../shared/controls.mjs';

const dist = async (path) => import(`../../dist/${path}`);

export async function loadBuiltPieces() {
  const [app, caci, memory, graph, llm, testing, anthropic, users, controlsFiles] = await Promise.all([
    dist('app/index.js'), dist('caci/index.js'), dist('graph_store/adapters/memory/index.js'), dist('graph_store/index.js'), dist('llm/index.js'),
    dist('llm/testing/index.js'), dist('llm/anthropic/index.js'), dist('users/index.js'), dist('service/controls-files.js'),
  ]);
  const lib = {
    createMemoryAdapter: memory.createMemoryAdapter, query: graph.query, write: graph.write,
    createUserController: users.createUserController, createMemoryUserStore: users.createMemoryUserStore, createMemorySessionStore: users.createMemorySessionStore,
    createPasswordHasher: users.createPasswordHasher, createLoginThrottle: users.createLoginThrottle, createRegistrationThrottle: users.createRegistrationThrottle,
    createController: app.createController, createItemIdGenerator: app.createItemIdGenerator, createCaciController: caci.createCaciController,
    createLlm: llm.createLlm, createLlmConfig: llm.createLlmConfig, createDemoModelClient: llm.createDemoModelClient, createScriptedModelClient: testing.createScriptedModelClient,
    DEFAULT_TIERS: llm.DEFAULT_TIERS, createAnthropicClient: anthropic.createAnthropicClient, readAnthropicKey: anthropic.readAnthropicKey,
    checkTexts: checkTextsOrThrow(controlsFiles),
    withMonthLinks: app.withMonthLinks,
  };
  return { lib, controlsFiles };
}
