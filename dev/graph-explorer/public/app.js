import { computeLayout, describeDiff, diffGraphs, edgeKey, edgePath, mergeOrder, nodeKey, shortLabel } from './layout.js';
import { queryPresets, rejected, scenarios } from './scenarios.js';
import { applyGhosts, describeFailure, FINAL_CODES, proposalHeadline, realModelSwitch } from './capture.js';
import { resetLabels, resetTitle, storageLabel } from './storage.js';
import { answerSummary, buildSteps, filingLines, losses, stepHeadline, trackerRows } from './replay.js';
const $ = (id) => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';
const svg = $('canvas');
const edgeLayer = svgEl('g');
const nodeLayer = svgEl('g');
svg.append(edgeLayer, nodeLayer);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const state = {
  graphId: null,
  data: null, // last snapshot of the current graph
  order: { item: [], category: [] },
  nodes: new Map(), // key -> { g, shape, text, x, y, tx, ty, exiting }
  edges: new Map(), // key -> { g, line, hit, item, category, weight, exiting, d }
  selection: null, // { type: 'node', key } | { type: 'edge', key }
  scenario: { def: scenarios[0], index: 0, timer: null },
  frame: 0,
  rawDirty: false,
  queryDirty: false,
  lastQuery: null, // { request, nextCursor } of the last query that worked
  hit: null, // { nodes: Set, edges: Set } of the last query result, shown highlighted
  capture: null, // { proposal, ghosts } while a proposal waits for approval; drawn over the graph, never part of state.data
  captureAvailable: false,
  replay: null, // { trace, steps, index, timer } while a replay is shown; the graph on the stage is then the replay's, not the store's
  replayAvailable: false,
  replayRealAvailable: false,
  replayScenarios: [],
};

function svgEl(name, attrs = {}) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

function html(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, String(value));
  }
  el.append(...children);
  return el;
}

// ---------- talking to the local server ----------

async function api(path, method = 'GET', body) {
  try {
    const response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json();
    if (response.ok) return json;
    return { ok: false, error: { code: `HTTP_${response.status}`, message: json.error ?? response.statusText } };
  } catch (error) {
    return { ok: false, error: { code: 'NETWORK', message: String(error.message ?? error) } };
  }
}

// ---------- log and status ----------

function log(label, request, result) {
  const ok = result.ok === true;
  const tag = ok ? 'ok' : result.error?.code ?? 'error';
  const summary = html('summary', {}, html('span', { class: 'tag' }, tag), html('span', {}, label), html('time', {}, new Date().toLocaleTimeString()));
  const body = html('pre', {}, `${request === undefined ? '' : `request\n${JSON.stringify(request, null, 2)}\n\n`}result\n${JSON.stringify(result, null, 2)}`);
  const item = html('li', { class: ok ? 'ok' : 'err' }, html('details', {}, summary, body));
  const list = $('log');
  list.prepend(item);
  while (list.children.length > 100) list.lastChild.remove();
}

function setChange(text, isError = false) {
  const el = $('change');
  el.textContent = text;
  el.style.color = isError ? 'var(--bad)' : 'var(--accent)';
}

// ---------- rendering ----------

