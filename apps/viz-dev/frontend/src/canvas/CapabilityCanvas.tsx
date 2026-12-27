import { useEffect, useMemo, useRef } from 'react'
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'

import type { View } from '../api'
import type { IntentGraph } from '../types/generated'
import { layout, NODE_H, NODE_W } from './layout'
import { Legend, nodeTypes } from './nodes'

/**
 * Read-only behavior canvas, rendering ONE level of the graph.
 *
 * The level decides which nodes are visible and how the edges through the hidden ones are
 * re-routed. That projection happens server-side, so the diff engine and Level 9 can share it
 * rather than reimplementing graph semantics in TypeScript.
 *
 * Editing arrives at M5; until then nothing is draggable or connectable, so this cannot be
 * mistaken for a diagramming tool.
 */
function Canvas({
  graph,
  view,
  selected,
  onSelect,
}: {
  graph: IntentGraph
  view: View
  selected: string | null
  onSelect: (id: string | null) => void
}) {
  const { nodes, edges, bounds } = useMemo(() => {
    const visible = new Set(view.visible)
    const graphNodes = graph.nodes.filter((n) => visible.has(n.id))
    const { positions, level, bounds } = layout({
      nodes: graphNodes,
      edges: view.edges.map((e) => ({ from: e.from, to: e.to })),
    })

    const policiesByNode = new Map<string, typeof graph.policies>()
    for (const policy of graph.policies) {
      for (const id of policy.enforced_at) {
        policiesByNode.set(id, [...(policiesByNode.get(id) ?? []), policy])
      }
    }

    const nodes: Node[] = graphNodes.map((node) => ({
      id: node.id,
      type: 'intent',
      position: positions[node.id] ?? { x: 0, y: 0 },
      // Declared, not measured. These nodes are a fixed size, and without dimensions React Flow
      // never reports nodesInitialized (there is no onNodesChange to deliver measurements), so
      // fitView silently no-ops and the canvas sits at scale 1. Declaring them also makes the
      // fitted viewport deterministic, which keeps screenshots reproducible.
      width: NODE_W,
      height: NODE_H,
      data: {
        node,
        policies: policiesByNode.get(node.id) ?? [],
        signals: view.signal_reads?.[node.id] ?? [],
      },
      selected: node.id === selected,
      draggable: false,
      connectable: false,
    }))

    const edges: Edge[] = view.edges.map((edge) => {
      const bypass = (level[edge.to] ?? 0) - (level[edge.from] ?? 0) > 1
      return {
        id: `${edge.from}->${edge.to}->${edge.label ?? ''}`,
        source: edge.from,
        target: edge.to,
        type: bypass ? 'smoothstep' : 'default',
        sourceHandle: bypass ? 'bypass-out' : undefined,
        targetHandle: bypass ? 'bypass-in' : undefined,
        label: edge.label ?? undefined,
        labelShowBg: true,
        data: { paths: edge.paths },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 3,
        labelBgStyle: { fill: '#ffffff', fillOpacity: 0.92 },
        labelStyle: { fontSize: 10, fill: '#5b6472' },
        // a folded path is drawn dashed: the sequence is real, the single hop is not
        style: {
          stroke: bypass ? '#cbd5e1' : '#94a3b8',
          strokeWidth: 1.5,
          strokeDasharray: edge.collapsed ? '4 3' : undefined,
        },
        animated: false,
      } as Edge
    })

    return { nodes, edges, bounds }
  }, [graph, view, selected])

  // React Flow delivers node measurements as change events. Without `onNodesChange` they are
  // dropped, the store never learns any node's size, and every fit — mine, and its own Fit View
  // button — silently no-ops. So the projection is mirrored into React Flow's own state rather
  // than passed as a frozen prop.
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<Node>([])
  const [flowEdges, setFlowEdges] = useEdgesState<Edge>([])
  useEffect(() => {
    setFlowNodes(nodes)
    setFlowEdges(edges)
  }, [nodes, edges, setFlowNodes, setFlowEdges])

  // The viewport is computed from the layout, not fitted by React Flow.
  //
  // `fitView` derives bounds from `node.measured`, which never gets populated here: measurements
  // arrive as change events and the store drops them for nodes it does not own. Its own Fit View
  // button is inert for the same reason. Rather than fight that lifecycle, the exact extent comes
  // out of the (deterministic) layout and the transform is set directly — which also means the
  // same graph always produces the same viewport, so screenshots and diffs are reproducible.
  const frame = useRef<HTMLDivElement>(null)
  const { setViewport } = useReactFlow()
  useEffect(() => {
    const element = frame.current
    if (!element) return
    const PADDING = 32
    const apply = () => {
      const width = element.clientWidth
      const height = element.clientHeight
      if (width === 0 || height === 0) return // hidden tab or collapsed panel; refit on resize
      const graphWidth = bounds.maxX - bounds.minX
      const graphHeight = bounds.maxY - bounds.minY
      const zoom = Math.min(
        (width - PADDING * 2) / graphWidth,
        (height - PADDING * 2) / graphHeight,
        1,
      )
      void setViewport({
        x: (width - graphWidth * zoom) / 2 - bounds.minX * zoom,
        y: (height - graphHeight * zoom) / 2 - bounds.minY * zoom,
        zoom,
      })
    }
    apply()
    const observer = new ResizeObserver(apply)
    observer.observe(element)
    return () => observer.disconnect()
  }, [setViewport, bounds, view.level, graph.capability_id])

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div
        ref={frame}
        className="h-[calc(100vh-22rem)] min-h-[420px] overflow-hidden rounded-lg border border-[var(--vo-line)] bg-white"
      >
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          onNodesChange={onNodesChange}
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          onNodeClick={(_event, node) => onSelect(node.id)}
          onPaneClick={() => onSelect(null)}
          minZoom={0.3}
          maxZoom={1.6}
        >
          <Background gap={20} size={1} color="#e2e8f0" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <Legend />
        <span className="text-[11px] text-[var(--vo-muted)]">
          dashed edge = a path folded through hidden nodes
        </span>
      </div>
    </div>
  )
}


/** React Flow's viewport hooks require the provider, and the provider must sit outside. */
export function CapabilityCanvas(props: Parameters<typeof Canvas>[0]) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  )
}
