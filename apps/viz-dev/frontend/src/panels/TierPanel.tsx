import type { TierResult } from '../api'

/**
 * What tier this change computes to, and which specific diff elements produced it.
 *
 * Shared by every editor, because the rule is the same everywhere: no change is saved without
 * its consequence having been shown first.
 */
const TIER_STYLE: Record<number, string> = {
  0: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  1: 'border-sky-300 bg-sky-50 text-sky-900',
  2: 'border-amber-300 bg-amber-50 text-amber-900',
  3: 'border-rose-300 bg-rose-50 text-rose-900',
}

export function TierPanel({ tier, wouldBecome }: { tier: TierResult; wouldBecome: number | null }) {
  return (
    <div className={`mt-3 rounded border px-3 py-2 text-[11px] ${TIER_STYLE[tier.tier]}`}>
      <div className="flex items-center justify-between gap-2">
        <strong>
          Tier {tier.tier} · {tier.path}
        </strong>
        <span className="text-[10px] opacity-70">→ v{wouldBecome}</span>
      </div>
      <ul className="mt-1.5 space-y-0.5">
        {tier.reasons.map((reason, i) => (
          <li key={i} className="leading-snug">
            <span className="font-mono text-[10px] opacity-70">{reason.element}</span>{' '}
            {reason.detail}
          </li>
        ))}
      </ul>
      {tier.provisional && (
        <p className="mt-2 leading-snug opacity-80">
          Provisional. Tier 0 also requires the behavior tests to pass, which needs the simulator
          — it arrives at M7. Until then this is the structural tier only, and the behavioural
          consequence of the change has <strong>not</strong> been evaluated.
        </p>
      )}
    </div>
  )
}