function render(value, { animate }) {
  const previous = animate ? state.data : null;
  state.data = value;
  const empty = value === null;
  const graph = empty ? { items: [], categories: [], edges: [] } : value;
  // A pending proposal is laid over the real graph for drawing only; counts, lists and diffs use the real one.
  state.capture = state.capture === null ? null : { ...state.capture, ghosts: applyGhosts(graph, state.capture.proposal) };
  const shown = state.capture === null ? graph : state.capture.ghosts.graph;

  state.order.item = mergeOrder(state.order.item, shown.items.map((n) => n.id));
  state.order.category = mergeOrder(state.order.category, shown.categories.map((n) => n.id));
  const pick = (ids, list) => {
    const byId = new Map(list.map((n) => [n.id, n]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
  };
  const layout = computeLayout({ items: pick(state.order.item, shown.items), categories: pick(state.order.category, shown.categories), edges: shown.edges });
  svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
  $('empty').hidden = !empty && (shown.items.length > 0 || shown.categories.length > 0);

  const diff = diffGraphs(previous, graph);
  const flash = new Set([...diff.nodes.added, ...diff.nodes.changed, ...diff.edges.added, ...diff.edges.changed]);
  reconcileNodes(layout, flash, previous !== null);
  reconcileEdges(layout, flash, previous !== null);
  styleGhosts();
  startTween();
  renderCounts(value);
  renderLists(graph);
  applyHit();
  if (previous !== null) setChange(describeDiff(diff));
  if (state.selection) renderSelection();
}

function reconcileNodes(layout, flash, animate) {
  for (const node of layout.nodes.values()) {
    let rec = state.nodes.get(node.key);
    if (rec === undefined) {
      const isItem = node.partition === 'item';
      const shape = isItem ? svgEl('circle', { r: 9, class: 'shape' }) : svgEl('rect', { x: -9, y: -9, width: 18, height: 18, rx: 4, class: 'shape' });
      const text = svgEl('text', { x: isItem ? -16 : 16, y: 4 });
      const title = svgEl('title');
      const g = svgEl('g', { class: `node ${node.partition}`, tabindex: 0, role: 'button' });
      g.append(shape, text, title);
      g.addEventListener('click', () => select({ type: 'node', key: node.key }));
      g.addEventListener('keydown', (event) => event.key === 'Enter' && select({ type: 'node', key: node.key }));
      g.addEventListener('mouseenter', () => highlight(node.key));
      g.addEventListener('mouseleave', () => highlight(null));
      rec = { g, text, title, x: node.x, y: node.y, tx: node.x, ty: node.y, exiting: false };
      if (animate) g.classList.add('enter');
      nodeLayer.append(g);
      state.nodes.set(node.key, rec);
      place(rec);
    }
    rec.tx = node.x;
    rec.ty = node.y;
    if (rec.exiting) {
      rec.exiting = false;
      rec.g.classList.remove('exit');
    }
    rec.text.textContent = shortLabel(node.id);
    rec.title.textContent = node.data === undefined ? node.id : `${node.id}\n${JSON.stringify(node.data)}`;
    if (animate && flash.has(node.key)) pulse(rec.g);
  }
  for (const [key, rec] of state.nodes) {
    if (!layout.nodes.has(key) && !rec.exiting) retire(state.nodes, key, rec);
  }
}

function reconcileEdges(layout, flash, animate) {
  const live = new Set();
  for (const edge of layout.edges) {
    live.add(edge.key);
    let rec = state.edges.get(edge.key);
    if (rec === undefined) {
      const line = svgEl('path', { class: 'edge' });
      const hit = svgEl('path', { class: 'edge-hit' });
      const title = svgEl('title');
      const g = svgEl('g', { class: 'edge-g' });
      g.append(line, hit, title);
      const choose = () => select({ type: 'edge', key: edge.key });
      hit.addEventListener('click', choose);
      line.addEventListener('click', choose);
      rec = { g, line, hit, title, item: edge.item, category: edge.category, exiting: false, d: '' };
      if (animate) g.classList.add('enter');
      edgeLayer.append(g);
      state.edges.set(edge.key, rec);
    }
    if (rec.exiting) {
      rec.exiting = false;
      rec.g.classList.remove('exit');
    }
    rec.weight = edge.weight;
    rec.line.style.strokeWidth = String(1.5 + Math.min(Math.max(edge.weight ?? 1, 0), 5) * 0.8);
    rec.title.textContent = `${edge.item} → ${edge.category}${edge.weight === undefined || edge.weight === 1 ? '' : `  (weight ${edge.weight})`}`;
    if (animate && flash.has(edge.key)) pulse(rec.line);
  }
  for (const [key, rec] of state.edges) {
    if (!live.has(key) && !rec.exiting) retire(state.edges, key, rec);
  }
}

/** Marks proposed nodes and links (dashed), existing categories being reused (ringed) and nodes being changed. */
function styleGhosts() {
  const ghosts = state.capture?.ghosts;
  for (const [key, rec] of state.nodes) {
    const proposed = ghosts?.ghostNodes.has(key) === true;
    rec.g.classList.toggle('ghost', proposed);
    rec.g.classList.toggle('reused', ghosts?.reusedNodes.has(key) === true);
    rec.g.classList.toggle('updated', ghosts?.updatedNodes.has(key) === true);
    if (proposed) rec.title.textContent = `proposed, not written yet\n${rec.title.textContent}`;
  }
  for (const [key, rec] of state.edges) rec.g.classList.toggle('ghost', ghosts?.ghostEdges.has(key) === true);
}

function retire(map, key, rec) {
  rec.exiting = true;
  rec.g.classList.remove('enter');
  rec.g.classList.add('exit');
  setTimeout(() => {
    if (rec.exiting) {
      rec.g.remove();
      map.delete(key);
    }
  }, reducedMotion ? 0 : 360);
}

function pulse(el) {
  if (reducedMotion) return;
  el.classList.remove('flash');
  void el.getBoundingClientRect(); // restart the animation if it is already running
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1150);
}

function place(rec) {
  rec.g.setAttribute('transform', `translate(${rec.x} ${rec.y})`);
}

function drawEdges() {
  for (const rec of state.edges.values()) {
    const from = state.nodes.get(nodeKey('item', rec.item));
    const to = state.nodes.get(nodeKey('category', rec.category));
    if (from === undefined || to === undefined) continue;
    const d = edgePath(from.x, from.y, to.x, to.y);
    if (d !== rec.d) {
      rec.d = d;
      rec.line.setAttribute('d', d);
      rec.hit.setAttribute('d', d);
    }
  }
}

/** Slides every node to its target position; edges follow each frame. */
function startTween() {
  cancelAnimationFrame(state.frame);
  const step = () => {
    let moving = false;
    for (const rec of state.nodes.values()) {
      const dx = rec.tx - rec.x;
      const dy = rec.ty - rec.y;
      if (reducedMotion || Math.hypot(dx, dy) < 0.4) {
        rec.x = rec.tx;
        rec.y = rec.ty;
      } else {
        rec.x += dx * 0.22;
        rec.y += dy * 0.22;
        moving = true;
      }
      place(rec);
    }
    drawEdges();
    if (moving) state.frame = requestAnimationFrame(step);
  };
  step();
}

function renderCounts(value) {
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const { itemCount, categoryCount, edgeCount } = value?.info ?? {};
  $('counts').textContent = value === null ? '' : `${count(itemCount, 'item', 'items')} · ${count(categoryCount, 'category', 'categories')} · ${count(edgeCount, 'link', 'links')}`;
}

function renderLists(graph) {
  const fill = (id, list) => $(id).replaceChildren(...list.map((n) => html('option', { value: n.id })));
  fill('items-list', graph.items);
  fill('categories-list', graph.categories);
}

// ---------- selection and highlight ----------

function highlight(key) {
  svg.classList.toggle('dim', key !== null);
  for (const rec of state.nodes.values()) rec.g.classList.remove('hot');
  for (const rec of state.edges.values()) rec.line.classList.remove('hot');
  if (key === null) return;
  state.nodes.get(key)?.g.classList.add('hot');
  for (const rec of state.edges.values()) {
    const touches = key === nodeKey('item', rec.item) || key === nodeKey('category', rec.category);
    if (!touches) continue;
    rec.line.classList.add('hot');
    state.nodes.get(nodeKey('item', rec.item))?.g.classList.add('hot');
    state.nodes.get(nodeKey('category', rec.category))?.g.classList.add('hot');
  }
}

function select(selection) {
  state.selection = selection;
  for (const [key, rec] of state.nodes) rec.g.classList.toggle('selected', selection?.type === 'node' && selection.key === key);
  renderSelection();
}

function renderSelection() {
  const box = $('selection');
  const sel = state.selection;
  const graph = state.data;
  if (sel === null || graph === null) return box.replaceChildren('Nothing selected.');
  if (sel.type === 'node') {
    const [partition, ...rest] = sel.key.split(':');
    const id = rest.join(':');
    const node = (partition === 'item' ? graph.items : graph.categories).find((n) => n.id === id);
    if (node === undefined) {
      state.selection = null;
      return box.replaceChildren('Nothing selected.');
    }
    const links = graph.edges.filter((e) => (partition === 'item' ? e.item === id : e.category === id));
    box.replaceChildren(
      html('div', {}, html('strong', {}, id), ` (${partition})`),
      html('pre', {}, node.data === undefined ? 'no data' : JSON.stringify(node.data, null, 2)),
      html('div', { class: 'hint' }, `${links.length} link${links.length === 1 ? '' : 's'}`),
      ...links.map((e) => html('div', { class: 'row' }, html('span', {}, partition === 'item' ? `→ ${e.category}` : `← ${e.item}`), html('button', { class: 'ghost', onclick: () => unlinkPair(e.item, e.category) }, 'Unlink'))),
      html('button', { class: 'danger', onclick: () => deleteNode(partition, id) }, 'Delete node'),
    );
    return;
  }
  const [item, category] = sel.key.split('\u0000');
  const edge = graph.edges.find((e) => e.item === item && e.category === category);
  if (edge === undefined) {
    state.selection = null;
    return box.replaceChildren('Nothing selected.');
  }
  box.replaceChildren(
    html('div', {}, html('strong', {}, item), ' → ', html('strong', {}, category)),
    html('pre', {}, JSON.stringify({ weight: edge.weight, data: edge.data }, null, 2)),
    html('button', { class: 'danger', onclick: () => unlinkPair(item, category) }, 'Unlink'),
  );
}

// ---------- actions ----------

function mutation(ops) {
  return { version: 1, kind: 'mutation', graphId: state.graphId, ops };
}

/** Sends a mutation, logs it, redraws, and then reports a failure (the redraw would otherwise overwrite it). */
async function submit(label, request) {
  const result = await api('/api/write', 'POST', request);
  log(label, request, result);
  await refresh({ animate: true });
  if (!result.ok) setChange(`${result.error?.code}: ${result.error?.message ?? ''}`.slice(0, 160), true);
  return result;
}

async function send(label, request) {
  if (request.graphId === null || request.graphId === undefined) {
    setChange('Create or select a graph first.', true);
    return { ok: false };
  }
  return submit(label, request);
}

const unlinkPair = (item, category) => send(`unlink ${item} → ${category}`, mutation([{ op: 'unlink', item, category }]));
const deleteNode = (partition, id) => send(`delete ${partition} ${id}`, mutation([{ op: 'deleteNode', partition, id }]));

async function loadGraphs() {
  const list = await api('/api/graphs');
  const ids = list.ok ? list.value.items : [];
  const select = $('graph-select');
  select.replaceChildren(...ids.map((id) => html('option', { value: id }, id)));
  if (state.graphId !== null && !ids.includes(state.graphId)) state.graphId = null;
  if (state.graphId === null && ids.length > 0) state.graphId = ids[0];
  if (state.graphId !== null) select.value = state.graphId;
  return ids;
}

async function refresh({ animate = true } = {}) {
  if (state.replay !== null) return;
  await loadGraphs();
  if (state.graphId === null) return render(null, { animate: false });
  const result = await api(`/api/graphs/${encodeURIComponent(state.graphId)}`);
  if (!result.ok) return render(null, { animate: false });
  render(result.value, { animate });
}

function clearStage() {
  state.data = null;
  state.selection = null;
  state.order = { item: [], category: [] };
  for (const rec of [...state.nodes.values(), ...state.edges.values()]) rec.g.remove();
  state.nodes.clear();
  state.edges.clear();
  highlight(null);
  renderSelection();
  setChange('');
}

async function switchGraph(graphId) {
  clearCapture();
  state.graphId = graphId;
  clearStage();
  if (!state.rawDirty) $('raw').value = sampleRaw();
  clearQuery();
  if (!state.queryDirty) $('query-json').value = queryTemplate();
  await refresh({ animate: false });
}

function sampleRaw() {
  return JSON.stringify(
    { version: 1, kind: 'mutation', graphId: state.graphId ?? 'demo', ops: [{ op: 'upsertNode', partition: 'item', id: 'note-1', data: { title: 'Hello' } }, { op: 'upsertNode', partition: 'category', id: 'ideas' }, { op: 'link', item: 'note-1', category: 'ideas', weight: 0.8 }] },
    null,
    2,
  );
}

function parseJsonField(text, what) {
  if (text.trim() === '') return { ok: true, value: undefined };
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('must be a JSON object');
    return { ok: true, value };
  } catch (error) {
    setChange(`${what}: ${error.message}`, true);
    return { ok: false };
  }
}

