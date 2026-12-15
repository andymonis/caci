import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The graph store, the LLM component and the application are separate components. The graph store
// knows nothing about the other two; the LLM component knows nothing about the application; the
// application reaches the other two only through their public entry points; and no capability
// depends on another, so adding one never changes an existing one.

const srcRoot = dirname(fileURLToPath(import.meta.url));

/** Every module specifier a source file imports from or re-exports from, including dynamic imports. */
export function importsOf(source: string): string[] {
  const found = [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1] as string);
  return found.filter((specifier) => specifier.startsWith('.'));
}

const stripExtension = (path: string): string => path.replace(/\.(?:ts|js|mjs)$/, '');

/** The files that put the capabilities together; they are the only ones outside `capabilities/` allowed to import them. */
const ASSEMBLY: readonly string[] = Object.freeze(['llm/index.ts', 'llm/create-llm.ts']);

/**
 * The public entry points the application may import. Its tests (and test utilities) may also use
 * the memory and SQLite adapters and the scripted model client, which is how they get a store and a model.
 */
const APP_MAY_USE: readonly string[] = Object.freeze(['graph_store/index']);
const APP_TEST_MAY_USE: readonly string[] = Object.freeze(['graph_store/index', 'graph_store/adapters/memory/index', 'graph_store/adapters/sqlite/index']);
const APP_LLM: readonly string[] = Object.freeze(['llm/index']);
const APP_TEST_LLM: readonly string[] = Object.freeze(['llm/index', 'llm/testing/index', 'llm/testing/shipped-controls.test-util']);

