import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { Node as GraphNode, Policy } from '../types/generated'

/**
 * Node types on this canvas are events, decisions, actors, policies, agents and states.
 * Never buttons, tables or forms. If a widget ever appears here, the canvas has become a UI
 * builder and the argument is lost.
 */

export type NodeKind = NonNullable<GraphNode['type']>

type Payload = {
  node: GraphNode
  policies: Policy[]
  /** populated at Level 4 only — the logical signals this node reads */
  signals: string[]
}

const KIND_STYLE: Record<NodeKind, { shape: string; accent: string; label: string }> = {
  event: {
    shape: 'rounded-full border-2',
    accent: 'border-slate-400 bg-slate-50 text-slate-900',
    label: 'Event',
  },
  decision: {
    shape: 'border-2 [clip-path:polygon(14px_0,calc(100%-14px)_0,100%_50%,calc(100%-14px)_100%,14px_100%,0_50%)] px-7',
    accent: 'border-indigo-400 bg-indigo-50 text-indigo-950',
    label: 'Decision',
  },
  action: {
    shape: 'border-2 rounded-sm',
    accent: 'border-sky-500 bg-sky-50 text-sky-950',
    label: 'Action',
  },
  human_task: {
    shape: 'border-2 border-dashed rounded-sm',
    accent: 'border-amber-500 bg-amber-50 text-amber-950',
    label: 'Human task',
  },
  agent: {
    shape: 'border-2 border-dotted rounded-lg',
    accent: 'border-violet-500 bg-violet-50 text-violet-950',
    label: 'Agent',
  },
  state: {
    shape: 'rounded-full border-4 border-double',
    accent: 'border-emerald-600 bg-emerald-50 text-emerald-950',
    label: 'State',
  },
  policy_gate: {
    shape: 'border-2 rounded-sm',
    accent: 'border-rose-500 bg-rose-50 text-rose-950',
    label: 'Policy gate',
  },
}

const EXPOSURE_LABEL: Record<string, string> = {
  customer_facing: 'customer-facing',
  financial: 'financial',
  regulatory: 'regulatory',
}

export function IntentNode({ data, selected }: NodeProps) {
  const { node, policies, signals } = data as unknown as Payload
  const kind = (node.type ?? 'event') as NodeKind
  const style = KIND_STYLE[kind]
  const exposure = node.exposure && node.exposure !== 'internal' ? node.exposure : null

  return (
    <div
      className={`flex h-[76px] w-[236px] flex-col justify-center px-4 ${style.shape} ${style.accent} ${
        selected ? 'ring-2 ring-offset-2 ring-slate-900' : ''
      }`}
      title={node.note ?? undefined}
    >
      <Handle type="target" position={Position.Top} className="!size-1.5 !border-0 !bg-slate-400" />
      {/* bypass lane: edges that skip levels leave and re-enter on the right, so a branch
          around the middle of the graph does not draw a line through five other nodes */}
      <Handle id="bypass-in" type="target" position={Position.Right} className="!size-1.5 !border-0 !bg-transparent !opacity-0" />
      <Handle id="bypass-out" type="source" position={Position.Right} className="!size-1.5 !border-0 !bg-transparent !opacity-0" />

      <div className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-wider opacity-60">
        <span>{style.label}</span>
        {node.at != null && <span>· T{node.at >= 0 ? '−' : '+'}{Math.abs(node.at)}h</span>}
      </div>

      <div className="mt-0.5 truncate text-[13px] font-medium leading-tight" title={node.label}>
        {node.label}
      </div>

      <div className="mt-1 flex items-center gap-1 text-[9px] opacity-70">
        {node.system && <span className="truncate">{node.system}</span>}
        {node.role && <span className="truncate">{node.role}</span>}
        {node.capability && <span className="truncate">{node.capability}</span>}
        {exposure && (
          <span className="rounded bg-white/70 px-1 py-px font-medium ring-1 ring-inset ring-current">
            {EXPOSURE_LABEL[exposure]}
          </span>
        )}
        {signals.length > 0 && (
          <span
            title={signals.join('\n')}
            className="rounded bg-white/70 px-1 py-px font-medium ring-1 ring-inset ring-current"
          >
            {signals.length} signal{signals.length === 1 ? '' : 's'}
          </span>
        )}
        {policies.map((p) => (
          <span
            key={p.id}
            title={p.statement}
            className="rounded bg-white/70 px-1 py-px font-mono ring-1 ring-inset ring-current"
          >
            {p.id}
          </span>
        ))}
      </div>

      <Handle type="source" position={Position.Bottom} className="!size-1.5 !border-0 !bg-slate-400" />
    </div>
  )
}

export const nodeTypes = { intent: IntentNode }

export function Legend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-[var(--vo-muted)]">
      {(Object.keys(KIND_STYLE) as NodeKind[])
        .filter((k) => k !== 'policy_gate')
        .map((kind) => (
          <li key={kind} className="flex items-center gap-1.5">
            <span
              className={`inline-block h-3 w-6 ${KIND_STYLE[kind].shape} ${KIND_STYLE[kind].accent}`}
            />
            {KIND_STYLE[kind].label}
          </li>
        ))}
    </ul>
  )
}
