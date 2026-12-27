import { useCallback, useEffect, useState } from 'react'

import {
  fetchCapability,
  fetchVersions,
  fetchViews,
  type VersionSummary,
  type View,
} from './api'
import { CapabilityCanvas } from './canvas/CapabilityCanvas'
import { LevelTabs } from './canvas/LevelTabs'
import { BindingHealthTable } from './panels/BindingHealth'
import { DeltaPanel } from './panels/DeltaPanel'
import { QueuePanel } from './panels/QueuePanel'
import { DiffPanel } from './panels/DiffPanel'
import { ValidityPanel } from './panels/ValidityPanel'
import { RunsPanel } from './panels/RunsPanel'
import { InterpretPanel } from './panels/InterpretPanel'
import { BreakItPanel } from './panels/BreakItPanel'
import { Level9 } from './level9/Level9'
import { NodeInspector } from './panels/NodeInspector'
import type { IntentGraph } from './types/generated'

/**
 * One capability, at one semantic level.
 *
 * "One system, four resolutions" — the CEO reads level 1 and the analyst reads level 3, and it
 * is the same artifact underneath. Switching level never refetches: all four projections arrive
 * together, so the transition is instant and obviously a change of view rather than of data.
 */
export function CapabilityPage({
  capabilityId,
  basis,
  onBack,
}: {
  capabilityId: string
  basis: string
  onBack: () => void
}) {
  const [graph, setGraph] = useState<IntentGraph | null>(null)
  const [views, setViews] = useState<View[] | null>(null)
  const [versions, setVersions] = useState<VersionSummary[]>([])
  const [level, setLevel] = useState(2)
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [justSaved, setJustSaved] = useState<number | null>(null)
  const [highlight, setHighlight] = useState<string | null>(null)

  // "No — change behavior" lands here: jump to the decisions view, open the offending node and
  // mark the signal that caused the question. Debug and edit are the same surface.
  const inspect = useCallback((nodeId: string, signal?: string) => {
    setLevel(3)
    setSelected(nodeId)
    setHighlight(signal ?? null)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  // A saved edit changes the graph, so it changes every projection over it. Refetching all of
  // them keeps the canvas, the inspector and the timeline describing the same version.
  const reload = useCallback(
    (savedVersion?: number) => {
      Promise.all([
        fetchCapability(capabilityId),
        fetchViews(capabilityId),
        fetchVersions(capabilityId),
      ])
        .then(([g, v, versionList]) => {
          setGraph(g)
          setViews(v)
          setVersions(versionList.versions)
          if (savedVersion) setJustSaved(savedVersion)
        })
        .catch((e: Error) => setError(e.message))
    },
    [capabilityId],
  )

  useEffect(() => {
    setSelected(null)
    setJustSaved(null)
    reload()
  }, [capabilityId, reload])

  if (error) {
    return (
      <p className="rounded border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800">
        {error}
      </p>
    )
  }
  if (!graph || !views) return <p className="text-sm text-[var(--vo-muted)]">loading…</p>

  const view = views.find((v) => v.level === level) ?? views[0]
  const implementation = level === 9
  // a node hidden by the current level cannot stay selected — the inspector would describe
  // something the canvas is not showing
  const selectedVisible = selected && view.visible.includes(selected) ? selected : null

  return (
    <>
      <nav className="mb-5 text-sm">
        <button onClick={onBack} className="text-[var(--vo-muted)] hover:underline">
          ← Exception board
        </button>
      </nav>

      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="text-base font-semibold tracking-tight">{graph.name}</h2>
          <p className="mt-1 text-sm text-[var(--vo-muted)]">{graph.outcome.statement}</p>
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1 text-xs text-[var(--vo-muted)]">
          <dt>Owner</dt>
          <dd className="text-[var(--vo-ink)]">{graph.outcome.owner}</dd>
          <dt>Intent version</dt>
          <dd className="font-mono text-[var(--vo-ink)]">v{graph.intent_version}</dd>
          <dt>Measured by</dt>
          <dd className="text-[var(--vo-ink)]">{graph.outcome.success_metrics.join(', ')}</dd>
        </dl>
      </div>

      {versions.length > 1 && (
        <VersionTimeline versions={versions} current={graph.intent_version} saved={justSaved} />
      )}

      <div className="mb-4">
        <LevelTabs views={views} active={level} onSelect={setLevel} />
      </div>

      {implementation && <Level9 capabilityId={capabilityId} />}

      <div className={`flex gap-4 ${implementation ? 'hidden' : ''}`}>
        <CapabilityCanvas
          graph={graph}
          view={view}
          selected={selectedVisible}
          onSelect={setSelected}
        />
        {selectedVisible && (
          <NodeInspector
            graph={graph}
            view={view}
            nodeId={selectedVisible}
            onClose={() => setSelected(null)}
            onSaved={reload}
            highlightSignal={highlight}
          />
        )}
      </div>

      {level === 1 && graph.policies.length > 0 && (
        <section className="mt-6 max-w-3xl">
          <h3 className="text-sm font-semibold">What constrains it</h3>
          <ul className="mt-2 space-y-2">
            {graph.policies.map((p) => (
              <li key={p.id} className="flex gap-3 text-xs leading-relaxed">
                <span className="mt-0.5 shrink-0 rounded bg-slate-100 px-1.5 py-px text-[9px] uppercase tracking-wide text-[var(--vo-muted)]">
                  {p.kind ?? 'internal'}
                </span>
                <span>{p.statement}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {versions.length > 1 && (
        <>
          <DeltaPanel capabilityId={capabilityId} version={graph.intent_version} />
          <DiffPanel capabilityId={capabilityId} />
          <ValidityPanel capabilityId={capabilityId} />
        </>
      )}

      <QueuePanel capabilityId={capabilityId} onChanged={reload} />

      <InterpretPanel capabilityId={capabilityId} onApplied={reload} />

      <RunsPanel capabilityId={capabilityId} onInspect={inspect} />

      {view.bindings && <BindingHealthTable rows={view.bindings} basis={basis} />}

      <BreakItPanel capabilityId={capabilityId} />

      <p className="mt-6 max-w-3xl text-xs leading-relaxed text-[var(--vo-muted)]">
        Levels are views of one graph — switching them changes which nodes are shown and how the
        paths through the hidden ones are drawn, never the scale. Edits are session-scoped and
        held in memory: nothing here writes to the committed seed, and{' '}
        <span className="text-[var(--vo-ink)]">Reset demo</span> restores it.
      </p>
    </>
  )
}


const TIER_CHIP: Record<number, string> = {
  0: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  1: 'bg-sky-50 text-sky-800 ring-sky-200',
  2: 'bg-amber-50 text-amber-800 ring-amber-200',
  3: 'bg-rose-50 text-rose-800 ring-rose-200',
}

/**
 * Append-only lineage, not a save history. Every version points at what it was derived from,
 * which is what lets the diff engine always find a predecessor.
 */
function VersionTimeline({
  versions,
  current,
  saved,
}: {
  versions: VersionSummary[]
  current: number
  saved: number | null
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--vo-line)] bg-white px-3 py-2">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
        Versions
      </span>
      {versions.map((version) => (
        <span
          key={version.intent_version}
          title={version.change_note ?? 'as shipped'}
          className={`flex items-center gap-1.5 rounded px-2 py-1 text-[11px] ${
            version.intent_version === current
              ? 'bg-slate-900 text-white'
              : 'text-[var(--vo-muted)]'
          }`}
        >
          <span className="font-mono">v{version.intent_version}</span>
          {version.change_tier != null && (
            <span
              className={`rounded px-1 py-px text-[9px] font-medium uppercase ring-1 ring-inset ${
                TIER_CHIP[version.change_tier]
              }`}
            >
              tier {version.change_tier}
            </span>
          )}
        </span>
      ))}
      {saved && (
        <span className="ml-auto text-[11px] text-emerald-700">
          saved v{saved} in this session
        </span>
      )}
    </div>
  )
}