// ---------- queries ----------

function queryTemplate() {
  return JSON.stringify({ version: 1, graphId: state.graphId ?? 'demo', from: { all: true }, filter: { partition: 'category' }, return: { shape: 'nodes' }, page: { limit: 50 } }, null, 2);
}

function queryStatus(text, bad = false) {
  const el = $('query-status');
  el.textContent = text;
  el.classList.toggle('bad', bad);
}

/** Shows which nodes and links the last query matched; everything else fades. */
function applyHit() {
  const hit = state.hit;
  svg.classList.toggle('querying', hit !== null);
  for (const [key, rec] of state.nodes) rec.g.classList.toggle('hit', hit !== null && hit.nodes.has(key));
  for (const [key, rec] of state.edges) rec.g.classList.toggle('hit', hit !== null && hit.edges.has(key));
}

function clearQuery() {
  state.hit = null;
  state.lastQuery = null;
  $('next-page').disabled = true;
  queryStatus('');
  applyHit();
}

/** Sends a query through the library's query(), logs it, and highlights what it matched. */
async function runQuery(label, request) {
  const result = await api('/api/query', 'POST', request);
  log(label, request, result);
  if (!result.ok) {
    state.hit = null;
    state.lastQuery = null;
    $('next-page').disabled = true;
    queryStatus(`${result.error?.code}: ${result.error?.message ?? ''}`.slice(0, 200), true);
    applyHit();
    return result;
  }
  const value = result.value;
  const nodes = value.nodes ?? value.ids ?? [];
  state.hit = 'count' in value ? null : { nodes: new Set(nodes.map((n) => nodeKey(n.partition, n.id))), edges: new Set((value.edges ?? []).map((e) => edgeKey(e.item, e.category))) };
  state.lastQuery = { request, nextCursor: value.nextCursor ?? null };
  $('next-page').disabled = state.lastQuery.nextCursor === null;
  const parts = 'count' in value ? [`count ${value.count}`] : [`${nodes.length} node${nodes.length === 1 ? '' : 's'}`, ...('edges' in value ? [`${value.edges.length} link${value.edges.length === 1 ? '' : 's'}`] : [])];
  queryStatus(`${parts.join(', ')}${value.truncated ? ' (truncated by a size cap)' : ''}${state.lastQuery.nextCursor === null ? '' : ' · more pages'}`);
  applyHit();
  return result;
}

