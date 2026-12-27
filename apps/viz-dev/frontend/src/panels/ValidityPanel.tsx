import { useState } from 'react'

import { fetchGrade, type Grade } from '../api'
import { BadgeChip } from '../components/Provenance'

/**
 * Predictive validity — forecast on months 1–12, graded on months 13–14.
 *
 * A forecast nobody grades is a rhetorical device. A bad result renders exactly like a good
 * one, with the same badges and no softening: if forecasts miss, that is the finding.
 */

const GRADE_TONE: Record<string, string> = {
  consistent: 'text-emerald-700',
  overstated: 'text-amber-700',
  understated: 'text-amber-700',
}

export function ValidityPanel({ capabilityId }: { capabilityId: string }) {
  const [grade, setGrade] = useState<Grade | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run() {
    setBusy(true)
    setError(null)
    try {
      setGrade(await fetchGrade(capabilityId))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-semibold">Predictive validity</h3>
        <button
          onClick={run}
          disabled={busy}
          className="rounded border border-slate-900 px-3 py-1.5 text-xs font-medium disabled:border-slate-300 disabled:text-slate-400"
        >
          {busy ? 'grading…' : 'Forecast and grade'}
        </button>
      </div>

      {error && (
        <p className="mt-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </p>
      )}

      {grade?.unchanged && (
        <p className="mt-3 text-xs text-[var(--vo-muted)]">{grade.message}</p>
      )}

      {grade && !grade.unchanged && (
        <div className="mt-3 rounded-lg border border-[var(--vo-line)] bg-white">
          <div className="flex flex-wrap gap-x-6 gap-y-1 border-b border-[var(--vo-line)] px-4 py-2 text-[11px] text-[var(--vo-muted)]">
            <span>{grade.forecast_basis}</span>
            <span>{grade.realized_basis}</span>
            <span>{grade.band}</span>
          </div>

          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--vo-line)] text-left text-[10px] uppercase tracking-wider text-[var(--vo-muted)]">
                <th className="px-4 py-2 font-medium">Metric</th>
                <th className="px-4 py-2 text-right font-medium">Forecast</th>
                <th className="px-4 py-2 text-right font-medium">Realized</th>
                <th className="px-4 py-2 text-right font-medium">{grade.ci_label}</th>
                <th className="px-4 py-2 font-medium">Grade</th>
              </tr>
            </thead>
            <tbody>
              {grade.rows.map((row) => (
                <tr key={row.metric} className="border-b border-[var(--vo-line)] last:border-0">
                  <td className="px-4 py-2 font-mono text-[11px]">{row.metric}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-[var(--vo-muted)]">
                    {row.forecast.toFixed(1)}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{row.realized.toFixed(1)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-[var(--vo-muted)]">
                    {`[${row.ci_low.toFixed(1)}, ${row.ci_high.toFixed(1)}]`}
                  </td>
                  <td className={`px-4 py-2 ${GRADE_TONE[row.grade]}`}>
                    {row.grade}
                    {/* An interval spanning zero makes a passing grade meaningless, so the
                        caveat rides on the row rather than living in a footnote. */}
                    {!row.establishes_effect && (
                      <span className="block text-[10px] leading-snug text-[var(--vo-muted)]">
                        {row.note}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="space-y-2 border-t border-[var(--vo-line)] px-4 py-3 text-xs">
            <p className="flex items-center gap-2">
              <BadgeChip badge="Computed" />
              <strong
                className={grade.all_consistent ? 'text-emerald-700' : 'text-amber-700'}
              >
                {grade.honesty_note}
              </strong>
            </p>
            <p className="text-[11px] leading-relaxed text-[var(--vo-muted)]">{grade.method}</p>
            <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
              {grade.caveat}
            </p>
          </div>
        </div>
      )}
    </section>
  )
}
