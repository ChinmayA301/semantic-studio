import type { View } from '../api'

/**
 * Named levels, not a percentage slider. The distinction is the whole point: zoom here changes
 * what is shown, not how big it is. Level 9 is deliberately reachable but separate — the entire
 * demo can be completed without ever opening it.
 */
export function LevelTabs({
  views,
  active,
  onSelect,
}: {
  views: View[]
  active: number
  onSelect: (level: number) => void
}) {
  const current = views.find((v) => v.level === active)

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1">
        {views.map((view) => (
          <button
            key={view.level}
            onClick={() => onSelect(view.level)}
            className={`rounded px-3 py-1.5 text-xs font-medium transition ${
              view.level === active
                ? 'bg-slate-900 text-white'
                : 'text-[var(--vo-muted)] hover:bg-slate-100'
            }`}
          >
            <span className="tabular-nums opacity-60">{view.level}</span>{' '}
            {view.name}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-[var(--vo-line)]" />
        <button
          onClick={() => onSelect(9)}
          title="The generated artifacts. Nothing in the demo requires opening this."
          className={`rounded px-3 py-1.5 text-xs font-medium transition ${
            active === 9 ? 'bg-slate-900 text-white' : 'text-[var(--vo-muted)] hover:bg-slate-100'
          }`}
        >
          <span className="tabular-nums opacity-60">9</span> Implementation
        </button>
      </div>
      {active === 9 && (
        <p className="mt-2 text-xs text-[var(--vo-muted)]">
          The generated artifacts. Two of the three are mocks and say so; the third is what the
          simulator actually ran.
        </p>
      )}
      {current && (
        <p className="mt-2 text-xs text-[var(--vo-muted)]">
          {current.audience}
          {current.hidden.length > 0 && (
            <>
              {' '}
              <span className="text-slate-400">
                · {current.hidden.length} node{current.hidden.length === 1 ? '' : 's'} folded away;
                the paths through them are preserved as branch labels
              </span>
            </>
          )}
        </p>
      )}
    </div>
  )
}