function selectedNode() {
  const sel = state.selection;
  if (sel === null || sel.type !== 'node') return null;
  const at = sel.key.indexOf(':');
  return { partition: sel.key.slice(0, at), id: sel.key.slice(at + 1) };
}

// ---------- scenarios ----------

function scenarioStatus(text) {
  $('scenario-status').textContent = text;
}

function loadScenario(id) {
  stopScenario();
  state.scenario.def = scenarios.find((s) => s.id === id) ?? scenarios[0];
  state.scenario.index = 0;
  $('scenario-summary').textContent = state.scenario.def.summary;
  scenarioStatus(`${state.scenario.def.steps.length} steps. Press Play or Step.`);
  $('play').textContent = 'Play';
}

function stopScenario() {
  clearTimeout(state.scenario.timer);
  state.scenario.timer = null;
  $('play').textContent = 'Play';
}

async function startScenarioGraph() {
  const { graphId } = state.scenario.def;
  await api(`/api/graphs/${encodeURIComponent(graphId)}`, 'DELETE');
  const created = await api('/api/graphs', 'POST', { graphId });
  log(`new graph ${graphId} for the scenario`, { graphId }, created);
  await switchGraph(graphId);
}

async function runStep() {
  const { def } = state.scenario;
  if (state.scenario.index >= def.steps.length) return false;
  if (state.scenario.index === 0) await startScenarioGraph();
  const step = def.steps[state.scenario.index];
  const result = await send(`${def.title}: ${step.label}`, { version: 1, kind: 'mutation', graphId: def.graphId, ops: step.ops });
  state.scenario.index += 1;
  const n = def.steps.length;
  const note = step.expectFailure ? (result.ok ? ' (expected a failure, but it succeeded)' : ' (rejected as intended, the graph is unchanged)') : '';
  scenarioStatus(`Step ${state.scenario.index}/${n}: ${step.label}${note}`);
  if (state.scenario.index >= n) {
    stopScenario();
    scenarioStatus(`Finished (${n}/${n}): ${step.label}${note}. Press Restart to replay.`);
  }
  return state.scenario.index < n;
}

