import type { Board, ExceptionCard } from '../api'
import { Provenance } from '../components/Provenance'

/**
 * Six ways a Turkey → US container goes wrong.
 *
 * Counts come from detection rules in schema/exceptions.json evaluated against the seeded
 * population. They describe the world, not a workflow — editing an intent graph does not move
 * them. Two cards open authored capabilities; four are thin and say so.
 */
export function ExceptionBoard({ board, onOpen }: { board: Board; onOpen: (id: string) => void }) {
  return (
    <div>
      <div className="mb-6">
        <h2 className="text-base font-semibold tracking-tight">Exception board</h2>
        <p className="mt-1 text-sm text-[var(--vo-muted)]">
          Turkey → US ocean FCL. Every count is computed from{' '}
          {board.dataset.n.toLocaleString()} seeded shipments; press <code>?</code> on any number
          for its rule and row count.
        </p>
      </div>

      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {board.cards.map((card) => (
          <Card key={card.id} card={card} onOpen={onOpen} />
        ))}
      </ul>
    </div>
  )
}

function Card({ card, onOpen }: { card: ExceptionCard; onOpen: (id: string) => void }) {
  const openable = card.capability_available && card.capability_id !== null

  return (
    <li
      className={`flex flex-col rounded-lg border bg-white p-5 transition ${
        openable
          ? 'cursor-pointer border-[var(--vo-line)] hover:border-slate-400 hover:shadow-sm'
          : 'border-dashed border-[var(--vo-line)]'
      }`}
      onClick={() => openable && card.capability_id && onOpen(card.capability_id)}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-sm font-semibold">{card.name}</h3>
        {card.depth === 'thin' && (
          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[var(--vo-muted)]">
            thin
          </span>
        )}
      </div>

      <div className="mt-4 flex items-baseline gap-2">
        <span className="text-3xl font-semibold tabular-nums">
          {card.count.value.toLocaleString()}
        </span>
        <Provenance
          metric={card.share}
          format={(v: number) => `${(v * 100).toFixed(1)}%`}
          className="text-sm text-[var(--vo-muted)]"
        />
      </div>

      <p className="mt-3 flex-1 text-xs leading-relaxed text-[var(--vo-muted)]">
        {card.definition}
      </p>

      <p className="mt-4 text-xs font-medium text-slate-600">
        {openable ? 'Open behavior →' : 'No authored capability'}
      </p>
    </li>
  )
}
