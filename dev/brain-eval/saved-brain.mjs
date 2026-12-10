// Saved filed brains (R-027 D22): a brain filed once by a real model is saved, then rebuilt from the file without any model,
// so retrieval and answer changes can be tested again and again for free. Questions are asked part-way through a scenario,
// so the file holds the change to the graph after each note (with the seeded facts written before it), not only the final
// graph, and rebuilding applies those changes in order. Pure, except `applyDelta`, which writes through the public `write`.

export const SAVED_KIND = 'brain-eval-brains';
export const SAVED_VERSION = 1;
const OPS_PER_WRITE = 500;

const nodeKey = (n) => `${n.partition}\u0000${n.id}`;
const edgeKey = (e) => `${e.item}\u0000${e.category}`;
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * What changed from one snapshot of a graph to the next (`{ items, categories, edges }`, as the brain arm's snapshot makes):
 * nodes made or changed (with their whole data), nodes removed, edges made or changed, and edges removed whose two ends
 * both remain (removing a node removes its edges). Each list is in a fixed order, so the same change gives the same delta.
 */
export function graphDelta(before, after) {
  const nodesOf = (shot) => new Map([...shot.items, ...shot.categories].map((n) => [nodeKey(n), n]));
  const edgesOf = (shot) => new Map(shot.edges.map((e) => [edgeKey(e), e]));
  const [b, a] = [nodesOf(before), nodesOf(after)];
  const [be, ae] = [edgesOf(before), edgesOf(after)];
  const upsert = [...a.values()].filter((n) => !b.has(nodeKey(n)) || !same(b.get(nodeKey(n)).data, n.data)).map((n) => ({ partition: n.partition, id: n.id, ...(n.data === undefined ? {} : { data: n.data }) }));
  const remove = [...b.values()].filter((n) => !a.has(nodeKey(n))).map((n) => ({ partition: n.partition, id: n.id }));
  const link = [...ae.values()].filter((e) => !be.has(edgeKey(e)) || be.get(edgeKey(e)).weight !== e.weight || !same(be.get(edgeKey(e)).data, e.data)).map((e) => ({ item: e.item, category: e.category, weight: e.weight, ...(e.data === undefined ? {} : { data: e.data }) }));
  const gone = new Set(remove.map(nodeKey));
  const unlink = [...be.values()].filter((e) => !ae.has(edgeKey(e)) && !gone.has(`item\u0000${e.item}`) && !gone.has(`category\u0000${e.category}`)).map((e) => ({ item: e.item, category: e.category }));
  return { upsert, remove, link, unlink };
}

/** Whether a delta changes nothing. */
export const emptyDelta = (d) => d.upsert.length + d.remove.length + d.link.length + d.unlink.length === 0;

/** Applies a delta to one graph: removals, then nodes, then edges, in writes of at most a few hundred operations. */
export async function applyDelta(lib, adapter, graphId, delta) {
  const ops = [
    ...delta.unlink.map((e) => ({ op: 'unlink', item: e.item, category: e.category })),
    ...delta.remove.map((n) => ({ op: 'deleteNode', partition: n.partition, id: n.id })),
    ...delta.upsert.map((n) => ({ op: 'upsertNode', partition: n.partition, id: n.id, ...(n.data === undefined ? {} : { data: n.data }) })),
    ...delta.link.map((e) => ({ op: 'link', item: e.item, category: e.category, weight: e.weight, ...(e.data === undefined ? {} : { data: e.data }) })),
  ];
  // links go after every node they name, so a node and its links never land in different writes in the wrong order
  for (let at = 0; at < ops.length; at += OPS_PER_WRITE) {
    const w = await lib.write(adapter, { version: 1, kind: 'mutation', graphId, ops: ops.slice(at, at + OPS_PER_WRITE) });
    if (!w.ok) throw new Error(`could not rebuild the saved brain: ${w.error.message}`);
  }
}

/** The saved entry for one scenario at one filler and seed size, or undefined. */
export const savedEntry = (saved, id, pad, seedFacts) => saved.entries.find((e) => e.scenario === id && e.pad === pad && e.seedFacts === seedFacts);

/**
 * Checks a saved file against the run about to use it: every scenario, filler size and seed size of the run must have an entry
 * filed from the same scenario (by hash) with the same seed, one step per note in order. `describe(scenario)` gives
 * `{ id, hash }`. `{ ok: true }` or `{ ok: false, message }` naming every problem.
 */
export function checkSaved(saved, { scenarios, pads, seedSizes, seed, describe }) {
  if (saved === null || typeof saved !== 'object' || saved.kind !== SAVED_KIND) return { ok: false, message: 'this is not a file of saved brains (made by --save-brain)' };
  if (saved.version !== SAVED_VERSION) return { ok: false, message: `the saved brains are version ${saved.version}; this tool reads version ${SAVED_VERSION}` };
  if (!Array.isArray(saved.entries)) return { ok: false, message: 'the saved brains file has no entries' };
  const problems = [];
  if (saved.seed !== seed && (pads.some((p) => p > 0) || seedSizes.some((n) => n > 0))) problems.push(`it was filed with seed ${saved.seed}, this run uses seed ${seed}`);
  for (const scenario of scenarios) {
    const { id, hash } = describe(scenario);
    for (const pad of pads) {
      for (const size of seedSizes) {
        const entry = savedEntry(saved, id, pad, size);
        const where = `${id} (filler ${pad}, seeded ${size})`;
        if (entry === undefined) problems.push(`${where} is not in the file`);
        else if (entry.hash !== hash) problems.push(`${where} has changed since its brain was saved`);
        else if (!Array.isArray(entry.steps) || !Array.isArray(entry.filing) || entry.steps.length !== entry.filing.length) problems.push(`${where} is incomplete in the file`);
      }
    }
  }
  return problems.length === 0 ? { ok: true } : { ok: false, message: `The saved brains do not fit this run:\n${problems.map((p) => `  - ${p}`).join('\n')}` };
}