async function play() {
  if (state.scenario.timer !== null) return stopScenario();
  if (state.scenario.index >= state.scenario.def.steps.length) state.scenario.index = 0;
  $('play').textContent = 'Pause';
  const tick = async () => {
    const more = await runStep();
    if (more && state.scenario.timer !== null) {
      state.scenario.timer = setTimeout(tick, Math.max(100, Number($('delay').value) || 900));
    } else {
      stopScenario();
    }
  };
  state.scenario.timer = setTimeout(() => {}, 0);
  tick();
}

// ---------- wiring ----------

$('graph-select').addEventListener('change', (event) => switchGraph(event.target.value));

$('form-graph').addEventListener('submit', async (event) => {
  event.preventDefault();
  const graphId = $('new-graph').value.trim();
  const result = await api('/api/graphs', 'POST', { graphId });
  log(`create graph ${graphId}`, { graphId }, result);
  if (!result.ok) setChange(`${result.error?.code}: ${result.error?.message ?? ''}`.slice(0, 160), true);
  if (result.ok) {
    $('new-graph').value = '';
    await switchGraph(graphId);
  }
});

$('drop-graph').addEventListener('click', async () => {
  if (state.graphId === null) return;
  const dropped = state.graphId;
  const result = await api(`/api/graphs/${encodeURIComponent(dropped)}`, 'DELETE');
  log(`drop graph ${dropped}`, undefined, result);
  const ids = await loadGraphs();
  await switchGraph(ids[0] ?? null);
});

$('form-node').addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = parseJsonField($('node-data').value, 'node data');
  if (!data.ok) return;
  const op = { op: 'upsertNode', partition: $('node-partition').value, id: $('node-id').value.trim(), mode: $('node-mode').value, ...(data.value === undefined ? {} : { data: data.value }) };
  const result = await send(`upsert ${op.partition} ${op.id}`, mutation([op]));
  if (result.ok) $('node-id').value = '';
});

$('form-link').addEventListener('submit', async (event) => {
  event.preventDefault();
  const weight = $('link-weight').value;
  const op = { op: 'link', item: $('link-item').value.trim(), category: $('link-category').value.trim(), ensureNodes: $('link-ensure').checked, ...(weight === '' ? {} : { weight: Number(weight) }) };
  await send(`link ${op.item} → ${op.category}`, mutation([op]));
});

$('unlink').addEventListener('click', () => unlinkPair($('link-item').value.trim(), $('link-category').value.trim()));

$('form-delete').addEventListener('submit', async (event) => {
  event.preventDefault();
  await deleteNode($('delete-partition').value, $('delete-id').value.trim());
  $('delete-id').value = '';
});

$('raw').addEventListener('input', () => {
  state.rawDirty = true;
});

$('send-raw').addEventListener('click', async () => {
  let request;
  try {
    request = JSON.parse($('raw').value);
  } catch (error) {
    return setChange(`raw mutation: ${error.message}`, true);
  }
  await submit('raw mutation', request);
});