/** Describes every dependency that breaks the rules. `files` maps a path under src (like `llm/x.ts`) to its source. */
export function violations(files: Record<string, string>): string[] {
  const problems: string[] = [];
  for (const [file, source] of Object.entries(files)) {
    for (const specifier of importsOf(source)) {
      const target = stripExtension(relative('/', resolve('/', dirname(file), specifier)));
      if (file.startsWith('graph_store/') && (target === 'llm' || target.startsWith('llm/'))) {
        problems.push(`${file} imports ${specifier}: the graph store must not depend on the LLM component`);
      }
      if (file.startsWith('graph_store/') && (target === 'app' || target.startsWith('app/'))) {
        problems.push(`${file} imports ${specifier}: the graph store must not depend on the application`);
      }
      const appTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('app/') && target.startsWith('graph_store/') && !(appTest ? APP_TEST_MAY_USE : APP_MAY_USE).includes(target)) {
        problems.push(`${file} imports ${specifier}: the application may use the graph store only through its public entry points (${(appTest ? APP_TEST_MAY_USE : APP_MAY_USE).join(', ')})`);
      }
      if (file.startsWith('app/') && target.startsWith('llm/') && !(appTest ? APP_TEST_LLM : APP_LLM).includes(target)) {
        problems.push(`${file} imports ${specifier}: the application may use the LLM component only through its public entry points (${(appTest ? APP_TEST_LLM : APP_LLM).join(', ')})`);
      }
      if (file.startsWith('llm/') && target.startsWith('graph_store/') && target !== 'graph_store/index') {
        problems.push(`${file} imports ${specifier}: the LLM component may use the graph store only through graph_store/index`);
      }
      if (file.startsWith('llm/') && (target === 'app' || target.startsWith('app/'))) {
        problems.push(`${file} imports ${specifier}: the LLM component must not depend on the application`);
      }
      const usersTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('users/') && target.startsWith('graph_store/') && target !== 'graph_store/index' && !(usersTest && (target === 'graph_store/adapters/memory/index' || target === 'graph_store/adapters/sqlite/index'))) {
        problems.push(`${file} imports ${specifier}: the users component may use the graph store only through graph_store/index (its tests may also use the memory and SQLite adapters)`);
      }
      if (file.startsWith('users/') && /^(?:llm|app|api)(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: the users component must not depend on the LLM component, the application or the API`);
      }
      if (/^(?:graph_store|llm|app|sqlite)\//.test(file) && /^users(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: only the API may depend on the users component`);
      }
      if (file.startsWith('service/') && /^(?:llm|app|sqlite)(?:\/|$)/.test(target) && !['llm/index', 'llm/anthropic/index', 'app/index', 'sqlite/snapshot'].includes(target)) {
        problems.push(`${file} imports ${specifier}: the service may use the LLM component only through llm/index and llm/anthropic/index, the application only through app/index, and of the SQLite wrapper only its snapshot module`);
      }
      if (file.startsWith('service/') && target.startsWith('caci/') && target !== 'caci/index') {
        problems.push(`${file} imports ${specifier}: the service may use the CaCi controller only through caci/index`);
      }
      if (file.startsWith('service/') && target.startsWith('graph_store/') && !/^graph_store\/(?:index|adapters\/sqlite\/index)$/.test(target)) {
        problems.push(`${file} imports ${specifier}: the service may use the graph store only through graph_store/index and its SQLite adapter's entry point`);
      }
      if (file.startsWith('service/') && target.startsWith('users/') && !/^users\/(?:index|sqlite\/index)$/.test(target)) {
        problems.push(`${file} imports ${specifier}: the service may use the users component only through users/index and users/sqlite/index`);
      }
      if (file.startsWith('service/') && target.startsWith('api/') && target !== 'api/index') {
        problems.push(`${file} imports ${specifier}: the service may use the API only through api/index`);
      }
      if (/^(?:graph_store|llm|app|sqlite|users|circles|sharing|scopes|ledger|agent|api|usage)\//.test(file) && /^service(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: nothing may depend on the service`);
      }
      const circlesTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('circles/') && /^(?:llm|app|api|service|caci)(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: the circles component must not depend on the LLM component, the application, the CaCi controller, the API or the service`);
      }
      if (file.startsWith('circles/') && target.startsWith('graph_store/') && !(circlesTest && /^graph_store\/(?:index|adapters\/memory\/index)$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the circles component must not use the graph store (only its tests may, to build a user controller)`);
      }
      const circlesSqlite = file.startsWith('circles/sqlite/');
      if (file.startsWith('circles/') && target.startsWith('users/') && !/^users\/index$/.test(target) && !(circlesTest && /^users\/(?:sqlite\/index|testing\/index)$/.test(target)) && !(circlesSqlite && target === 'users/sqlite/index')) {
        problems.push(`${file} imports ${specifier}: the circles component may use the users component only through users/index (its SQLite store and its tests may also use users/sqlite/index, which owns the user database's schema)`);
      }
      if (/^(?:graph_store|llm|app|sqlite|users|caci)\//.test(file) && /^circles(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: only the API and the service may depend on the circles component`);
      }
      if (file.startsWith('service/') && target.startsWith('circles/') && !/^circles\/(?:index|sqlite\/index)$/.test(target)) {
        problems.push(`${file} imports ${specifier}: the service may use the circles component only through circles/index and circles/sqlite/index`);
      }
      const caciTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('caci/') && /^(?:sqlite|api|service)(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: the CaCi controller must not depend on the SQLite wrapper, the API or the service`);
      }
      if (file.startsWith('caci/') && /^(?:graph_store|llm|app|users)\//.test(target) && !/^(?:graph_store|llm|app|users)\/index$/.test(target) && !(caciTest && target === 'graph_store/adapters/memory/index')) {
        problems.push(`${file} imports ${specifier}: the CaCi controller may use other components only through their index (its tests may also use the memory adapter)`);
      }
      if (/^(?:graph_store|llm|app|sqlite|users)\//.test(file) && /^caci(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: only the API and the service may depend on the CaCi controller`);
      }
      const apiTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('api/') && /^(?:llm|app)(?:\/|$)/.test(target) && !(apiTest && /^(?:llm|app)\/index$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the API must not depend on the LLM component or the application (its tests may use their indexes to build a stand-in service)`);
      }
      if (file.startsWith('api/') && /^sqlite(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: the API must not depend on the SQLite wrapper`);
      }
      if (file.startsWith('api/') && target.startsWith('caci/') && target !== 'caci/index') {
        problems.push(`${file} imports ${specifier}: the API may use the CaCi controller only through caci/index`);
      }
      if (file.startsWith('api/') && target.startsWith('graph_store/') && target !== 'graph_store/index' && !(apiTest && /^graph_store\/adapters\/(?:memory|sqlite)\/index$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the API may use the graph store only through graph_store/index (its tests may also use the adapters)`);
      }
      if (file.startsWith('api/') && target.startsWith('users/') && !/^users\/index$/.test(target) && !(apiTest && /^users\/(?:sqlite\/index|testing\/index)$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the API may use the users component only through users/index (its tests may also use the SQLite store)`);
      }
      if (file.startsWith('api/') && target.startsWith('circles/') && !/^circles\/index$/.test(target) && !(apiTest && /^circles\/(?:sqlite\/index|testing\/index)$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the API may use the circles component only through circles/index (its tests may also use the SQLite store)`);
      }
      const sharingTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('sharing/') && /^(?:llm|app|caci|api|service|sqlite)(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: the sharing component must not depend on the LLM component, the application, the CaCi controller, the API, the service or the SQLite wrapper`);
      }
      if (file.startsWith('sharing/') && /^(?:users|circles|graph_store)\//.test(target) && !/^(?:users|circles|graph_store)\/index$/.test(target) && !(sharingTest && /^(?:graph_store\/adapters\/memory|circles\/sqlite|users\/sqlite)\/index$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the sharing component may use the users, circles and graph store components only through their indexes (its tests may also use the memory adapter and the SQLite stores)`);
      }
      if (/^(?:graph_store|llm|app|sqlite|users|circles|caci)\//.test(file) && /^sharing(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: only the API and the service may depend on the sharing component`);
      }
      if ((file.startsWith('api/') || file.startsWith('service/')) && target.startsWith('sharing/') && target !== 'sharing/index') {
        problems.push(`${file} imports ${specifier}: the API and the service may use the sharing component only through sharing/index`);
      }
      const scopesTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('scopes/') && /^(?:llm|caci|api|service|sqlite|sharing)(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: the scopes component must not depend on the LLM component, the CaCi controller, the API, the service, the SQLite wrapper or the sharing component`);
      }
      if (file.startsWith('scopes/') && /^(?:users|circles|graph_store|app)\//.test(target) && !/^(?:users|circles|graph_store|app)\/index$/.test(target) && !(scopesTest && /^(?:graph_store\/adapters\/(?:memory|sqlite)|graph_store\/testing|circles\/sqlite|users\/sqlite)\/index$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the scopes component may use the users, circles, graph store and application components only through their indexes (its tests may also use the adapters, their conformance suite and the SQLite stores)`);
      }
      if (/^(?:graph_store|llm|app|sqlite|users|circles|sharing|api)\//.test(file) && /^scopes(?:\/|$)/.test(target) && !(file.startsWith('api/') && apiTest && target === 'scopes/index')) {
        problems.push(`${file} imports ${specifier}: only the CaCi controller and the service may depend on the scopes component (API tests may use its index to build a stand-in service)`);
      }
      if ((file.startsWith('caci/') || file.startsWith('service/')) && target.startsWith('scopes/') && target !== 'scopes/index') {
        problems.push(`${file} imports ${specifier}: the CaCi controller and the service may use the scopes component only through scopes/index`);
      }
      const ledgerTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('ledger/') && /^(?:graph_store|llm|app|api|service|caci|circles|sharing|scopes)(?:\/|$)/.test(target) && !(ledgerTest && /^(?:graph_store\/adapters\/sqlite|circles\/sqlite)\/index$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the ledger component must not depend on any other component but the users component`);
      }
      if (file.startsWith('ledger/') && target.startsWith('users/') && target !== 'users/index' && !((file.startsWith('ledger/sqlite/') || ledgerTest) && target === 'users/sqlite/index') && !(ledgerTest && target === 'users/sqlite/schema')) {
        problems.push(`${file} imports ${specifier}: the ledger component may use the users component only through users/index (its SQLite store and its tests may also use users/sqlite/index, which owns the user database's schema)`);
      }
      if (/^(?:graph_store|llm|app|sqlite|users|circles|sharing|scopes|api)\//.test(file) && /^ledger(?:\/|$)/.test(target) && !(file.startsWith('api/') && apiTest && target === 'ledger/index')) {
        problems.push(`${file} imports ${specifier}: only the CaCi controller and the service may depend on the ledger component`);
      }
      if (file.startsWith('caci/') && target.startsWith('ledger/') && target !== 'ledger/index') {
        problems.push(`${file} imports ${specifier}: the CaCi controller may use the ledger component only through ledger/index`);
      }
      if (file.startsWith('service/') && target.startsWith('ledger/') && !/^ledger\/(?:index|sqlite\/index)$/.test(target)) {
        problems.push(`${file} imports ${specifier}: the service may use the ledger component only through ledger/index and ledger/sqlite/index`);
      }
      const usageTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('usage/') && /^(?:graph_store|llm|app|api|service|caci|circles|sharing|scopes|ledger|agent)(?:\/|$)/.test(target) && !(usageTest && /^(?:graph_store\/adapters\/sqlite|circles\/sqlite|ledger\/sqlite)\/index$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the usage component must not depend on any other component but the users component`);
      }
      if (file.startsWith('usage/') && target.startsWith('users/') && target !== 'users/index' && !((file.startsWith('usage/sqlite/') || usageTest) && target === 'users/sqlite/index') && !(usageTest && target === 'users/sqlite/schema')) {
        problems.push(`${file} imports ${specifier}: the usage component may use the users component only through users/index (its SQLite store and its tests may also use users/sqlite/index, which owns the user database's schema)`);
      }
      if (/^(?:graph_store|llm|app|sqlite|users|circles|sharing|scopes|ledger|agent|api)\//.test(file) && /^usage(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: only the CaCi controller and the service may depend on the usage component`);
      }
      if (file.startsWith('caci/') && target.startsWith('usage/') && target !== 'usage/index') {
        problems.push(`${file} imports ${specifier}: the CaCi controller may use the usage component only through usage/index`);
      }
      if (file.startsWith('service/') && target.startsWith('usage/') && !/^usage\/(?:index|sqlite\/index)$/.test(target)) {
        problems.push(`${file} imports ${specifier}: the service may use the usage component only through usage/index and usage/sqlite/index`);
      }
      const resolutionsTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('resolutions/') && /^(?:graph_store|llm|app|api|service|caci|circles|sharing|scopes|ledger|agent|usage)(?:\/|$)/.test(target) && !(resolutionsTest && /^(?:graph_store\/adapters\/sqlite|circles\/sqlite|ledger\/sqlite)\/index$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the resolutions component must not depend on any other component but the users component`);
      }
      if (file.startsWith('resolutions/') && target.startsWith('users/') && target !== 'users/index' && !((file.startsWith('resolutions/sqlite/') || resolutionsTest) && target === 'users/sqlite/index') && !(resolutionsTest && target === 'users/sqlite/schema')) {
        problems.push(`${file} imports ${specifier}: the resolutions component may use the users component only through users/index (its SQLite store and its tests may also use users/sqlite/index, which owns the user database's schema)`);
      }
      if (/^(?:graph_store|llm|app|sqlite|users|circles|sharing|scopes|ledger|api|usage)\//.test(file) && /^resolutions(?:\/|$)/.test(target) && !(/^api\/.*\.test(?:-util)?\.ts$/.test(file) && target === 'resolutions/index')) {
        problems.push(`${file} imports ${specifier}: only the CaCi controller, the agent component and the service may depend on the resolutions component`);
      }
      if (file.startsWith('agent/') && target.startsWith('resolutions/') && target !== 'resolutions/index') {
        problems.push(`${file} imports ${specifier}: the agent component may use the resolutions component only through resolutions/index`);
      }
      if (file.startsWith('caci/') && target.startsWith('resolutions/') && target !== 'resolutions/index') {
        problems.push(`${file} imports ${specifier}: the CaCi controller may use the resolutions component only through resolutions/index`);
      }
      if (file.startsWith('service/') && target.startsWith('resolutions/') && !/^resolutions\/(?:index|sqlite\/index)$/.test(target)) {
        problems.push(`${file} imports ${specifier}: the service may use the resolutions component only through resolutions/index and resolutions/sqlite/index`);
      }
      const agentTest = /\.test(?:-util)?\.ts$/.test(file);
      if (file.startsWith('agent/') && /^(?:api|service|sqlite)(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: the agent component must not depend on the API, the service or the SQLite wrapper`);
      }
      if (file.startsWith('agent/') && /^(?:users|circles|scopes|caci|graph_store|ledger|llm|app)\//.test(target) && !/^(?:users|circles|scopes|caci|graph_store|ledger|llm|app)\/index$/.test(target) && !(agentTest && /^(?:graph_store\/adapters\/(?:memory|sqlite)|circles\/sqlite|users\/sqlite|users\/testing|ledger\/sqlite|llm\/testing)\/index$/.test(target))) {
        problems.push(`${file} imports ${specifier}: the agent component may use other components only through their indexes (its tests may also use the memory adapter, the SQLite stores and the testing entry points)`);
      }
      if (/^(?:graph_store|llm|app|sqlite|users|circles|sharing|scopes|ledger|caci|usage)\//.test(file) && /^agent(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: only the API and the service may depend on the agent component`);
      }
      if ((file.startsWith('api/') || file.startsWith('service/')) && target.startsWith('agent/') && target !== 'agent/index') {
        problems.push(`${file} imports ${specifier}: the API and the service may use the agent component only through agent/index`);
      }
      if (/^(?:graph_store|llm|app|sqlite|users|circles|sharing|scopes|ledger|agent|usage)\//.test(file) && /^api(?:\/|$)/.test(target)) {
        problems.push(`${file} imports ${specifier}: nothing may depend on the API`);
      }
      if (target.startsWith('sqlite/') && !(file.startsWith('sqlite/') || file.startsWith('graph_store/') || file.startsWith('users/') || file.startsWith('circles/') || file.startsWith('ledger/') || file.startsWith('usage/') || file.startsWith('resolutions/') || (file.startsWith('service/') && target === 'sqlite/snapshot'))) {
        problems.push(`${file} imports ${specifier}: only the graph store, the users component and the circles component may use the shared SQLite driver wrapper (the service may also use its snapshot module)`);
      }
      if (file.startsWith('sqlite/') && !target.startsWith('sqlite/')) {
        problems.push(`${file} imports ${specifier}: the shared SQLite driver wrapper must not depend on any other component`);
      }
      const own = /^llm\/capabilities\/([^/]+)\//.exec(file)?.[1];
      const other = /^llm\/capabilities\/([^/]+)(?:\/|$)/.exec(target)?.[1];
      if (own !== undefined && other !== undefined && other !== own) {
        problems.push(`${file} imports ${specifier}: a capability must not depend on another capability`);
      }
      if (file.startsWith('llm/') && !file.startsWith('llm/capabilities/') && !ASSEMBLY.includes(file) && target.startsWith('llm/capabilities/')) {
        problems.push(`${file} imports ${specifier}: the shared kernel must not depend on a capability (only the assembly files may)`);
      }
    }
  }
  return problems;
}

