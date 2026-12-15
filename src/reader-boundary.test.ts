import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Every read of a circle's brain for a person goes through that person's reader (R-030 D15, D16). The type of a resolved brain carries
// one, but a graph id and the store's adapter are still enough to read around it; this test finds code that does. It looks at the source
// of every module that answers a person, for each call that reads a graph, and wants the reader as what is read from.

const here = dirname(fileURLToPath(import.meta.url));
/** The calls that read a graph, each taking what to read from as its first argument (not methods of the same name, which go through the controller). */
const READS = /(?<![.\w])(query|describeGraph|readCandidates|readCandidatesAndHistory|readCategories|readExisting|searchFacts|createGraphClient)\(\s*([^,()]+(?:\([^()]*\))?)/g;
const PRIMITIVE = /\.transaction\s*\(/g;

/** The components that answer a person from a circle's brain. Filing (`src/app`) reads for an organiser only (D10); sharing (R-008) reads personal brains. */
const COMPONENTS = ['caci', 'agent', 'api'];
/** Reads that are not an answer to anyone, or that are given a reader by a call this test has checked. */
const ALLOWED: Readonly<Record<string, { readonly from: string; readonly why: string }>> = {
  'caci/resolution-clean.ts': { from: 'graphAdapter', why: 'the clean-up asks only whether a fact still exists, and answers nobody' },
  'caci/search.ts': { from: 'adapter', why: 'searchFacts is given a reader by the controller, and that call is checked here' },
};

export function readsAroundTheReader(files: Readonly<Record<string, string>>): string[] {
  const problems: string[] = [];
  for (const [file, source] of Object.entries(files)) {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    for (const [, call, from] of code.matchAll(READS)) {
      const first = (from as string).trim();
      if (/:\s/.test(first)) continue; // a parameter: this is where the function is made, not a call
      if (/\.reader\([^()]*\)$/.test(first) || ALLOWED[file]?.from === first) continue;
      problems.push(`${file}: ${call as string}(${first}, ...) reads a brain around the asker's reader`);
    }
    problems.push(...[...code.matchAll(PRIMITIVE)].map(() => `${file}: reads a graph through the adapter's own primitives`));
  }
  return problems;
}

function sources(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const component of COMPONENTS) {
    for (const entry of readdirSync(join(here, component), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts') || /\.test(?:-util)?\.ts$/.test(entry.name)) continue;
      const path = join(entry.parentPath, entry.name);
      out[relative(here, path).split(sep).join('/')] = readFileSync(path, 'utf8');
    }
  }
  return out;
}

describe('a circle\'s brain is read only through the reader of the person asking', () => {
  it('in every module that answers a person', () => {
    expect(readsAroundTheReader(sources())).toEqual([]);
  });

  it('and the test sees those modules and their reads, so it is not passing on nothing', () => {
    const files = sources();
    const reads = Object.entries(files).flatMap(([file, s]) => [...s.matchAll(READS)].filter(([, , from]) => /\.reader\(/.test(from as string)).map(() => file));
    for (const file of ['caci/browse.ts', 'caci/status-context.ts', 'caci/controller.ts']) expect(reads, file).toContain(file);
    for (const file of Object.keys(ALLOWED)) expect(Object.keys(files)).toContain(file);
    expect(Object.keys(files).length).toBeGreaterThan(25);
  });

  it('fails on each way around it', () => {
    const breaches: Readonly<Record<string, string>> = {
      'a query on the store': 'const r = await query(graphAdapter, { version: 1, graphId });',
      'a query over two lines': 'const r = await query(\n  adapter,\n  { version: 1 },\n);',
      'the counts of a graph': 'await describeGraph(adapter, where.graphId)',
      'the search on the store': 'await searchFacts(graphAdapter, where.value.graphId, text, 5, undefined)',
      'the candidates of a note': 'await readCandidates(init.graphAdapter, graphId, text)',
      'the primitives': 'await graphAdapter.transaction(graphId, (tx) => tx.listNodes(p, page))',
    };
    for (const [name, code] of Object.entries(breaches)) expect(readsAroundTheReader({ 'caci/new.ts': code }), name).toHaveLength(1);
    expect(readsAroundTheReader({ 'caci/search.ts': 'await query(graphAdapter, {})' })).toHaveLength(1); // allowed only as it is
    expect(readsAroundTheReader({ 'caci/new.ts': 'await query(where.reader(adapter), {}); // query(adapter, {})' })).toEqual([]);
  });
});
