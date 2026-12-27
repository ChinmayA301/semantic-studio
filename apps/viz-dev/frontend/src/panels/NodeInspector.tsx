import type { View } from '../api'
import { DecisionEditor } from './DecisionEditor'
import { EventEditor } from './EventEditor'
import type { IntentGraph, Node as GraphNode } from '../types/generated'

/**
 * Everything about one node. For a decision node the weighted inputs, thresholds, rules,
 * confidence policy and fallback are editable — see DecisionEditor. Everything else is read.
 */
export function NodeInspector({
  graph,
  view,
  nodeId,
  onClose,
  onSaved,
  highlightSignal,
}: {
  graph: IntentGraph
  view: View
  nodeId: string
  onClose: () => void
  onSaved: (version: number) => void
  /** set when the why panel sent the user here, so the offending input is marked */
  highlightSignal?: string | null
}) {
  const node = graph.nodes.find((n) => n.id === nodeId)
  if (!node) return null

  const policies = graph.policies.filter((p) => p.enforced_at.includes(nodeId))
  const weights = view.decisions?.[nodeId]
  const reads = view.signal_reads?.[nodeId] ?? []

  return (
    <aside className="flex h-full w-[26rem] shrink-0 flex-col overflow-y-auto rounded-lg border border-[var(--vo-line)] bg-white">
      <header className="sticky top-0 flex items-start justify-between gap-3 border-b border-[var(--vo-line)] bg-white px-4 py-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
            {node.type?.replace('_', ' ')} · {node.id}
          </p>
          <h3 className="text-sm font-semibold">{node.label}</h3>
        </div>
        <button
          onClick={onClose}
          className="rounded px-1.5 text-sm text-[var(--vo-muted)] hover:bg-slate-100"
          aria-label="Close inspector"
        >
          ✕
        </button>
      </header>

      <div className="space-y-5 px-4 py-4 text-xs">
        {node.note && (
          <p className="rounded border-l-2 border-slate-300 bg-slate-50 px-3 py-2 leading-relaxed text-[var(--vo-muted)]">
            {node.note}
          </p>
        )}

        <Facts node={node} />

        {node.decision && weights && (
          <>
            <Section title="Goal">
              <p className="leading-relaxed">{node.decision.goal}</p>
              <p className="mt-1 text-[var(--vo-muted)]">
                Produces <code className="font-mono">{node.decision.output}</code>
              </p>
            </Section>
            <DecisionEditor
              capabilityId={graph.capability_id}
              nodeId={nodeId}
              decision={node.decision}
              weights={weights}
              onSaved={onSaved}
              highlightSignal={highlightSignal}
            />
          </>
        )}

        {node.type === 'event' && (
          <EventEditor
            capabilityId={graph.capability_id}
            nodeId={nodeId}
            currentAt={node.at ?? null}
            onSaved={onSaved}
          />
        )}

        {policies.length > 0 && (
          <Section title="Policies enforced here">
            <ul className="space-y-2">
              {policies.map((p) => (
                <li key={p.id} className="rounded border border-[var(--vo-line)] px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px]">{p.id}</span>
                    <span className="rounded bg-slate-100 px-1 py-px text-[9px] uppercase tracking-wide">
                      {p.kind ?? 'internal'}
                    </span>
                  </div>
                  <p className="mt-1 leading-relaxed">{p.statement}</p>
                  {p.check && (
                    <code className="mt-1 block font-mono text-[10px] text-[var(--vo-muted)]">
                      {p.check}
                    </code>
                  )}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {reads.length > 0 && (
          <Section title="Signals read">
            <ul className="space-y-1 font-mono text-[11px]">
              {reads.map((signal) => (
                <li key={signal}>{signal}</li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </aside>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
        {title}
      </h4>
      {children}
    </section>
  )
}

function Facts({ node }: { node: GraphNode }) {
  const rows: [string, string][] = []
  if (node.at != null) rows.push(['Fires at', `T${node.at >= 0 ? '−' : '+'}${Math.abs(node.at)}h from arrival`])
  if (node.system) rows.push(['System', node.system])
  if (node.role) rows.push(['Role', node.role])
  if (node.capability) rows.push(['Agent capability', node.capability])
  if (node.addressed_to) rows.push(['Addressed to', node.addressed_to])
  if (node.requests?.length) rows.push(['Requests', node.requests.join(', ')])
  if (node.exposure) rows.push(['Exposure', node.exposure.replace('_', '-')])
  if (rows.length === 0) return null

  return (
    <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5">
      {rows.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-[var(--vo-muted)]">{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