function sourcesUnder(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts')) out[relative(srcRoot, path)] = readFileSync(path, 'utf8');
    }
  };
  walk(dir);
  return out;
}

describe('the checker itself (so the real check below cannot pass by accident)', () => {
  it('finds imports of every kind', () => {
    const source = `import a from './a.js';\nimport type { B } from "../b.js";\nexport * from './c.js';\nconst d = await import('./d.js');\nimport z from 'zod';`;
    expect(importsOf(source)).toEqual(['./a.js', '../b.js', './c.js', './d.js']);
  });

  it('accepts a clean layout', () => {
    expect(
      violations({
        'graph_store/parse.ts': `import { x } from './result.js';`,
        'llm/index.ts': `import { y } from './errors.js'; export { categorise } from './capabilities/categorise/index.js';`,
        'app/x.ts': `import { write } from '../graph_store/index.js'; import { createLlm } from '../llm/index.js'; import { y } from './y.js';`,
        'app/x.test.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js'; import { createScriptedModelClient } from '../llm/testing/index.js';`,
        'graph_store/adapters/sqlite/x.ts': `import { openDb } from '../../../sqlite/db.js';`,
        'users/x.ts': `import { openDb } from '../sqlite/db.js'; import { createGraph } from '../graph_store/index.js';`,
        'users/sqlite/y.test.ts': `import { createSqliteAdapter } from '../../graph_store/adapters/sqlite/index.js';`,
        'users/x.test.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';`,
        'api/x.ts': `import { newUserId } from '../users/index.js'; import { write } from '../graph_store/index.js'; import { y } from './y.js';`,
        'caci/x.ts': `import { createController } from '../app/index.js'; import { createUserController } from '../users/index.js'; import { ok } from '../graph_store/index.js'; import { createLlm } from '../llm/index.js'; import { y } from './y.js';`,
        'caci/x.test.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';`,
        'api/z.ts': `import { createCaciController } from '../caci/index.js';`,
        'circles/x.ts': `import { parseUsername } from '../users/index.js'; import { openDb } from '../sqlite/db.js'; import { y } from './y.js';`,
        'circles/x.test.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js'; import { createUserController } from '../users/index.js'; import { createSqliteUserStore } from '../users/sqlite/index.js';`,
        'circles/sqlite/store.ts': `import { prepareUsersDatabase } from '../../users/sqlite/index.js'; import { openDb } from '../../sqlite/db.js'; import { c } from '../cursor.js';`,
        'api/circ.ts': `import { createCircleController } from '../circles/index.js';`,
        'agent/x.ts': `import { createCaciController } from '../caci/index.js'; import { createScopeResolver } from '../scopes/index.js'; import { isUserId } from '../users/index.js'; import { createMemoryCircleStore } from '../circles/index.js'; import { query } from '../graph_store/index.js'; import { createMemoryLedgerStore } from '../ledger/index.js'; import { createLlm } from '../llm/index.js'; import { createController } from '../app/index.js'; import { y } from './y.js';`,
        'agent/x.test.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js'; import { createSqliteCircleStore } from '../circles/sqlite/index.js'; import { createSqliteUserStore } from '../users/sqlite/index.js'; import { createSqliteLedgerStore } from '../ledger/sqlite/index.js'; import { createDemoModelClient } from '../llm/index.js';`,
        'api/agent.ts': `import { createAgentView } from '../agent/index.js';`,
        'service/agent.ts': `import { createAgentView } from '../agent/index.js';`,
        'sharing/x.ts': `import { createCircleController } from '../circles/index.js'; import { query } from '../graph_store/index.js'; import { isUserId } from '../users/index.js'; import { y } from './y.js';`,
        'sharing/x.test.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js'; import { createSqliteCircleStore } from '../circles/sqlite/index.js'; import { createSqliteUserStore } from '../users/sqlite/index.js';`,
        'scopes/x.ts': `import { isUserId } from '../users/index.js'; import { isCircleId } from '../circles/index.js'; import { query } from '../graph_store/index.js'; import { createController } from '../app/index.js'; import { y } from './y.js';`,
        'scopes/x.test.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js'; import { createSqliteCircleStore } from '../circles/sqlite/index.js'; import { createSqliteUserStore } from '../users/sqlite/index.js';`,
        'caci/scopes.ts': `import { parseScope } from '../scopes/index.js';`,
        'service/scopes.ts': `import { createScopes } from '../scopes/index.js';`,
        'api/scopes.test.ts': `import { createScopeResolver } from '../scopes/index.js';`,
        'usage/x.ts': `import { isUserId } from '../users/index.js'; import { y } from './y.js';`,
        'usage/sqlite/store.ts': `import { prepareUsersDatabase } from '../../users/sqlite/index.js'; import { openDb } from '../../sqlite/db.js';`,
        'usage/sqlite/y.test.ts': `import { createSqliteAdapter } from '../../graph_store/adapters/sqlite/index.js'; import { createSqliteCircleStore } from '../../circles/sqlite/index.js'; import { createSqliteLedgerStore } from '../../ledger/sqlite/index.js';`,
        'usage/x.test.ts': `import { createSqliteUserStore } from '../users/sqlite/index.js'; import { USERS_MIGRATIONS } from '../users/sqlite/schema.js';`,
        'caci/usage.ts': `import { createMemoryUsageStore } from '../usage/index.js';`,
        'resolutions/x.ts': `import { isUserId } from '../users/index.js'; import { y } from './y.js';`,
        'resolutions/sqlite/store.ts': `import { prepareUsersDatabase } from '../../users/sqlite/index.js'; import { openDb } from '../../sqlite/db.js';`,
        'caci/resolutions.ts': `import { createMemoryResolutionStore } from '../resolutions/index.js';`,
        'agent/resolutions.ts': `import type { ResolutionStore } from '../resolutions/index.js';`,
        'service/resolutions.ts': `import { createSqliteResolutionStore } from '../resolutions/sqlite/index.js'; import { createMemoryResolutionStore } from '../resolutions/index.js';`,
        'service/usage.ts': `import { createSqliteUsageStore } from '../usage/sqlite/index.js'; import { createMemoryUsageStore } from '../usage/index.js';`,
        'ledger/x.ts': `import { newUserId } from '../users/index.js'; import { openDb } from '../sqlite/db.js'; import { y } from './y.js';`,
        'ledger/sqlite/store.ts': `import { prepareUsersDatabase } from '../../users/sqlite/index.js'; import { openDb } from '../../sqlite/db.js';`,
        'ledger/sqlite/x.test.ts': `import { createSqliteAdapter } from '../../graph_store/adapters/sqlite/index.js'; import { createSqliteCircleStore } from '../../circles/sqlite/index.js'; import { USERS_MIGRATIONS } from '../../users/sqlite/schema.js';`,
        'api/ledger.test.ts': `import { createMemoryLedgerStore } from '../ledger/index.js';`,
        'caci/ledger.ts': `import { createMemoryLedgerStore } from '../ledger/index.js';`,
        'service/ledger.ts': `import { createSqliteLedgerStore } from '../ledger/sqlite/index.js'; import { createMemoryLedgerStore } from '../ledger/index.js';`,
        'api/share.ts': `import { createSharing } from '../sharing/index.js';`,
        'service/share.ts': `import { createSharing } from '../sharing/index.js';`,
        'api/circ.test.ts': `import { createSqliteCircleStore } from '../circles/sqlite/index.js';`,
        'service/backup.ts': `import { snapshotDatabase } from '../sqlite/snapshot.js'; import { GRAPH_APPLICATION_ID } from '../graph_store/adapters/sqlite/index.js';`,
        'service/circ.ts': `import { createCircleController } from '../circles/index.js'; import { createSqliteCircleStore } from '../circles/sqlite/index.js';`,
        'service/x.ts': `import { createSqliteAdapter } from '../graph_store/adapters/sqlite/index.js'; import { createUserController } from '../users/index.js'; import { createSqliteUserStore } from '../users/sqlite/index.js'; import { createApiServer } from '../api/index.js'; import { ok } from '../graph_store/index.js'; import { y } from './y.js';`,
        'api/c.ts': `import { createCaciController } from '../caci/index.js';`,
        'api/c.test.ts': `import { createController } from '../app/index.js'; import { createLlm, createDemoModelClient } from '../llm/index.js';`,
        'api/x.test.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js'; import { createSqliteUserStore } from '../users/sqlite/index.js'; import { runUserStoreConformance } from '../users/testing/index.js';`,
        'sqlite/y.ts': `import { z } from './x.js';`,
        'app/y.test.ts': `import { createSqliteAdapter } from '../graph_store/adapters/sqlite/index.js';`,
        'app/helper.test-util.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';`,
        'llm/create-llm.ts': `import { categorise } from './capabilities/categorise/index.js';`,
        'llm/model-client.ts': `import type { Result } from '../graph_store/index.js';`,
        'llm/capabilities/categorise/guard.ts': `import { llmError } from '../../errors.js'; import { parseMutation } from '../../../graph_store/index.js'; import { c } from './context.js';`,
      }),
    ).toEqual([]);
  });

  it.each([
    ['the graph store importing the LLM component', { 'graph_store/x.ts': `import { llmError } from '../llm/errors.js';` }],
    ['the graph store importing the LLM entry point', { 'graph_store/x.ts': `import '../llm/index.js';` }],
    ['the graph store re-exporting from the LLM component', { 'graph_store/index.ts': `export * from '../llm/index.js';` }],
    ['the LLM component reaching into graph store internals', { 'llm/x.ts': `import { parseMutation } from '../graph_store/parse.js';` }],
    ['a capability reaching into graph store internals', { 'llm/capabilities/categorise/x.ts': `import { y } from '../../../graph_store/limits.js';` }],
    ['the LLM component importing the application', { 'llm/x.ts': `import { app } from '../app/index.js';` }],
    ['one capability importing another', { 'llm/capabilities/categorise/x.ts': `import { answer } from '../answer/index.js';` }],
    ['the config importing a capability', { 'llm/config.ts': `import { categorise } from './capabilities/categorise/index.js';` }],
    ['the graph store importing the application', { 'graph_store/x.ts': `import { app } from '../app/index.js';` }],
    ['the application reaching into graph store internals', { 'app/x.ts': `import { parseMutation } from '../graph_store/parse.js';` }],
    ['the application reaching into the memory adapter\'s internals', { 'app/x.ts': `import { x } from '../graph_store/adapters/memory/memory-adapter.js';` }],
    ['production application code using the memory adapter', { 'app/x.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';` }],
    ['production application code using the SQLite adapter', { 'app/x.ts': `import { createSqliteAdapter } from '../graph_store/adapters/sqlite/index.js';` }],
    ['the application reaching into the SQLite adapter\'s internals', { 'app/x.test.ts': `import { openDb } from '../graph_store/adapters/sqlite/db.js';` }],
    ['the LLM component using the SQLite adapter', { 'llm/x.ts': `import { createSqliteAdapter } from '../graph_store/adapters/sqlite/index.js';` }],
    ['the users component reaching into the graph store\'s internals', { 'users/x.ts': `import { x } from '../graph_store/write-plan.js';` }],
    ['the API reaching into the users component\'s internals', { 'api/x.ts': `import { x } from '../users/controller.js';` }],
    ['production API code using the LLM component', { 'api/x.ts': `import { createLlm } from '../llm/index.js';` }],
    ['production API code using the application', { 'api/x.ts': `import { createController } from '../app/index.js';` }],
    ['an API test reaching into the LLM component\'s internals', { 'api/x.test.ts': `import { demoReply } from '../llm/demo-client.js';` }],
    ['the API reaching into the CaCi controller\'s internals', { 'api/x.ts': `import { x } from '../caci/browse.js';` }],
    ['the API reaching into the graph store\'s internals', { 'api/x.ts': `import { x } from '../graph_store/write-plan.js';` }],
    ['production API code using a graph store adapter', { 'api/x.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';` }],
    ['the users component using the API', { 'users/x.ts': `import { createApiServer } from '../api/index.js';` }],
    ['the graph store using the API', { 'graph_store/x.ts': `import { createApiServer } from '../api/index.js';` }],
    ['the service reaching into the users component\'s internals', { 'service/x.ts': `import { x } from '../users/controller.js';` }],
    ['the service using the SQLite wrapper directly', { 'service/x.ts': `import { openDb } from '../sqlite/db.js';` }],
    ['the service reaching into the LLM component\'s internals', { 'service/x.ts': `import { readAnthropicKey } from '../llm/api-key.js';` }],
    ['the service reaching into the Anthropic client\'s files', { 'service/x.ts': `import { createAnthropicClient } from '../llm/anthropic/client.js';` }],
    ['the service reaching into the capture controller\'s files', { 'service/x.ts': `import { x } from '../app/pending.js';` }],
    ['the service reaching into the CaCi controller\'s files', { 'service/x.ts': `import { x } from '../caci/browse.js';` }],
    ['the service using the SQLite wrapper', { 'service/x.ts': `import { openDb } from '../sqlite/db.js';` }],
    ['the service reaching into the API internals', { 'service/x.ts': `import { x } from '../api/server.js';` }],
    ['the service reaching into the graph store internals', { 'service/x.ts': `import { x } from '../graph_store/write-plan.js';` }],
    ['the API using the service', { 'api/x.ts': `import { serve } from '../service/index.js';` }],
    ['the users component using the service', { 'users/x.ts': `import { serve } from '../service/index.js';` }],
    ['the CaCi controller reaching into the capture controller\'s internals', { 'caci/x.ts': `import { x } from '../app/pending.js';` }],
    ['the CaCi controller using the SQLite wrapper', { 'caci/x.ts': `import { openDb } from '../sqlite/db.js';` }],
    ['the CaCi controller using the API', { 'caci/x.ts': `import { createApiServer } from '../api/index.js';` }],
    ['production CaCi code using the memory adapter', { 'caci/x.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';` }],
    ['the application using the CaCi controller', { 'app/x.ts': `import { createCaciController } from '../caci/index.js';` }],
    ['the users component using the CaCi controller', { 'users/x.ts': `import { createCaciController } from '../caci/index.js';` }],
    ['production users code using the memory adapter', { 'users/x.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';` }],
    ['the users component using the LLM component', { 'users/x.ts': `import { createLlm } from '../llm/index.js';` }],
    ['the users component using the application', { 'users/x.ts': `import { createController } from '../app/index.js';` }],
    ['the circles SQLite store reaching into the users component\'s schema file', { 'circles/sqlite/x.ts': `import { USERS_MIGRATIONS } from '../../users/sqlite/schema.js';` }],
    ['circles code outside its SQLite store using the users SQLite entry point', { 'circles/controller.ts': `import { prepareUsersDatabase } from '../users/sqlite/index.js';` }],
    ['the circles component using the graph store in production', { 'circles/x.ts': `import { write } from '../graph_store/index.js';` }],
    ['the circles component reaching into the graph store\'s internals', { 'circles/x.test.ts': `import { x } from '../graph_store/write-plan.js';` }],
    ['the circles component reaching into the users component\'s internals', { 'circles/x.ts': `import { x } from '../users/controller.js';` }],
    ['production circles code using the SQLite user store', { 'circles/x.ts': `import { createSqliteUserStore } from '../users/sqlite/index.js';` }],
    ['the circles component using the LLM component', { 'circles/x.ts': `import { createLlm } from '../llm/index.js';` }],
    ['the circles component using the application', { 'circles/x.ts': `import { createController } from '../app/index.js';` }],
    ['the circles component using the CaCi controller', { 'circles/x.ts': `import { createCaciController } from '../caci/index.js';` }],
    ['the circles component using the API', { 'circles/x.ts': `import { createApiServer } from '../api/index.js';` }],
    ['the circles component using the service', { 'circles/x.ts': `import { serve } from '../service/index.js';` }],
    ['the users component using the circles component', { 'users/x.ts': `import { createCircleController } from '../circles/index.js';` }],
    ['the usage component using the graph store', { 'usage/x.ts': `import { query } from '../graph_store/index.js';` }],
    ['production usage code using the graph SQLite adapter', { 'usage/x.ts': `import { createSqliteAdapter } from '../graph_store/adapters/sqlite/index.js';` }],
    ['the usage component using the LLM component', { 'usage/x.ts': `import { createLlm } from '../llm/index.js';` }],
    ['the usage component using the CaCi controller', { 'usage/x.ts': `import { createCaciController } from '../caci/index.js';` }],
    ['the usage component using the ledger', { 'usage/x.ts': `import { createMemoryLedgerStore } from '../ledger/index.js';` }],
    ['the usage component using the API', { 'usage/x.ts': `import { createApiServer } from '../api/index.js';` }],
    ['the usage component reaching into the users internals', { 'usage/x.ts': `import { x } from '../users/controller.js';` }],
    ['production usage code using the SQLite user store entry', { 'usage/x.ts': `import { prepareUsersDatabase } from '../users/sqlite/index.js';` }],
    ['the API using the usage component', { 'api/x.ts': `import { createMemoryUsageStore } from '../usage/index.js';` }],
    ['the circles component using the usage component', { 'circles/x.ts': `import { createMemoryUsageStore } from '../usage/index.js';` }],
    ['the agent component using the usage component', { 'agent/x.ts': `import { createMemoryUsageStore } from '../usage/index.js';` }],
    ['the application using the usage component', { 'app/x.ts': `import { createMemoryUsageStore } from '../usage/index.js';` }],
    ['the ledger using the usage component', { 'ledger/x.ts': `import { createMemoryUsageStore } from '../usage/index.js';` }],
    ['the CaCi controller reaching into the usage internals', { 'caci/x.ts': `import { x } from '../usage/store.js';` }],
    ['the CaCi controller using the usage SQLite store', { 'caci/x.ts': `import { createSqliteUsageStore } from '../usage/sqlite/index.js';` }],
    ['the service reaching into the usage internals', { 'service/x.ts': `import { x } from '../usage/store.js';` }],
    ['the usage component depending on the service', { 'usage/x.ts': `import { serve } from '../service/index.js';` }],
    ['the resolutions component using the graph store', { 'resolutions/x.ts': `import { query } from '../graph_store/index.js';` }],
    ['production resolutions code using the graph SQLite adapter', { 'resolutions/x.ts': `import { createSqliteAdapter } from '../graph_store/adapters/sqlite/index.js';` }],
    ['the resolutions component using the usage component', { 'resolutions/x.ts': `import { createMemoryUsageStore } from '../usage/index.js';` }],
    ['the resolutions component using the CaCi controller', { 'resolutions/x.ts': `import { createCaciController } from '../caci/index.js';` }],
    ['the resolutions component using the circles component', { 'resolutions/x.ts': `import { createMemoryCircleStore } from '../circles/index.js';` }],
    ['the resolutions component using the API', { 'resolutions/x.ts': `import { createApiServer } from '../api/index.js';` }],
    ['the resolutions component reaching into the users internals', { 'resolutions/x.ts': `import { x } from '../users/controller.js';` }],
    ['production resolutions code using the SQLite user store entry', { 'resolutions/x.ts': `import { prepareUsersDatabase } from '../users/sqlite/index.js';` }],
    ['the API using the resolutions component', { 'api/x.ts': `import { createMemoryResolutionStore } from '../resolutions/index.js';` }],
    ['an API test reaching into the resolutions internals', { 'api/x.test.ts': `import { x } from '../resolutions/store.js';` }],
    ['an API test using the resolutions SQLite store', { 'api/x.test.ts': `import { createSqliteResolutionStore } from '../resolutions/sqlite/index.js';` }],
    ['the agent component reaching into the resolutions internals', { 'agent/x.ts': `import { x } from '../resolutions/store.js';` }],
    ['the agent component using the SQLite resolution store', { 'agent/x.ts': `import { createSqliteResolutionStore } from '../resolutions/sqlite/index.js';` }],
    ['the usage component using the resolutions component', { 'usage/x.ts': `import { createMemoryResolutionStore } from '../resolutions/index.js';` }],
    ['the circles component using the resolutions component', { 'circles/x.ts': `import { createMemoryResolutionStore } from '../resolutions/index.js';` }],
    ['the CaCi controller reaching into the resolutions internals', { 'caci/x.ts': `import { x } from '../resolutions/store.js';` }],
    ['the CaCi controller using the resolutions SQLite store', { 'caci/x.ts': `import { createSqliteResolutionStore } from '../resolutions/sqlite/index.js';` }],
    ['the service reaching into the resolutions internals', { 'service/x.ts': `import { x } from '../resolutions/store.js';` }],
    ['the resolutions component depending on the service', { 'resolutions/x.ts': `import { serve } from '../service/index.js';` }],
    ['the ledger component using the graph store', { 'ledger/x.ts': `import { query } from '../graph_store/index.js';` }],
    ['production ledger code using the circles SQLite store', { 'ledger/x.ts': `import { createSqliteCircleStore } from '../circles/sqlite/index.js';` }],
    ['production ledger code reaching into the users schema', { 'ledger/sqlite/x.ts': `import { USERS_MIGRATIONS } from '../../users/sqlite/schema.js';` }],
    ['the ledger component using the LLM component', { 'ledger/x.ts': `import { createLlm } from '../llm/index.js';` }],
    ['the ledger component using the CaCi controller', { 'ledger/x.ts': `import { createCaciController } from '../caci/index.js';` }],
    ['the ledger component using the circles component', { 'ledger/x.ts': `import { createCircleController } from '../circles/index.js';` }],
    ['the ledger component using the API', { 'ledger/x.ts': `import { createApiServer } from '../api/index.js';` }],
    ['the ledger component reaching into the users internals', { 'ledger/x.ts': `import { x } from '../users/controller.js';` }],
    ['production ledger code using the SQLite user store entry', { 'ledger/x.ts': `import { prepareUsersDatabase } from '../users/sqlite/index.js';` }],
    ['API tests reaching into the ledger internals', { 'api/x.test.ts': `import { x } from '../ledger/store.js';` }],
    ['the API using the ledger component', { 'api/x.ts': `import { createMemoryLedgerStore } from '../ledger/index.js';` }],
    ['the circles component using the ledger component', { 'circles/x.ts': `import { createMemoryLedgerStore } from '../ledger/index.js';` }],
    ['the agent component using the API', { 'agent/x.ts': `import { createApiServer } from '../api/index.js';` }],
    ['the agent component using the service', { 'agent/x.ts': `import { serve } from '../service/index.js';` }],
    ['the agent component using the SQLite wrapper', { 'agent/x.ts': `import { openDb } from '../sqlite/db.js';` }],
    ['the agent component reaching into the CaCi internals', { 'agent/x.ts': `import { x } from '../caci/controller.js';` }],
    ['the agent component reaching into the scopes internals', { 'agent/x.ts': `import { x } from '../scopes/resolver.js';` }],
    ['the agent component reaching into the users internals', { 'agent/x.ts': `import { x } from '../users/controller.js';` }],
    ['the agent component reaching into the circles internals', { 'agent/x.ts': `import { x } from '../circles/store.js';` }],
    ['the agent component reaching into the graph store internals', { 'agent/x.ts': `import { x } from '../graph_store/query-plan.js';` }],
    ['production agent code using the memory adapter', { 'agent/x.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';` }],
    ['production agent code using a SQLite store', { 'agent/x.ts': `import { createSqliteUserStore } from '../users/sqlite/index.js';` }],
    ['the CaCi controller using the agent component', { 'caci/x.ts': `import { createAgentView } from '../agent/index.js';` }],
    ['the scopes component using the agent component', { 'scopes/x.ts': `import { createAgentView } from '../agent/index.js';` }],
    ['the users component using the agent component', { 'users/x.ts': `import { createAgentView } from '../agent/index.js';` }],
    ['the circles component using the agent component', { 'circles/x.ts': `import { createAgentView } from '../agent/index.js';` }],
    ['the sharing component using the agent component', { 'sharing/x.ts': `import { createAgentView } from '../agent/index.js';` }],
    ['the ledger component using the agent component', { 'ledger/x.ts': `import { createAgentView } from '../agent/index.js';` }],
    ['the graph store using the agent component', { 'graph_store/x.ts': `import { createAgentView } from '../agent/index.js';` }],
    ['the API reaching into the agent internals', { 'api/x.ts': `import { x } from '../agent/view.js';` }],
    ['the service reaching into the agent internals', { 'service/x.ts': `import { x } from '../agent/view.js';` }],
    ['the scopes component using the ledger component', { 'scopes/x.ts': `import { createMemoryLedgerStore } from '../ledger/index.js';` }],
    ['the application using the ledger component', { 'app/x.ts': `import { createMemoryLedgerStore } from '../ledger/index.js';` }],
    ['the CaCi controller reaching into the ledger internals', { 'caci/x.ts': `import { x } from '../ledger/store.js';` }],
    ['the CaCi controller using the ledger SQLite store', { 'caci/x.ts': `import { createSqliteLedgerStore } from '../ledger/sqlite/index.js';` }],
    ['the service reaching into the ledger internals', { 'service/x.ts': `import { x } from '../ledger/store.js';` }],
    ['the scopes component using the LLM component', { 'scopes/x.ts': `import { createLlm } from '../llm/index.js';` }],
    ['the scopes component using the CaCi controller', { 'scopes/x.ts': `import { createCaciController } from '../caci/index.js';` }],
    ['the scopes component using the API', { 'scopes/x.ts': `import { createApiServer } from '../api/index.js';` }],
    ['the scopes component using the service', { 'scopes/x.ts': `import { serve } from '../service/index.js';` }],
    ['the scopes component using the SQLite wrapper', { 'scopes/x.ts': `import { openDb } from '../sqlite/db.js';` }],
    ['the scopes component using the sharing component', { 'scopes/x.ts': `import { createSharing } from '../sharing/index.js';` }],
    ['the scopes component reaching into the circles internals', { 'scopes/x.ts': `import { x } from '../circles/store.js';` }],
    ['the scopes component reaching into the graph store internals', { 'scopes/x.ts': `import { x } from '../graph_store/query-plan.js';` }],
    ['the scopes component reaching into the users internals', { 'scopes/x.ts': `import { x } from '../users/controller.js';` }],
    ['the scopes component reaching into the application internals', { 'scopes/x.ts': `import { x } from '../app/controller.js';` }],
    ['production scopes code using the memory adapter', { 'scopes/x.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';` }],
    ['production scopes code using the SQLite circle store', { 'scopes/x.ts': `import { createSqliteCircleStore } from '../circles/sqlite/index.js';` }],
    ['the circles component using the scopes component', { 'circles/x.ts': `import { parseScope } from '../scopes/index.js';` }],
    ['the users component using the scopes component', { 'users/x.ts': `import { parseScope } from '../scopes/index.js';` }],
    ['the graph store using the scopes component', { 'graph_store/x.ts': `import { parseScope } from '../scopes/index.js';` }],
    ['the application using the scopes component', { 'app/x.ts': `import { parseScope } from '../scopes/index.js';` }],
    ['the sharing component using the scopes component', { 'sharing/x.ts': `import { parseScope } from '../scopes/index.js';` }],
    ['the API using the scopes component', { 'api/x.ts': `import { parseScope } from '../scopes/index.js';` }],
    ['an API test reaching into the scopes internals', { 'api/x.test.ts': `import { x } from '../scopes/scope.js';` }],
    ['the CaCi controller reaching into the scopes internals', { 'caci/x.ts': `import { x } from '../scopes/scope.js';` }],
    ['the service reaching into the scopes internals', { 'service/x.ts': `import { x } from '../scopes/scope.js';` }],
    ['the sharing component using the LLM component', { 'sharing/x.ts': `import { createLlm } from '../llm/index.js';` }],
    ['the sharing component using the application', { 'sharing/x.ts': `import { createController } from '../app/index.js';` }],
    ['the sharing component using the CaCi controller', { 'sharing/x.ts': `import { createCaciController } from '../caci/index.js';` }],
    ['the sharing component using the API', { 'sharing/x.ts': `import { createApiServer } from '../api/index.js';` }],
    ['the sharing component using the service', { 'sharing/x.ts': `import { serve } from '../service/index.js';` }],
    ['the sharing component using the SQLite wrapper', { 'sharing/x.ts': `import { openDb } from '../sqlite/db.js';` }],
    ['the sharing component reaching into the circles internals', { 'sharing/x.ts': `import { x } from '../circles/store.js';` }],
    ['the sharing component reaching into the graph store internals', { 'sharing/x.ts': `import { x } from '../graph_store/query-plan.js';` }],
    ['the sharing component reaching into the users internals', { 'sharing/x.ts': `import { x } from '../users/controller.js';` }],
    ['production sharing code using the memory adapter', { 'sharing/x.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';` }],
    ['production sharing code using the SQLite circle store', { 'sharing/x.ts': `import { createSqliteCircleStore } from '../circles/sqlite/index.js';` }],
    ['production sharing code using the SQLite user store', { 'sharing/x.ts': `import { createSqliteUserStore } from '../users/sqlite/index.js';` }],
    ['the circles component using the sharing component', { 'circles/x.ts': `import { createSharing } from '../sharing/index.js';` }],
    ['the users component using the sharing component', { 'users/x.ts': `import { createSharing } from '../sharing/index.js';` }],
    ['the graph store using the sharing component', { 'graph_store/x.ts': `import { createSharing } from '../sharing/index.js';` }],
    ['the CaCi controller using the sharing component', { 'caci/x.ts': `import { createSharing } from '../sharing/index.js';` }],
    ['the API reaching into the sharing internals', { 'api/x.ts': `import { x } from '../sharing/sharing.js';` }],
    ['the service reaching into the sharing internals', { 'service/x.ts': `import { x } from '../sharing/sharing.js';` }],
    ['the CaCi controller using the circles component', { 'caci/x.ts': `import { createCircleController } from '../circles/index.js';` }],
    ['the graph store using the circles component', { 'graph_store/x.ts': `import { x } from '../circles/index.js';` }],
    ['the API reaching into the circles component\'s internals', { 'api/x.ts': `import { x } from '../circles/controller.js';` }],
    ['the service reaching into the circles component\'s internals', { 'service/x.ts': `import { x } from '../circles/controller.js';` }],
    ['a component other than the graph store, users or circles using the SQLite wrapper', { 'caci/x.ts': `import { openDb } from '../sqlite/db.js';` }],
    ['the graph store using the users component', { 'graph_store/x.ts': `import { newUserId } from '../users/index.js';` }],
    ['the application using the users component', { 'app/x.ts': `import { newUserId } from '../users/index.js';` }],
    ['the application using the shared SQLite wrapper', { 'app/x.ts': `import { openDb } from '../sqlite/db.js';` }],
    ['the LLM component using the shared SQLite wrapper', { 'llm/x.ts': `import { openDb } from '../sqlite/db.js';` }],
    ['the API using the shared SQLite wrapper', { 'api/x.ts': `import { openDb } from '../sqlite/db.js';` }],
    ['the shared SQLite wrapper depending on the graph store', { 'sqlite/x.ts': `import { write } from '../graph_store/index.js';` }],
    ['production application code using the scripted model client', { 'app/x.ts': `import { createScriptedModelClient } from '../llm/testing/index.js';` }],
    ['an application test using the LLM component\'s internals', { 'app/x.test.ts': `import { guardReply } from '../llm/capabilities/categorise/guard.js';` }],
    ['the application using the conformance suite', { 'app/x.ts': `import { runAdapterConformance } from '../graph_store/testing/index.js';` }],
    ['the LLM component using the memory adapter', { 'llm/x.ts': `import { createMemoryAdapter } from '../graph_store/adapters/memory/index.js';` }],
    ['the application reaching into the LLM component\'s internals', { 'app/x.ts': `import { guardReply } from '../llm/capabilities/categorise/guard.js';` }],
    ['the kernel importing a capability', { 'llm/model-client.ts': `import { categorise } from './capabilities/categorise/index.js';` }],
  ])('catches %s', (_name, files) => {
    expect(violations(files).length).toBeGreaterThan(0);
  });
});

describe('the real source tree', () => {
  it('keeps the components apart', () => {
    const files = { ...sourcesUnder(join(srcRoot, 'graph_store')), ...sourcesUnder(join(srcRoot, 'llm')), ...sourcesUnder(join(srcRoot, 'app')) };
    expect(Object.keys(files).some((f) => f.startsWith('graph_store/'))).toBe(true);
    expect(Object.keys(files).some((f) => f.startsWith('llm/'))).toBe(true);
    expect(Object.keys(files).some((f) => f.startsWith('app/'))).toBe(true);
    expect(violations(files)).toEqual([]);
  });
});

describe('the sharing component, in the real tree', () => {
  it('uses only the indexes of users, circles and the graph store, and nothing depends on it but the API and the service', () => {
    const own = sourcesUnder(join(srcRoot, 'sharing'));
    expect(Object.keys(own).length).toBeGreaterThan(1);
    expect(violations(own)).toEqual([]);
    const others = { ...sourcesUnder(join(srcRoot, 'circles')), ...sourcesUnder(join(srcRoot, 'users')), ...sourcesUnder(join(srcRoot, 'caci')), ...sourcesUnder(join(srcRoot, 'graph_store')), ...sourcesUnder(join(srcRoot, 'llm')), ...sourcesUnder(join(srcRoot, 'app')) };
    const dependents = Object.entries(others).filter(([, source]) => importsOf(source).some((s) => /(?:^|\/)sharing\//.test(s))).map(([file]) => file);
    expect(Object.keys(others).length).toBeGreaterThan(50);
    expect(dependents).toEqual([]);
  });
});

describe('the scopes component, in the real tree', () => {
  it('uses only the indexes of users, circles, the graph store and the application, and nothing depends on it but the CaCi controller and the service', () => {
    const own = sourcesUnder(join(srcRoot, 'scopes'));
    expect(Object.keys(own).length).toBeGreaterThan(1);
    expect(violations(own)).toEqual([]);
    const others = { ...sourcesUnder(join(srcRoot, 'circles')), ...sourcesUnder(join(srcRoot, 'users')), ...sourcesUnder(join(srcRoot, 'sharing')), ...sourcesUnder(join(srcRoot, 'api')), ...sourcesUnder(join(srcRoot, 'graph_store')), ...sourcesUnder(join(srcRoot, 'app')), ...sourcesUnder(join(srcRoot, 'llm')) };
    const dependents = Object.entries(others).filter(([file, source]) => !/^api\/[^/]+\.test\.ts$/.test(file) && importsOf(source).some((s) => /(?:^|\/)scopes\//.test(s))).map(([file]) => file);
    expect(Object.keys(others).length).toBeGreaterThan(50);
    expect(dependents).toEqual([]);
  });
});

describe('the agent component, in the real tree', () => {
  it('uses other components only through their indexes, and nothing depends on it but the API and the service', () => {
    const own = sourcesUnder(join(srcRoot, 'agent'));
    expect(Object.keys(own).length).toBeGreaterThan(1);
    expect(violations(own)).toEqual([]);
    const others = { ...sourcesUnder(join(srcRoot, 'caci')), ...sourcesUnder(join(srcRoot, 'scopes')), ...sourcesUnder(join(srcRoot, 'circles')), ...sourcesUnder(join(srcRoot, 'users')), ...sourcesUnder(join(srcRoot, 'sharing')), ...sourcesUnder(join(srcRoot, 'ledger')), ...sourcesUnder(join(srcRoot, 'graph_store')), ...sourcesUnder(join(srcRoot, 'app')), ...sourcesUnder(join(srcRoot, 'llm')) };
    const dependents = Object.entries(others).filter(([, source]) => importsOf(source).some((x) => /(?:^|\/)agent\//.test(x))).map(([file]) => file);
    expect(Object.keys(others).length).toBeGreaterThan(100);
    expect(dependents).toEqual([]);
  });
});

describe('the ledger component, in the real tree', () => {
  it('uses only the users index (and its SQLite store, the user database schema), and nothing depends on it but the CaCi controller and the service', () => {
    const own = sourcesUnder(join(srcRoot, 'ledger'));
    expect(Object.keys(own).length).toBeGreaterThan(5);
    expect(violations(own)).toEqual([]);
    const others = { ...sourcesUnder(join(srcRoot, 'circles')), ...sourcesUnder(join(srcRoot, 'users')), ...sourcesUnder(join(srcRoot, 'sharing')), ...sourcesUnder(join(srcRoot, 'api')), ...sourcesUnder(join(srcRoot, 'graph_store')), ...sourcesUnder(join(srcRoot, 'app')), ...sourcesUnder(join(srcRoot, 'llm')), ...sourcesUnder(join(srcRoot, 'scopes')) };
    const dependents = Object.entries(others).filter(([file, source]) => !/^api\/[^/]+\.test\.ts$/.test(file) && importsOf(source).some((x) => /(?:^|\/)ledger\//.test(x))).map(([file]) => file);
    expect(Object.keys(others).length).toBeGreaterThan(50);
    expect(dependents).toEqual([]);
  });
});

describe('the usage component, in the real tree', () => {
  it('uses only the users index (and its SQLite store, the user database schema), and nothing depends on it but the CaCi controller and the service', () => {
    const own = sourcesUnder(join(srcRoot, 'usage'));
    expect(Object.keys(own).length).toBeGreaterThan(5);
    expect(violations(own)).toEqual([]);
    const others = { ...sourcesUnder(join(srcRoot, 'circles')), ...sourcesUnder(join(srcRoot, 'users')), ...sourcesUnder(join(srcRoot, 'sharing')), ...sourcesUnder(join(srcRoot, 'api')), ...sourcesUnder(join(srcRoot, 'graph_store')), ...sourcesUnder(join(srcRoot, 'app')), ...sourcesUnder(join(srcRoot, 'llm')), ...sourcesUnder(join(srcRoot, 'scopes')), ...sourcesUnder(join(srcRoot, 'ledger')), ...sourcesUnder(join(srcRoot, 'agent')) };
    const dependents = Object.entries(others).filter(([, source]) => importsOf(source).some((x) => /(?:^|\/)usage\//.test(x))).map(([file]) => file);
    expect(Object.keys(others).length).toBeGreaterThan(50);
    expect(dependents).toEqual([]);
  });
});

describe('the resolutions component, in the real tree', () => {
  it('uses only the users index (and its SQLite store, the user database schema), and nothing depends on it but the CaCi controller and the service', () => {
    const own = sourcesUnder(join(srcRoot, 'resolutions'));
    expect(Object.keys(own).length).toBeGreaterThan(5);
    expect(violations(own)).toEqual([]);
    const others = { ...sourcesUnder(join(srcRoot, 'circles')), ...sourcesUnder(join(srcRoot, 'users')), ...sourcesUnder(join(srcRoot, 'sharing')), ...sourcesUnder(join(srcRoot, 'api')), ...sourcesUnder(join(srcRoot, 'graph_store')), ...sourcesUnder(join(srcRoot, 'usage')) };
    // an API test may build a controller with the memory store, which is why the route tests need nothing more than the index
    const dependents = Object.entries(others).filter(([file, source]) => !/^api\/.*\.test\.ts$/.test(file) && importsOf(source).some((x) => /(?:^|\/)resolutions\//.test(x))).map(([file]) => file);
    expect(Object.keys(others).length).toBeGreaterThan(50);
    expect(dependents).toEqual([]);
  });
});

describe('the provider SDK', () => {
  // `@anthropic-ai/sdk` is an optional dependency used by one entry point. Nothing else may import it,
  // so the graph store, the rest of the LLM component and the application work without it.
  const imports = (source: string): boolean => /(?:from|import)\s*\(?\s*['"]@anthropic-ai\/sdk/.test(source);

  it('finds an SDK import (so the check below cannot pass by accident)', () => {
    expect(imports(`import Anthropic from '@anthropic-ai/sdk';`)).toBe(true);
    expect(imports(`import { RateLimitError } from "@anthropic-ai/sdk";`)).toBe(true);
    expect(imports(`const m = await import('@anthropic-ai/sdk/resources');`)).toBe(true);
    expect(imports(`import { x } from './sdk.js';`)).toBe(false);
  });

  it('is imported only inside llm/anthropic', () => {
    const files = { ...sourcesUnder(join(srcRoot, 'graph_store')), ...sourcesUnder(join(srcRoot, 'llm')), ...sourcesUnder(join(srcRoot, 'app')) };
    const offenders = Object.entries(files)
      .filter(([file]) => !file.startsWith('llm/anthropic/'))
      .filter(([file]) => file !== 'boundary.test.ts')
      .filter(([, source]) => imports(source))
      .map(([file]) => file);
    expect(Object.keys(files).some((f) => f.startsWith('llm/anthropic/'))).toBe(true);
    expect(offenders).toEqual([]);
  });

  it('is not reachable from the main LLM entry point', () => {
    const files = sourcesUnder(join(srcRoot, 'llm'));
    const reachable = (from: string, seen: Set<string> = new Set()): Set<string> => {
      if (seen.has(from)) return seen;
      seen.add(from);
      for (const specifier of importsOf(files[from] ?? '')) {
        const target = `${stripExtension(relative('/', resolve('/', dirname(from), specifier)))}.ts`;
        if (target in files) reachable(target, seen);
      }
      return seen;
    };
    const fromIndex = [...reachable('llm/index.ts')];
    expect(fromIndex.length).toBeGreaterThan(5);
    expect(fromIndex.filter((f) => f.startsWith('llm/anthropic/'))).toEqual([]);
  });
});

describe('no ambient input', () => {
  // Reading environment variables or files is the application's and the dev tools' job. The library
  // takes everything it needs as arguments, which keeps it pure and testable.
  const forbidden = [/process\.env/, /from ['"]node:fs/, /from ['"]fs['"]/, /readFileSync|readFile\(/, /process\.argv/];

  it('finds the patterns it forbids (so the check below cannot pass by accident)', () => {
    for (const bad of ['const k = process.env.X;', "import { readFileSync } from 'node:fs';", "import fs from 'fs';", 'process.argv[2]']) {
      expect(forbidden.some((pattern) => pattern.test(bad))).toBe(true);
    }
  });

  it.each(['llm', 'app', 'sharing', 'scopes', 'ledger', 'agent', 'usage', 'resolutions'])('keeps the %s component free of environment and file access', (component) => {
    const files = sourcesUnder(join(srcRoot, component));
    const offenders = Object.entries(files)
      .filter(([file]) => !file.endsWith('.test.ts') && !file.endsWith('.test-util.ts'))
      .filter(([, source]) => forbidden.some((pattern) => pattern.test(source)))
      .map(([file]) => file);
    expect(Object.keys(files).length).toBeGreaterThan(2);
    expect(offenders).toEqual([]);
  });
});