for (const entry of rejected) {
  $('rejected').append(
    html('button', {
      class: 'ghost',
      onclick: async () => {
        await submit(`try: ${entry.label}`, entry.build(state.graphId ?? 'demo'));
      },
    }, entry.label),
  );
}

$('query-json').value = queryTemplate();
$('query-json').addEventListener('input', () => {
  state.queryDirty = true;
});
$('run-query').addEventListener('click', async () => {
  let request;
  try {
    request = JSON.parse($('query-json').value);
  } catch (error) {
    return queryStatus(`query: ${error.message}`, true);
  }
  await runQuery('query', request);
});
$('next-page').addEventListener('click', async () => {
  if (state.lastQuery === null || state.lastQuery.nextCursor === null) return;
  const request = { ...state.lastQuery.request, page: { ...state.lastQuery.request.page, cursor: state.lastQuery.nextCursor } };
  $('query-json').value = JSON.stringify(request, null, 2);
  await runQuery('query (next page)', request);
});
$('clear-hit').addEventListener('click', clearQuery);
for (const preset of queryPresets) {
  $('query-presets').append(
    html('button', {
      class: 'ghost',
      onclick: async () => {
        const node = selectedNode();
        if (preset.needs === 'node' && node === null) return queryStatus('Click a node in the graph first.', true);
        const request = preset.build(state.graphId ?? 'demo', node);
        $('query-json').value = JSON.stringify(request, null, 2);
        await runQuery(`query: ${preset.label}`, request);
      },
    }, preset.label),
  );
}

$('scenario').replaceChildren(...scenarios.map((s) => html('option', { value: s.id }, s.title)));
$('scenario').addEventListener('change', (event) => loadScenario(event.target.value));
$('play').addEventListener('click', play);
$('step').addEventListener('click', () => {
  stopScenario();
  return runStep();
});
$('restart').addEventListener('click', () => {
  loadScenario(state.scenario.def.id);
});

let autoTimer = null;
$('auto-refresh').addEventListener('change', (event) => {
  clearInterval(autoTimer);
  autoTimer = event.target.checked ? setInterval(() => refresh({ animate: true }), 1000) : null;
});

let resetArmed = false;
let storage = { kind: 'memory' };
$('reset').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const labels = resetLabels(storage);
  if (!resetArmed) {
    resetArmed = true;
    button.textContent = labels.armed;
    setTimeout(() => {
      resetArmed = false;
      button.textContent = labels.idle;
    }, 3000);
    return;
  }
  resetArmed = false;
  button.textContent = labels.idle;
  stopScenario();
  log('reset everything', undefined, await api('/api/reset', 'POST', {}));
  await switchGraph(null);
  await ensureDemoGraph();
});

// ---------- capture: propose a filing for a note, then approve or reject it ----------

function captureStatus(text, bad = false) {
  const el = $('capture-status');
  el.textContent = text;
  el.className = bad ? 'hint bad' : 'hint';
}

function clearCapture() {
  state.capture = null;
  $('capture-proposal').hidden = true;
  captureStatus('');
}

function refreshCaptureSwitch() {
  const sw = realModelSwitch({ available: state.captureAvailable, on: $('capture-real').checked });
  $('capture-real').disabled = sw.disabled;
  if (sw.disabled) $('capture-real').checked = false;
  $('capture-real-hint').textContent = sw.warning ?? sw.hint;
  $('capture-real-hint').className = sw.warning ? 'hint bad' : 'hint';
}

function showProposal(proposal) {
  const { summary } = proposal;
  $('capture-proposal').hidden = false;
  $('capture-summary').textContent = proposal.text;
  $('capture-why').textContent = proposal.rationale ?? '';
  $('capture-meta').textContent = `${proposal.mode === 'real' ? 'Real model' : 'Demo model'} ${proposal.model} · ${proposal.attempts} attempt${proposal.attempts === 1 ? '' : 's'} · ${proposal.usage.inputTokens} in / ${proposal.usage.outputTokens} out`;
  const problems = $('capture-problems');
  problems.hidden = summary.problems.length === 0;
  problems.textContent = summary.problems.length === 0 ? '' : `Approving would fail: ${summary.problems.join(' ')}`;
}

async function propose() {
  const text = $('capture-text').value;
  if (state.graphId === null) return captureStatus('Create or select a graph first.', true);
  if (text.trim() === '') return captureStatus('Write a note first.', true);
  if (state.capture !== null) await discard('replaced by a new proposal');
  const body = { graphId: state.graphId, text, ...($('capture-real').checked ? { network: true } : {}) };
  captureStatus('Asking the model…');
  $('capture-propose').disabled = true;
  const result = await api('/api/capture/propose', 'POST', body);
  $('capture-propose').disabled = false;
  log('capture: propose', { graphId: body.graphId, network: body.network === true, note: text }, result);
  if (!result.ok) return captureStatus(describeFailure(result.error), true);
  const proposal = result.value;
  state.capture = { proposal, ghosts: null };
  showProposal(proposal);
  captureStatus('Nothing is written until you approve.');
  render(state.data, { animate: true });
  setChange(proposalHeadline(proposal.summary));
}

