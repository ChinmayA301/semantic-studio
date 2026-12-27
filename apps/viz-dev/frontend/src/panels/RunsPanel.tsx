import { useEffect, useState } from 'react'

import { fetchRun, fetchRuns, type RunDetail, type RunSummary, type RunsList } from '../api'
import { BadgeChip } from '../components/Provenance'

/**
 * Replayed shipments, and why one of them went the way it did.
 *
 * This is the loop the whole build exists for: debug → edit intent → simulate → compare. The
 * why panel descends intent — which signal, which weight, which binding — and never a stack.
 * Nobody opens a file to use it.
 */

const FILTERS = [
  { key: 'attention', label: 'Needs attention' },
  { key: 'violations', label: 'Policy breaches' },
  { key: 'holds', label: 'Document holds' },
  { key: 'all', label: 'All' },
] as const

export function RunsPanel({
  capabilityId,
  onInspect,
}: {
  capabilityId: string
  onInspect: (nodeId: string, signal?: string) => void
}) {
  const [filter, setFilter] = useState<string>('attention')
  const [list, setList] = useState<RunsList | null>(null)
  const [open, setOpen] = useState<RunDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchRuns(capabilityId, filter)
      .then(setList)
      .catch((e: Error) => setError(e.message))
  }, [capabilityId, filter])

  return (
    <section className="mt-6">
      <h3 className="text-sm font-semibold">Runs</h3>
      <p className="mt-1 text-xs text-[var(--vo-muted)]">
        Every shipment replayed against this version. Ordered worst-first — a debugging list
        sorted by identifier is a list nobody scrolls.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-1">
        {FILTERS.map((option) => (
          <button
            key={option.key}
            onClick={() => {
              setFilter(option.key)
              setOpen(null)
            }}
            className={`rounded px-2.5 py-1 text-xs ${
              filter === option.key
                ? 'bg-slate-900 text-white'
                : 'text-[var(--vo-muted)] hover:bg-slate-100'
            }`}
          >
            {option.label}
            {list && (
              <span className="ml-1.5 tabular-nums opacity-60">
                {list.counts[option.key as keyof RunsList['counts']]}
              </span>
            )}
          </button>
        ))}
      </div>

      {error && (
        <p className="mt-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </p>
      )}

      <div className="mt-3 flex flex-col gap-4 lg:flex-row">
        <div className="max-h-[26rem] min-w-0 flex-1 overflow-y-auto rounded-lg border border-[var(--vo-line)] bg-white">
          <table className="w-full border-collapse text-xs">
            <tbody>
              {list?.runs.map((shipment) => (
                <Row
                  key={shipment.shipment_id}
                  shipment={shipment}
                  active={open?.shipment_id === shipment.shipment_id}
                  onOpen={() =>
                    fetchRun(capabilityId, shipment.shipment_id)
                      .then(setOpen)
                      .catch((e: Error) => setError(e.message))
                  }
                />
              ))}
              {list && list.runs.length === 0 && (
                <tr>
                  <td className="px-4 py-6 text-center text-[var(--vo-muted)]">
                    Nothing matches this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {open && <Trace run={open} onClose={() => setOpen(null)} onInspect={onInspect} />}
      </div>
    </section>
  )
}

const STATUS_DOT: Record<string, string> = {
  ok: 'bg-slate-300',
  warning: 'bg-amber-500',
  violation: 'bg-rose-500',
}

function Row({
  shipment,
  active,
  onOpen,
}: {
  shipment: RunSummary
  active: boolean
  onOpen: () => void
}) {
  return (
    <tr
      onClick={onOpen}
      className={`cursor-pointer border-b border-[var(--vo-line)] last:border-0 ${
        active ? 'bg-slate-100' : 'hover:bg-slate-50'
      }`}
    >
      <td className="w-4 py-2 pl-3">
        <span className={`block size-2 rounded-full ${STATUS_DOT[shipment.status]}`} />
      </td>
      <td className="py-2 pl-2 font-mono text-[11px]">{shipment.shipment_id}</td>
      <td className="py-2 pl-3 text-[var(--vo-muted)]">
        {shipment.doc_hold && <span className="mr-2">doc hold</span>}
        {shipment.policy_violations.map((p) => (
          <span key={p} className="mr-2 font-mono text-[10px] text-rose-700">
            {p}
          </span>
        ))}
      </td>
      <td className="py-2 pr-3 text-right tabular-nums">
        {shipment.demurrage_cost > 0
          ? `$${shipment.demurrage_cost.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
          : '—'}
      </td>
    </tr>
  )
}

function Trace({
  run,
  onClose,
  onInspect,
}: {
  run: RunDetail
  onClose: () => void
  onInspect: (nodeId: string, signal?: string) => void
}) {
  const [selected, setSelected] = useState<string | null>(
    run.steps.find((s) => s.status === 'warning' && s.why)?.step_id ?? null
  )
  const step = run.steps.find((s) => s.step_id === selected)

  return (
    <aside className="max-h-[26rem] w-full shrink-0 overflow-y-auto rounded-lg border border-[var(--vo-line)] bg-white lg:w-[30rem]">
      <header className="sticky top-0 flex items-start justify-between gap-3 border-b border-[var(--vo-line)] bg-white px-4 py-3">
        <div>
          <p className="font-mono text-[11px]">{run.shipment_id}</p>
          <p className="text-[11px] text-[var(--vo-muted)]">
            {run.facts.lane_name} · {run.facts.carrier}
          </p>
        </div>
        <button
          onClick={onClose}
          className="rounded px-1.5 text-sm text-[var(--vo-muted)] hover:bg-slate-100"
          aria-label="Close trace"
        >
          ✕
        </button>
      </header>

      <ol className="border-b border-[var(--vo-line)] px-2 py-2">
        {run.steps.map((s) => (
          <li key={s.step_id}>
            <button
              onClick={() => setSelected(s.step_id)}
              disabled={!s.why}
              className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] ${
                selected === s.step_id ? 'bg-slate-100' : ''
              } ${s.why ? 'hover:bg-slate-50' : 'cursor-default opacity-70'}`}
            >
              <span className={`size-1.5 shrink-0 rounded-full ${STATUS_DOT[s.status]}`} />
              <span className="font-mono text-[10px] text-[var(--vo-muted)]">{s.step_id}</span>
              <span className="truncate">{s.label}</span>
            </button>
          </li>
        ))}
      </ol>

      {step?.why && <Why why={step.why} stepId={step.step_id} onInspect={onInspect} />}

      <footer className="border-t border-[var(--vo-line)] px-4 py-3 text-[11px]">
        <span className="text-[var(--vo-muted)]">Consequence </span>
        {run.outcome.consequence}
      </footer>
    </aside>
  )
}

