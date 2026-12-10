// Retrieval through the graph on SQLite (R-027 RB-14): a brain of the Hydra Ride scenario's facts plus seeded facts (10,000 by
// default) on a real SQLite file in a temporary folder (deleted afterwards), then the answer context for typed questions is
// timed. Local development only, never published; built on the dist (`npm run build` first).
//
//   node dev/bench/retrieval.mjs [--facts 10000] [--samples 30]
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertLocalDevelopment } from '../shared/server-kit.mjs';
import { seedFacts, writeSeedFacts } from '../brain-eval/seed-facts.mjs';
import { percentile } from './stats.mjs';

assertLocalDevelopment('The retrieval benchmark');
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : Number(process.argv[at + 1]);
};
const facts = arg('facts', 10_000);
const samples = arg('samples', 30);
const TARGET_MS = 200;

const graph = await import('../../dist/graph_store/index.js');
const { createSqliteAdapter } = await import('../../dist/graph_store/adapters/sqlite/index.js');
const { createStatusContext } = await import('../../dist/caci/status-context.js');
const app = await import('../../dist/app/index.js');

const scenario = JSON.parse(readFileSync(new URL('../brain-eval/scenarios/group-event-plans-change.json', import.meta.url), 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'caci-retrieval-'));
try {
  const adapter = createSqliteAdapter({ path: join(dir, 'graphs.db') });
  const created = await graph.createGraph(adapter, 'g');
  if (!created.ok) throw new Error(created.error.message);
  const lib = { query: graph.query, write: graph.write, createItemIdGenerator: app.createItemIdGenerator };
  // the scenario's notes as facts filed under the ride, between the seeded ones
  const own = scenario.notes.map((n, i) => ({ at: Date.parse(n.at.length === 10 ? `${n.at}T09:00:00Z` : `${n.at}Z`.replace('ZZ', 'Z')), title: `Hydra Ride: note ${i + 1}`, summary: n.text, key: `hydra ride / note ${i + 1}`, categories: [{ id: 'hydra-ride', name: 'Hydra Ride' }] }));
  const all = [...seedFacts(scenario, facts, 1), ...own].sort((a, b) => a.at - b.at);
  const started = Date.now();
  await writeSeedFacts(lib, adapter, 'g', all);
  const built = Date.now() - started;
  const context = createStatusContext(adapter);
  const scope = { userId: 'u', scope: { kind: 'personal' }, graphId: 'g', provenance: { kind: 'personal' } };
  const questions = ['When is the Hydra Ride?', 'What time does the Hydra Ride start?', 'Where are the food stops on the Hydra Ride?', 'How much money has the Hydra Ride taken so far?'];
  const times = [];
  for (let i = 0; i < samples; i++) {
    const t = performance.now();
    const r = await context.read([scope], Date.now(), undefined, questions[i % questions.length]);
    times.push(performance.now() - t);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
  }
  times.sort((a, b) => a - b);
  const p50 = percentile(times, 50);
  const p95 = percentile(times, 95);
  process.stdout.write(`retrieval on SQLite: ${all.length} facts (built in ${(built / 1000).toFixed(1)} s); ${samples} questions: p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${times.at(-1).toFixed(1)} ms; target under ${TARGET_MS} ms at p95: ${p95 < TARGET_MS ? 'ok' : 'OVER TARGET'}\n`);
  await adapter.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
