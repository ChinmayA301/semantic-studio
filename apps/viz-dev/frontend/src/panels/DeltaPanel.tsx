import { useState } from 'react'

import { fetchDelta, type Delta } from '../api'
import { BadgeChip } from '../components/Provenance'

/**
 * Baseline versus the version this session is on.
 *
 * Every row is Computed and every row stays, including the ones that move the wrong way. A
 * panel that only ever shows improvement is not measuring anything — and the outreach rows here
 * are the ones worth reading first.
 */
export function DeltaPanel({ capabilityId, version }: { capabilityId: string; version: number }) {
  const [delta, setDelta] = useState<Delta | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function simulate() {
    setBusy(true)
    setError(null)
    try {
      setDelta(await fetchDelta(capabilityId))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-semibold">Simulate against history</h3>
        <button
          onClick={simulate}
          disabled={busy}
          className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:bg-slate-300"
        >
          {busy ? 'replaying…' : `Replay v1 vs v${version}`}
        </button>
        {delta && (
          <span className="text-xs text-[var(--vo-muted)]">
            {delta.estimator} · {delta.evaluated_on}
          </span>
        )}
      </div>

      {error && (
        <p className="mt-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </p>
      )}

      {delta?.unchanged && (
        <p className="mt-3 text-xs text-[var(--vo-muted)]">
          Nothing to compare — this session is still on the shipped version.
        </p>
      )}

      {delta && !delta.unchanged && (
        <>
          <div className="mt-3 overflow-x-auto rounded-lg border border-[var(--vo-line)] bg-white">
            <table className="w-full min-w-[44rem] border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--vo-line)] text-left text-[10px] uppercase tracking-wider text-[var(--vo-muted)]">
                  <th className="px-4 py-2 font-medium">Metric</th>
                  <th className="px-4 py-2 text-right font-medium">v{delta.baseline_version}</th>
                  <th className="px-4 py-2 text-right font-medium">v{delta.candidate_version}</th>
                  <th className="px-4 py-2 text-right font-medium">Change</th>
                  <th className="px-4 py-2 font-medium">Provenance</th>
                </tr>
              </thead>
              <tbody>
                {delta.rows.map((row) => (
                  <Row key={row.metric} row={row} />
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex flex-wrap items-start gap-x-6 gap-y-2 text-xs">
            <span>
              <strong>Behavior tests</strong>{' '}
              <span
                className={
                  delta.behavior_tests.all_passed ? 'text-emerald-700' : 'text-amber-700'
                }
              >
                {delta.behavior_tests.label}
              </span>
            </span>
            <span className="text-[var(--vo-muted)]">
              Policy conflicts{' '}
              {delta.policy_conflicts.length === 0 ? 'none detected' : delta.policy_conflicts.length}
            </span>
          </div>

          {!delta.behavior_tests.all_passed && (
            <div className="mt-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
              {delta.behavior_tests.tests
                .filter((t) => !t.passed)
                .map((t) => (
                  <p key={t.id} className="mb-1 last:mb-0">
                    <span className="font-mono text-[10px]">{t.id}</span> {t.description}{' '}
                    <span className="opacity-80">— {t.reason}.</span>
                  </p>
                ))}
              <p className="mt-2 opacity-80">
                A behavior test belongs to the version that declares it. These assert something
                about the document position <em>at arrival</em>, which is no longer when this
                version decides — so they describe the old check point rather than a regression.
                Updating them is part of the change.
              </p>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function Row({ row }: { row: Delta['rows'][number] }) {
  const improvement = ['doc_holds', 'demurrage_days', 'demurrage_cost', 'wasted_outreach',
    'premature_outreach', 'missed_escalations', 'false_escalations'].includes(row.metric)
  const good = improvement ? row.change < 0 : row.change > 0
  const moved = row.change !== 0

  const format = (value: number) =>
    row.unit === 'USD'
      ? `$${value.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
      : value.toLocaleString()

  return (
    <tr className="border-b border-[var(--vo-line)] last:border-0">
      <td className="px-4 py-2 font-mono text-[11px]">{row.metric}</td>
      <td className="px-4 py-2 text-right tabular-nums text-[var(--vo-muted)]">
        {format(row.before)}
      </td>
      <td className="px-4 py-2 text-right tabular-nums font-medium">{format(row.after)}</td>
      <td
        className={`px-4 py-2 text-right tabular-nums ${
          !moved ? 'text-slate-400' : good ? 'text-emerald-700' : 'text-amber-700'
        }`}
      >
        {row.pct === null ? '—' : `${row.pct > 0 ? '+' : ''}${row.pct.toFixed(1)}%`}
      </td>
      <td className="px-4 py-2">
        <span title={row.formula} className="inline-flex items-center gap-1.5">
          <BadgeChip badge="Computed" />
        </span>
      </td>
    </tr>
  )
}