/** Throws a pending proposal away on the server and the page. */
async function discard(why) {
  const id = state.capture?.proposal.id;
  clearCapture();
  if (id !== undefined) log(`capture: reject (${why})`, { id }, await api('/api/capture/reject', 'POST', { id }));
  render(state.data, { animate: true });
}

async function approve() {
  const proposal = state.capture?.proposal;
  if (proposal === undefined) return;
  const result = await api('/api/capture/approve', 'POST', { id: proposal.id });
  log('capture: approve', { id: proposal.id }, result);
  if (!result.ok) {
    captureStatus(describeFailure(result.error), true);
    if (FINAL_CODES.includes(result.error.code)) {
      clearCapture();
      captureStatus(describeFailure(result.error), true);
      await refresh({ animate: true });
    }
    return;
  }
  clearCapture();
  $('capture-text').value = '';
  await refresh({ animate: true });
  captureStatus(`Written: ${result.value.written.applied} operations.`);
}

async function reject() {
  if (state.capture === null) return;
  await discard('by you');
  captureStatus('Rejected. Nothing was written.');
}

$('capture-propose').addEventListener('click', propose);
$('capture-approve').addEventListener('click', approve);
$('capture-reject').addEventListener('click', reject);
$('capture-real').addEventListener('change', refreshCaptureSwitch);

async function startCapture() {
  const status = await api('/api/capture/status');
  state.captureAvailable = status.ok && status.value.network.available;
  $('capture').hidden = !status.ok;
  refreshCaptureSwitch();
}

// ---------- replay: a brain-eval scenario run note by note, with the graph after each note ----------

const REPLAY_PAUSE_MS = 1200;

function replayStatus(text, bad = false) {
  const el = $('replay-status');
  el.textContent = text;
  el.className = bad ? 'hint bad' : 'hint';
}

function refreshReplaySwitch() {
  const available = state.replayRealAvailable;
  $('replay-real').disabled = !available;
  if (!available) $('replay-real').checked = false;
  const on = $('replay-real').checked;
  $('replay-real-hint').textContent = !available
    ? 'Off. Start the explorer with --real-model and ANTHROPIC_API_KEY set to use a real model.'
    : on ? 'This sends every note and question in the scenario to Anthropic and costs money.' : 'Optional. Calls the real model.';
  $('replay-real-hint').className = on ? 'hint bad' : 'hint';
}

function showReplaySummary() {
  const found = state.replayScenarios.find((x) => x.id === $('replay-scenario').value);
  $('replay-summary').textContent = found === undefined ? '' : `${found.notes} notes, ${found.questions} questions. ${found.description}`;
}

/** While a replay is on the stage, the rest of the explorer must not change the store behind it. */
function lockExplorer(on) {
  for (const el of document.querySelectorAll('.controls > section:not(#replay)')) el.inert = on;
  for (const id of ['graph-select', 'auto-refresh', 'reset']) $(id).disabled = on;
}

function listItems(target, rows) {
  target.replaceChildren(...rows.map(({ cls, symbol, text }) => html('li', cls === undefined ? {} : { class: cls }, ...(symbol === undefined ? [] : [html('span', { class: 'sym' }, symbol)]), text)));
}

function showReplayStep(index) {
  const r = state.replay;
  r.index = Math.min(Math.max(index, 0), r.steps.length - 1);
  const step = r.steps[r.index];
  render(step.graph, { animate: true });
  $('replay-slider').value = String(r.index);
  replayStatus(stepHeadline(step, r.steps.length));
  $('replay-step').textContent = step.note === null ? step.title : `${step.title} · ${step.note.at}`;
  $('replay-note').textContent = step.note?.text ?? '';
  $('replay-note').hidden = step.note === null;
  listItems($('replay-filing'), filingLines(step).map((text) => ({ text, ...(text.startsWith('− REPLACED') ? { cls: 'lost' } : {}) })));
  listItems($('replay-tracker'), trackerRows(step).map((t) => ({ cls: t.lost ? 'lost' : t.status === 'not-yet' ? 'dim' : undefined, symbol: t.symbol, text: `${t.label}: ${t.text}` })));
  $('replay-answers').replaceChildren(...step.answers.map((event) => {
    const a = answerSummary(event);
    const used = a.entriesUsed === null ? '' : ` (${a.entriesUsed} used, ${a.entriesLeftOut ?? 0} left out)`;
    const body = [`answer: ${a.answer}`, ...a.reasons.map((x) => `· ${x}`), '', `context sent${used}:`, ...(a.contextLines.length === 0 ? ['(nothing)'] : a.contextLines)].join('\n');
    return html('details', { class: `replay-answer${a.pass ? '' : ' fail'}` }, html('summary', {}, `${a.pass ? '✓' : '✗'} ${a.question}${a.lostAt === null ? '' : ` — lost at ${a.lostAt}`}`), html('pre', {}, body));
  }));
  if (step.answers.length === 0) $('replay-answers').replaceChildren(html('span', { class: 'hint' }, 'None.'));
}

