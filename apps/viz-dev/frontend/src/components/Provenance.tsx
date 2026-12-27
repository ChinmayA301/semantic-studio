import { useId, useState } from 'react'

/**
 * The ONLY component permitted to render a number.
 *
 * A metric that cannot state its formula and its row count is not displayed. The badge is
 * chosen server-side, where the value is produced — not here, where it is drawn — so a
 * component cannot decide that something looks Computed.
 */

export type Badge = 'Computed' | 'Executed' | 'Estimated' | 'Mock'

export type Provenanced<T = unknown> = {
  value: T
  badge: Badge
  formula?: string | null
  numerator?: number | null
  denominator?: number | null
  n?: number | null
  basis?: string | null
  unit?: string | null
}

const BADGE_STYLE: Record<Badge, string> = {
  Computed: 'bg-slate-100 text-slate-700 ring-slate-300',
  Executed: 'bg-emerald-50 text-emerald-800 ring-emerald-300',
  Estimated: 'bg-amber-50 text-amber-800 ring-amber-300',
  Mock: 'bg-rose-50 text-rose-800 ring-rose-300',
}

const BADGE_MEANING: Record<Badge, string> = {
  Computed: 'Deterministic result over the seeded dataset.',
  Executed: 'This artifact was actually run to produce the result shown.',
  Estimated: 'Model-generated judgement.',
  Mock: 'Placeholder for an integration that does not exist.',
}

export function BadgeChip({ badge }: { badge: Badge }) {
  return (
    <span
      title={BADGE_MEANING[badge]}
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ring-1 ring-inset ${BADGE_STYLE[badge]}`}
    >
      {badge}
    </span>
  )
}

type Props = {
  metric: Provenanced
  format?: (value: never) => string
  className?: string
  hideBadge?: boolean
}

export function Provenance({ metric, format, className = '', hideBadge = false }: Props) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const rendered = format
    ? format(metric.value as never)
    : typeof metric.value === 'number'
      ? metric.value.toLocaleString()
      : String(metric.value)

  const explainable = Boolean(metric.formula || metric.basis)

  return (
    <span className={`relative inline-flex items-center gap-1.5 ${className}`}>
      <span className="tabular-nums">{rendered}</span>
      {!hideBadge && <BadgeChip badge={metric.badge} />}
      {explainable && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={(event) => {
            event.stopPropagation() // the card behind this is a navigation target
            setOpen((v) => !v)
          }}
          className="grid size-4 place-items-center rounded-full border border-[var(--vo-line)] text-[10px] leading-none text-[var(--vo-muted)] hover:bg-slate-100"
          title="Where does this number come from?"
        >
          ?
        </button>
      )}
      {open && explainable && (
        <span
          id={id}
          role="note"
          className="absolute left-0 top-full z-20 mt-2 w-80 rounded-md border border-[var(--vo-line)] bg-white p-3 text-xs leading-relaxed shadow-lg"
        >
          {metric.formula && (
            <span className="block font-mono text-[11px] text-[var(--vo-ink)]">
              {metric.formula}
            </span>
          )}
          {metric.numerator != null && metric.denominator != null && (
            <span className="mt-2 block text-[var(--vo-muted)]">
              {metric.numerator.toLocaleString()} ÷ {metric.denominator.toLocaleString()}
            </span>
          )}
          {metric.basis && (
            <span className="mt-2 block text-[var(--vo-muted)]">
              Evaluated on: {metric.basis}
            </span>
          )}
          <span className="mt-2 block text-[var(--vo-muted)]">{BADGE_MEANING[metric.badge]}</span>
        </span>
      )}
    </span>
  )
}
