
/**
 * Longest-path layering for a DAG, laid out TOP-TO-BOTTOM.
 *
 * Vertical because these graphs are long chains: the hero capability is nine steps deep and
 * two branches wide. Laid out horizontally it is ~2,000px across in a ~1,300px viewport, which
 * fitView resolves by shrinking every label past legibility. Height is the dimension a browser
 * can spare. Deterministic: same graph in, same coordinates out, so a
 * screenshot of a version is reproducible and a diff between versions moves only what changed.
 *
 * The graph model has no loops (asserted by tests/test_schema.py::test_graph_is_acyclic), so a
 * depth pass is sufficient — no cycle breaking, no force simulation, no jitter.
 */

export const NODE_W = 236
export const NODE_H = 76
const GAP_ALONG = 44   // between successive steps (down the page)
const GAP_ACROSS = 40  // between parallel branches (across the page)

export type Layout = {
  positions: Record<string, { x: number; y: number }>
  /** longest-path level per node; edges spanning >1 level are bypasses and route around */
  level: Record<string, number>
  /** exact extent of the laid-out graph, so the viewport can be computed without measuring */
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
}

type LayoutInput = {
  nodes: { id: string }[]
  edges: { from: string; to: string }[]
}

export function layout(graph: LayoutInput): Layout {
  const incoming = new Map<string, string[]>()
  const outgoing = new Map<string, string[]>()
  for (const node of graph.nodes) {
    incoming.set(node.id, [])
    outgoing.set(node.id, [])
  }
  for (const edge of graph.edges) {
    outgoing.get(edge.from)?.push(edge.to)
    incoming.get(edge.to)?.push(edge.from)
  }

  // depth = longest path from any root, so a node always sits right of everything feeding it
  const depth = new Map<string, number>()
  const resolve = (id: string, seen: Set<string>): number => {
    if (depth.has(id)) return depth.get(id)!
    if (seen.has(id)) return 0
    seen.add(id)
    const parents = incoming.get(id) ?? []
    const value = parents.length === 0 ? 0 : Math.max(...parents.map((p) => resolve(p, seen) + 1))
    depth.set(id, value)
    return value
  }
  for (const node of graph.nodes) resolve(node.id, new Set())

  const columns = new Map<number, string[]>()
  for (const node of graph.nodes) {
    const d = depth.get(node.id) ?? 0
    columns.set(d, [...(columns.get(d) ?? []), node.id])
  }

  const widest = Math.max(...[...columns.values()].map((c) => c.length))
  const full = widest * NODE_W + (widest - 1) * GAP_ACROSS
  const positions: Record<string, { x: number; y: number }> = {}
  for (const [level, ids] of [...columns.entries()].sort((a, b) => a[0] - b[0])) {
    const span = ids.length * NODE_W + (ids.length - 1) * GAP_ACROSS
    ids.forEach((id, lane) => {
      positions[id] = {
        x: (full - span) / 2 + lane * (NODE_W + GAP_ACROSS),
        y: level * (NODE_H + GAP_ALONG),
      }
    })
  }
  const xs = Object.values(positions).map((p) => p.x)
  const ys = Object.values(positions).map((p) => p.y)
  const bounds = {
    minX: xs.length ? Math.min(...xs) : 0,
    minY: ys.length ? Math.min(...ys) : 0,
    maxX: xs.length ? Math.max(...xs) + NODE_W : NODE_W,
    maxY: ys.length ? Math.max(...ys) + NODE_H : NODE_H,
  }
  return { positions, level: Object.fromEntries(depth), bounds }
}