function stopReplayTimer() {
  if (state.replay?.timer) clearTimeout(state.replay.timer);
  if (state.replay) state.replay.timer = null;
  $('replay-play').textContent = 'Play';
}

function playReplay() {
  const r = state.replay;
  if (r === null) return;
  if (r.timer !== null) return stopReplayTimer();
  if (r.index >= r.steps.length - 1) showReplayStep(0);
  $('replay-play').textContent = 'Pause';
  const tick = () => {
    if (state.replay !== r) return;
    if (r.index >= r.steps.length - 1) return stopReplayTimer();
    showReplayStep(r.index + 1);
    r.timer = setTimeout(tick, REPLAY_PAUSE_MS);
  };
  r.timer = setTimeout(tick, 0);
}

function enterReplay(trace) {
  stopScenario();
  clearCapture();
  const steps = buildSteps(trace.events);
  state.replay = { trace, steps, index: 0, timer: null };
  lockExplorer(true);
  clearStage();
  $('replay-transport').hidden = false;
  $('replay-detail').hidden = false;
  $('replay-slider').max = String(steps.length - 1);
  const lost = losses(steps);
  listItems($('replay-losses'), lost.length === 0
    ? [{ cls: 'dim', text: 'None: every fact a question needs was stored and kept.' }]
    : lost.map((l) => ({ cls: 'lost', symbol: l.status === 'replaced' ? '✕' : '○', text: `${l.label}: ${l.status === 'replaced' ? 'deleted' : 'never stored'} at ${l.note ?? 'start'}` })));
  showReplayStep(0);
}

async function exitReplay() {
  if (state.replay === null) return;
  stopReplayTimer();
  state.replay = null;
  lockExplorer(false);
  $('replay-transport').hidden = true;
  $('replay-detail').hidden = true;
  replayStatus('');
  await switchGraph(state.graphId);
}

async function runReplayScenario() {
  const scenario = $('replay-scenario').value;
  const real = $('replay-real').checked;
  const body = { scenario, replace: $('replay-replace').checked, ...(real ? { network: true } : {}) };
  $('replay-run').disabled = true;
  replayStatus(real ? 'Running with the real model. This can take a minute or two…' : 'Running…');
  const result = await api('/api/replay/run', 'POST', body);
  $('replay-run').disabled = false;
  log('replay: run', body, result.ok ? { ok: true, value: { mode: result.value.mode, events: result.value.events.length, aborted: result.value.aborted } } : result);
  if (!result.ok) return replayStatus(result.error.message ?? result.error.code, true);
  if (state.replay !== null) {
    stopReplayTimer();
    state.replay = null;
  }
  enterReplay(result.value);
}

$('replay-scenario').addEventListener('change', showReplaySummary);
$('replay-real').addEventListener('change', refreshReplaySwitch);
$('replay-run').addEventListener('click', runReplayScenario);
$('replay-prev').addEventListener('click', () => {
  stopReplayTimer();
  showReplayStep(state.replay.index - 1);
});
$('replay-next').addEventListener('click', () => {
  stopReplayTimer();
  showReplayStep(state.replay.index + 1);
});
$('replay-play').addEventListener('click', playReplay);
$('replay-exit').addEventListener('click', exitReplay);
$('replay-slider').addEventListener('input', (event) => {
  stopReplayTimer();
  showReplayStep(Number(event.target.value));
});

async function startReplay() {
  const status = await api('/api/replay/status');
  $('replay').hidden = !status.ok;
  if (!status.ok) return;
  state.replayScenarios = status.value.scenarios;
  state.replayRealAvailable = status.value.network.available;
  $('replay-scenario').replaceChildren(...state.replayScenarios.map((x) => html('option', { value: x.id }, x.title)));
  showReplaySummary();
  refreshReplaySwitch();
}

async function ensureDemoGraph() {
  const ids = await loadGraphs();
  if (ids.length === 0) {
    const result = await api('/api/graphs', 'POST', { graphId: 'demo' });
    log('create graph demo (first run)', { graphId: 'demo' }, result);
  }
  const all = await loadGraphs();
  await switchGraph(all[0] ?? null);
}

async function startStorage() {
  const answer = await api('/api/storage');
  if (answer.ok) storage = answer.value;
  $('storage').textContent = storageLabel(storage);
  $('storage').title = storage.kind === 'sqlite' ? 'The data is kept in this file and is still here after a restart' : 'The data is lost when the explorer stops';
  $('reset').textContent = resetLabels(storage).idle;
  $('reset').title = resetTitle(storage);
}

loadScenario(scenarios[0].id);
await startStorage();
await startCapture();
await startReplay();
await ensureDemoGraph();
