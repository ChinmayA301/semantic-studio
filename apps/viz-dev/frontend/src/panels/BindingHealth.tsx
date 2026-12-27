import type { BindingHealth as Row } from '../api'
import { Provenance } from '../components/Provenance'

/**
 * Level 4. Where every signal comes from and whether it is actually fresh.
 *
 * `stale` is measured against the SLA the graph itself declares, over the seeded population.
 * The warning is a structural lint, not a hardcoded finding: a binding that promises to fall
 * back when it goes stale, which demonstrably does go stale, read by a decision whose fallback
 * is keyed on some other condition. Nothing here names a signal or a defect.
 */
export function BindingHealthTable({ rows, basis }: { rows: Row[]; basis: string }) {
  const unhandled = rows.filter((r) => r.unhandled_staleness)

  return (
    <section className="mt-6">
      <h3 className="text-sm font-semibold">Data bindings</h3>
      <p className="mt-1 text-xs text-[var(--vo-muted)]">
        Bound to semantic-layer entities, not to tables — which is what lets one capability graph
        run at two forwarders on different systems. The greyed physical location is illustrative
        and is never resolved at runtime.
      </p>

      {unhandled.length > 0 && (
        <p className="mt-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
          <strong>{unhandled.length} binding{unhandled.length === 1 ? '' : 's'} can go stale
          without the fallback firing.</strong>{' '}
          {unhandled.map((r) => r.logical).join(', ')} declare{unhandled.length === 1 ? 's' : ''}{' '}
          <code className="font-mono">on_breach: fallback</code>, breaches the declared SLA on
          part of the population, and is read by a decision whose fallback is keyed on a
          different condition — so the fallback never runs and the stale value is used as if it
          were current.
        </p>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[58rem] border-collapse text-xs">
          <thead>
            <tr className="border-b border-[var(--vo-line)] text-left text-[10px] uppercase tracking-wider text-[var(--vo-muted)]">
              <th className="py-2 pr-4 font-medium">Logical signal</th>
              <th className="py-2 pr-4 font-medium">Semantic entity</th>
              <th className="py-2 pr-4 font-medium">SLA</th>
              <th className="py-2 pr-4 font-medium">On breach</th>
              <th className="py-2 pr-4 font-medium">Served stale</th>
              <th className="py-2 pr-4 font-medium">Read by</th>
              <th className="py-2 font-medium">Fallback declared</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.logical}
                className={`border-b border-[var(--vo-line)] last:border-0 ${
                  row.unhandled_staleness ? 'bg-amber-50/50' : ''
                }`}
              >
                <td className="py-2 pr-4 font-mono text-[11px]">{row.logical}</td>
                <td className="py-2 pr-4">
                  <span className="font-mono text-[11px]">{row.source}</span>
                  {row.physical_hint && (
                    <span
                      title={`Illustrative only — resolved by the deployment's semantic layer, never at runtime: ${row.physical_hint}`}
                      className="ml-2 text-[10px] text-slate-400"
                    >
                      {row.physical_hint}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-4 tabular-nums">{row.freshness_sla_hours}h</td>
                <td className="py-2 pr-4">{row.on_breach}</td>
                <td className="py-2 pr-4">
                  {row.stale_share == null ? (
                    <span className="text-slate-400">not measurable</span>
                  ) : (
                    <Provenance
                      metric={{
                        value: row.stale_share,
                        badge: 'Computed',
                        formula: `count(age > ${row.freshness_sla_hours}h) ÷ shipments`,
                        basis,
                      }}
                      format={(v: number) => `${(v * 100).toFixed(1)}%`}
                      hideBadge
                    />
                  )}
                </td>
                <td className="py-2 pr-4 font-mono text-[10px] text-[var(--vo-muted)]">
                  {row.read_by.join(' ') || '—'}
                </td>
                <td className="py-2 font-mono text-[10px] text-[var(--vo-muted)]">
                  {row.declared_fallbacks.join(', ') || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
