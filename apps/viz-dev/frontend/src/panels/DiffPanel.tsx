import { useState } from 'react'

import { fetchDiff, type Diff } from '../api'
import { BadgeChip } from '../components/Provenance'

/**
 * The pull request, written in operations rather than in TypeScript.
 *
 * Three kinds of row, kept apart on purpose: structural changes read off the two graphs, the
 * behavioural consequence computed from two runs, and the population that actually took a
 * different path. A tier badge sits at the top and decides the deploy button's label — the
 * routing is derived from the diff, not configured as a workflow.
 */

const TIER_STYLE: Record<number, string> = {
  0: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  1: 'border-sky-300 bg-sky-50 text-sky-900',
  2: 'border-amber-300 bg-amber-50 text-amber-900',
  3: 'border-rose-300 bg-rose-50 text-rose-900',
}

export function DiffPanel({ capabilityId }: { capabilityId: string }) {
  const [diff, setDiff] = useState<Diff | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showWhy, setShowWhy] = useState(false)

  async function load() {
    setBusy(true)
    setError(null)
    try {
      setDiff(await fetchDiff(capabilityId))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-semibold">Semantic diff</h3>
        <button
          onClick={load}
          disabled={busy}
          className="rounded border border-slate-900 px-3 py-1.5 text-xs font-medium disabled:border-slate-300 disabled:text-slate-400"
        >
          {busy ? 'comparing…' : 'Review diff'}
        </button>
      </div>

      {error && (
        <p className="mt-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </p>
      )}

      {diff?.unchanged && (
        <p className="mt-3 text-xs text-[var(--vo-muted)]">
          Nothing has changed from the shipped version.
        </p>
      )}

      {diff && !diff.unchanged && (
        <div className="mt-3 rounded-lg border border-[var(--vo-line)] bg-white">
          <header
            className={`flex flex-wrap items-center gap-2 rounded-t-lg border-b px-4 py-2.5 text-xs ${
              TIER_STYLE[diff.tier.tier]
            }`}
          >
            <strong>
              Tier {diff.tier.tier} · {diff.tier.path}
            </strong>
            <span className="opacity-80">{diff.tier.headline}</span>
            <button
              onClick={() => setShowWhy((v) => !v)}
              aria-expanded={showWhy}
              className="grid size-4 place-items-center rounded-full border border-current text-[10px] leading-none opacity-70"
              title="Which diff elements produced this tier?"
            >
              ?
            </button>
            <span className="ml-auto font-mono text-[10px] opacity-70">
              v{diff.from_version} → v{diff.to_version}
            </span>
          </header>

          {showWhy && (
            <ul className="border-b border-[var(--vo-line)] bg-slate-50 px-4 py-2 text-[11px]">
              {diff.tier.reasons.map((reason, i) => (
                <li key={i}>
                  <span className="font-mono text-[10px] text-[var(--vo-muted)]">
                    tier {reason.tier} · {reason.element}
                  </span>{' '}
                  {reason.detail}
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-3 px-4 py-3">
            {diff.changes.map((element) => (
              <div key={`${element.kind}-${element.element}`}>
                <p className="text-[11px] font-medium">
                  <span className="uppercase tracking-wide text-[var(--vo-muted)]">
                    {element.kind.replace('_', ' ')}
                  </span>{' '}
                  · {element.label}
                </p>
                <ul className="mt-0.5 space-y-0.5 pl-4">
                  {element.changes.map((change, i) => (
                    <li key={i} className="font-mono text-[11px] text-[var(--vo-ink)]">
                      {change.phrase}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="border-t border-[var(--vo-line)] px-4 py-3">
            <p className="mb-1 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
              Behavioural consequence <BadgeChip badge="Computed" />
            </p>
            <p className="text-xs leading-relaxed">{diff.consequence.text}</p>
            <p className="mt-1 text-[10px] text-[var(--vo-muted)]">{diff.consequence.note}</p>
          </div>

          <dl className="grid grid-cols-[11rem_1fr] gap-x-3 gap-y-1.5 border-t border-[var(--vo-line)] px-4 py-3 text-xs">
            <dt className="text-[var(--vo-muted)]">Population affected</dt>
            <dd title={diff.population_affected.formula}>
              {diff.population_affected.count.toLocaleString()} shipments (
              {(diff.population_affected.share * 100).toFixed(1)}%)
            </dd>

            <dt className="text-[var(--vo-muted)]">Policy conflicts</dt>
            <dd className={diff.conflict_count > 0 ? 'text-amber-700' : ''}>
              {diff.conflict_count === 0
                ? 'none detected'
                : diff.policy_conflicts
                    .filter((c) => c.conflict)
                    .map((c) => (
                      <span key={c.policy_id} className="block">
                        <span className="font-mono text-[10px]">{c.policy_id}</span> breaches rise{' '}
                        {c.before} → {c.after} · {c.statement}
                      </span>
                    ))}
            </dd>

            <dt className="text-[var(--vo-muted)]">Behavior tests</dt>
            <dd className={diff.behavior_tests.all_passed ? 'text-emerald-700' : 'text-amber-700'}>
              {diff.behavior_tests.label}
            </dd>
          </dl>

          <div className="flex items-center gap-3 border-t border-[var(--vo-line)] px-4 py-3">
            <button
              disabled
              title="Deploy promotes an intent version. Mocked — nothing is deployed anywhere."
              className="cursor-not-allowed rounded bg-slate-200 px-3 py-1.5 text-xs font-medium text-slate-500"
            >
              {diff.tier.deploy_label}
            </button>
            <BadgeChip badge="Mock" />
            <span className="text-[11px] text-[var(--vo-muted)]">
              The label is chosen by the tier, which is computed from this diff.
            </span>
          </div>
        </div>
      )}
    </section>
  )
}
