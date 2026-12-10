import type { JsonObject, JsonValue, Partition } from './adapter.js';

// Public instruction types, written out by hand so the API report records their exact shape.
// `types.test.ts` asserts they stay identical to what the Zod schemas infer.

export type Op =
  | {
      op: 'upsertNode';
      partition: Partition;
      id: string;
      data?: JsonObject | undefined;
      mode: 'replace' | 'merge';
    }
  | { op: 'deleteNode'; partition: Partition; id: string }
  | {
      op: 'link';
      item: string;
      category: string;
      weight?: number | undefined;
      data?: JsonObject | undefined;
      ensureNodes: boolean;
    }
  | { op: 'unlink'; item: string; category: string };

export interface Mutation {
  version: 1;
  kind: 'mutation';
  graphId: string;
  requestId?: string | undefined;
  createIfMissing: boolean;
  ops: Op[];
}

export type WhereCondition =
  | { eq: JsonValue }
  | { ne: JsonValue }
  | { in: JsonValue[] }
  | { contains: JsonValue }
  | { startsWith: string }
  | { exists: boolean };

/** Keys are dotted paths into node data, e.g. `data.name`. */
export type Where = Record<string, WhereCondition>;

export type QueryFrom =
  | { all: true }
  | { partition: Partition; ids: string[] }
  | { partition: Partition; where: Where };

export interface QueryTraverse {
  depth: number;
}

export interface QueryFilter {
  partition?: Partition | undefined;
  where?: Where | undefined;
  all?: string[] | undefined;
  any?: string[] | undefined;
  none?: string[] | undefined;
  excludeSeeds?: boolean | undefined;
}

export interface QueryReturn {
  shape: 'subgraph' | 'nodes' | 'ids' | 'count';
  includeData?: boolean | undefined;
}

export interface QueryPage {
  limit: number;
  cursor: string | null;
  /** `asc`: the fixed result order (items, then categories, each by id). `desc`: exactly the reverse. A cursor works only with the order that made it. */
  order: 'asc' | 'desc';
}

export interface Query {
  version: 1;
  graphId: string;
  from: QueryFrom;
  traverse: QueryTraverse;
  filter?: QueryFilter | undefined;
  return: QueryReturn;
  page: QueryPage;
}

export interface WriteOutput {
  /** The graph the mutation was applied to. */
  graphId: string;
  /** Ops applied. A mutation is all-or-nothing, so this is every op or the call fails (FR-08). */
  applied: number;
  /** True when this call created the graph (`createIfMissing`). */
  graphCreated: boolean;
}

/** Identifies a graph; returned by `createGraph` and `dropGraph`. */
export interface GraphRef {
  graphId: string;
}

/** What `describeGraph` reports about a graph. */
export interface GraphInfo {
  graphId: string;
  itemCount: number;
  categoryCount: number;
  edgeCount: number;
}

// ---- query results (see "Query results" in the R-001 spec) ----

/** Names a node without carrying its contents. */
export interface NodeRef {
  partition: Partition;
  id: string;
}

/** A node in a result. `data` is present only when the query asked for it with `includeData`. */
export interface QueryNode extends NodeRef {
  data?: JsonObject | undefined;
}

/**
 * An edge in a result. `weight` is always present (an edge stored without one reports 1); `data`
 * is present only when the query asked for it with `includeData`.
 */
export interface QueryEdge {
  item: string;
  category: string;
  weight: number;
  data?: JsonObject | undefined;
}

/**
 * Paging fields shared by listing results. `nextCursor` is `null` on the last page. `truncated` is
 * true when a size cap cut the result short, so more matched than was reached.
 */
export interface PageInfo {
  nextCursor: string | null;
  truncated: boolean;
}

/** `return.shape: "nodes"`. */
export interface NodesOutput extends PageInfo {
  nodes: QueryNode[];
}

/** `return.shape: "subgraph"`: the nodes of the page and the edges that go with them. */
export interface SubgraphOutput extends NodesOutput {
  edges: QueryEdge[];
}

/** `return.shape: "ids"`. */
export interface IdsOutput extends PageInfo {
  ids: NodeRef[];
}

/** `return.shape: "count"`. Not paged; when `truncated` the count is a lower bound. */
export interface CountOutput {
  count: number;
  truncated: boolean;
}

/** What `query` returns. Tell the shapes apart by their keys: `edges`, `nodes`, `ids` or `count`. */
export type QueryOutput = SubgraphOutput | NodesOutput | IdsOutput | CountOutput;
