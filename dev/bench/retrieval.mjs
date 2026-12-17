// Retrieval through the graph on SQLite (R-027 RB-14): a brain of the Hydra Ride scenario's facts plus seeded facts (10,000 by
// default) on a real SQLite file in a temporary folder (deleted afterwards), then the answer context for typed questions is
// timed. Local development only, never published; built on the dist (`npm run build` first).
//
// A check (R-028 D15) is timed the same way: Coming up over the scenario's month, through the month categories. Both are timed
// again through a member's view (R-030 D15) that leaves out nineteen facts in twenty and every ride fact that names a rider.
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
const { viewOfGraph } = await import('../../dist/scopes/index.js');
const app = await import('../../dist/app/index.js');

const scenario = JSON.parse(readFileSync(new URL('../brain-eval/scenarios/group-event-plans-change.json', import.meta.url), 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'caci-retrieval-'));
try {
  const adapter = createSqliteAdapter({ path: join(dir, 'graphs.db') });
  const created = await graph.createGraph(adapter, 'g');
  if (!created.ok) throw new Error(created.error.message);
  const lib = { query: graph.query, write: graph.write, createItemIdGenerator: app.createItemIdGenerator, withMonthLinks: app.withMonthLinks };
  // the scenario's notes as facts filed under the ride, between the seeded ones
  const own = scenario.notes.map((n, i) => ({ at: Date.parse(n.at.length === 10 ? `${n.at}T09:00:00Z` : `${n.at}Z`.replace('ZZ', 'Z')), title: `Hydra Ride: note ${i + 1}`, summary: n.text, key: `hydra ride / note ${i + 1}`, categories: [{ id: 'hydra-ride', name: 'Hydra Ride' }] }));
  const all = [...seedFacts(scenario, facts, 1), ...own].sort((a, b) => a.at - b.at);
  const started = Date.now();
  await writeSeedFacts(lib, adapter, 'g', all);
  const built = Date.now() - started;
  // R-029 D12: half the facts filed under an edition's year (2026 and 2027 alternately) and one in ten standing, as filing links them
  const ids = [];
  let cursor = null;
  do {
    const items = await graph.query(adapter, { version: 1, graphId: 'g', from: { all: true }, filter: { partition: 'item' }, return: { shape: 'ids' }, page: { limit: 1000, cursor } });
    if (!items.ok) throw new Error(items.error.message);
    ids.push(...items.value.ids.map((x) => x.id));
    cursor = items.value.nextCursor;
  } while (cursor !== null);
  const levels = ids.flatMap((id, i) => (i % 10 === 0 ? [{ item: id, standing: true }] : i % 2 === 0 ? [{ item: id, edition: i % 4 === 0 ? '2027' : '2026' }] : []));
  const editionFacts = levels.length;
  for (let at = 0; at < levels.length; at += 400) {
    const part = levels.slice(at, at + 400);
    const linked = app.withEditions({ version: 1, kind: 'mutation', graphId: 'g', createIfMissing: false, ops: part.map((l) => ({ op: 'upsertNode', partition: 'item', id: l.item, mode: 'merge', data: {} })) }, part);
    const done = await graph.write(adapter, linked);
    if (!done.ok) throw new Error(done.error.message);
  }
  // what one member of an individual brain of this size might see; a new view for each answer, as a request makes
  const hidden = (data) => (/hydra/.test(data?.key ?? '') ? /rider\d/i.test(data?.summary ?? '') : [...String(data?.key)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 20 !== 0);
  const readers = { '': () => (a) => a, ', as a member': () => { const view = viewOfGraph(adapter, 'g', (data) => !hidden(data)); return () => view; } };
  const scopeFor = (reader) => ({ userId: 'u', scope: { kind: 'personal' }, graphId: 'g', provenance: { kind: 'personal' }, whole: true, reader: reader() });
  const questions = ['When is the Hydra Ride?', 'What time does the Hydra Ride start?', 'Where are the food stops on the Hydra Ride?', 'How much money has the Hydra Ride taken so far?'];
  for (const [as, reader] of Object.entries(readers)) {
    const times = [];
    for (let i = 0; i < samples; i++) {
      const t = performance.now();
      const r = await createStatusContext(adapter).read([scopeFor(reader)], Date.now(), undefined, questions[i % questions.length]);
      times.push(performance.now() - t);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
    }
    times.sort((a, b) => a - b);
    const p50 = percentile(times, 50);
    const p95 = percentile(times, 95);
    process.stdout.write(`retrieval on SQLite${as}: ${all.length} facts (built in ${(built / 1000).toFixed(1)} s); ${samples} questions: p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${times.at(-1).toFixed(1)} ms; target under ${TARGET_MS} ms at p95: ${p95 < TARGET_MS ? 'ok' : 'OVER TARGET'}\n`);
    // the same questions in a brain that repeats (R-029 D12): the asked years' and the standing index categories are read as well
    const yearly = [];
    for (let i = 0; i < samples; i++) {
      const t = performance.now();
      const r = await createStatusContext(adapter).read([scopeFor(reader)], Date.now(), undefined, `${questions[i % questions.length]} And in 2026?`, undefined, [{ current: '2027' }]);
      yearly.push(performance.now() - t);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
    }
    yearly.sort((a, b) => a - b);
    const y95 = percentile(yearly, 95);
    process.stdout.write(`retrieval on SQLite${as}, as a brain that repeats (${editionFacts} facts in the index): p50 ${percentile(yearly, 50).toFixed(1)} ms, p95 ${y95.toFixed(1)} ms, max ${yearly.at(-1).toFixed(1)} ms; target under ${TARGET_MS} ms at p95: ${y95 < TARGET_MS ? 'ok' : 'OVER TARGET'}\n`);
    // a check (R-028 D15): Coming up from 20 May 2027, through the window's months and the lookback, then the newest undated facts
    const checks = [];
    for (let i = 0; i < samples; i++) {
      const t = performance.now();
      const r = await createStatusContext(adapter).read([scopeFor(reader)], Date.UTC(2027, 4, 20, 12), undefined, undefined, { fromDay: '2027-05-20', toDay: '2027-06-19' });
      checks.push(performance.now() - t);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
    }
    checks.sort((a, b) => a - b);
    const c95 = percentile(checks, 95);
    process.stdout.write(`a check on SQLite${as} (Coming up, ${all.filter((f) => f.when !== undefined).length} dated facts): p50 ${percentile(checks, 50).toFixed(1)} ms, p95 ${c95.toFixed(1)} ms, max ${checks.at(-1).toFixed(1)} ms; target under ${TARGET_MS} ms at p95: ${c95 < TARGET_MS ? 'ok' : 'OVER TARGET'}\n`);
  }
  await adapter.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