function Why({
  why,
  stepId,
  onInspect,
}: {
  why: NonNullable<RunDetail['steps'][number]['why']>
  stepId: string
  onInspect: (nodeId: string, signal?: string) => void
}) {
  const culprit = why.contributions.find((c) => c.stale)?.signal
  // "Yes" is a judgement the reviewer makes, so it has to leave a mark. Session-local: this
  // prototype has no place to persist a review and inventing one would be a fake integration.
  const [acknowledged, setAcknowledged] = useState(false)

  return (
    <div className="space-y-3 px-4 py-3 text-[11px]">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
          Why
        </span>
        <BadgeChip badge="Computed" />
      </div>

      <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1">
        <dt className="text-[var(--vo-muted)]">Expected</dt>
        <dd>{why.expected}</dd>
        <dt className="text-[var(--vo-muted)]">Actual</dt>
        <dd className={why.matched ? '' : 'text-amber-700'}>{why.actual}</dd>
      </dl>

      <table className="w-full border-collapse font-mono text-[10px]">
        <tbody>
          {why.contributions.map((c) => (
            <tr key={c.signal} className={c.stale ? 'bg-amber-50' : ''}>
              <td className="py-0.5 pr-2">{c.signal}</td>
              <td className="py-0.5 pr-2 text-right tabular-nums">
                {typeof c.raw === 'number' ? c.raw.toFixed(3) : String(c.raw)}
              </td>
              <td className="py-0.5 pr-2 text-right tabular-nums text-[var(--vo-muted)]">
                × {c.weight.toFixed(3)}
              </td>
              <td className="py-0.5 text-right tabular-nums">= {c.contribution.toFixed(3)}</td>
            </tr>
          ))}
          <tr className="border-t border-[var(--vo-line)]">
            <td className="py-0.5 pr-2 font-semibold">score</td>
            <td colSpan={3} className="py-0.5 text-right font-semibold tabular-nums">
              {why.contributions.reduce((a, c) => a + c.contribution, 0).toFixed(3)}
            </td>
          </tr>
        </tbody>
      </table>

      {why.contributions.some((c) => c.stale) && (
        <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 leading-relaxed text-amber-900">
          <p className="font-medium">Signal quality</p>
          {why.contributions
            .filter((c) => c.stale)
            .map((c) => (
              <p key={c.signal} className="font-mono text-[10px]">
                {c.signal} · stale {(c.age_hours! / 24).toFixed(0)} days · SLA{' '}
                {(c.sla_hours! / 24).toFixed(0)} days
              </p>
            ))}
          <p className="mt-1">
            fallback declared on <code>{why.fallback_declared_on ?? 'nothing'}</code> ·{' '}
            {why.fallback_applied ? 'applied' : 'not applied'}
          </p>
          {why.verdict && <p className="mt-2">{why.verdict}</p>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <span className="text-[var(--vo-muted)]">Was this expected?</span>
        <button
          onClick={() => setAcknowledged(true)}
          disabled={acknowledged}
          className="rounded border border-[var(--vo-line)] px-2 py-1 hover:bg-slate-50 disabled:opacity-50"
        >
          Yes
        </button>
        <button
          onClick={() => onInspect(stepId, culprit)}
          className="rounded bg-slate-900 px-2 py-1 font-medium text-white"
        >
          No — change behavior
        </button>
        {acknowledged && (
          <span className="text-[10px] text-emerald-700">
            marked expected for this session · not persisted
          </span>
        )}
      </div>
    </div>
  )
}
