import { useCallback, useEffect, useState } from 'react'

import {
  acceptProposal,
  fetchQueue,
  rejectProposal,
  REJECTION_CATEGORIES,
  type ImprovementQueue,
  type QueueItem,
} from '../api'
import { BadgeChip } from '../components/Provenance'

/**
 * M15–M17 — the Improvement Queue.
 *
 * Every proposal shows three things together, because any one of them alone misleads: the
 * evidence it is grounded in, what replay says it would do, and what it would cost. A queue
 * that showed only the first is a suggestion box; one that showed only the second has forgotten
 * why it is proposing anything.
 *
 * Proposals replay does not support are rendered in the same shape as the ones it does — same
 * type size, same position in the list order, not collapsed. Demoting them visually would be a
 * quieter version of hiding them.
 */

const VERDICT_TONE: Record<string, string> = {
  recommended: 'text-emerald-700 bg-emerald-50 ring-emerald-200',
  not_recommended: 'text-amber-800 bg-amber-50 ring-amber-200',
  no_measurable_effect: 'text-slate-600 bg-slate-50 ring-slate-200',
}

const TIER_TONE: Record<number, string> = {
  0: 'text-emerald-700',
  1: 'text-sky-700',
  2: 'text-amber-800',
  3: 'text-rose-700',
}

export function QueuePanel({
  capabilityId,
  onChanged,
}: {
  capabilityId: string
  onChanged: () => void
}) {
  const [queue, setQueue] = useState<ImprovementQueue | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<string | null>(null)

  const load = useCallback(() => {
    fetchQueue(capabilityId)
      .then(setQueue)
      .catch((e: Error) => setError(e.message))
  }, [capabilityId])

  useEffect(load, [load])

  async function act(run: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await run()
      setRejecting(null)
      load()
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!queue) return null

  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-baseline gap-3">
        <h3 className="text-sm font-semibold">Improvement queue</h3>
        <span className="text-[11px] text-[var(--vo-muted)]">{queue.basis}</span>
      </div>

      <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-[var(--vo-muted)]">
        {queue.grounding}
      </p>

      {error && (
        <p className="mt-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </p>
      )}

      <div className="mt-3 space-y-3">
        {queue.items.map((item) => (
          <Proposal
            key={item.observation.id}
            item={item}
            busy={busy}
            rejecting={rejecting === item.observation.id}
            onAccept={() => act(() => acceptProposal(capabilityId, item.observation.id))}
            onStartReject={() => setRejecting(item.observation.id)}
            onCancelReject={() => setRejecting(null)}
            onReject={(category, reason) =>
              act(() => rejectProposal(capabilityId, item.observation.id, category, reason))
            }
          />
        ))}
      </div>

      {queue.items.length === 0 && (
        <p className="mt-3 text-xs text-[var(--vo-muted)]">
          Nothing proposed — every observation for this capability is either applied or
          suppressed.
        </p>
      )}

      <p className="mt-3 flex items-start gap-2 text-xs">
        <BadgeChip badge="Computed" />
        <strong className="text-[var(--vo-ink)]">{queue.honesty_note}</strong>
      </p>

      {queue.suppressed.length > 0 && (
        <div className="mt-3 rounded-lg border border-[var(--vo-line)] bg-white px-4 py-3">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
            Suppressed by a rejection
          </h4>
          <ul className="mt-2 space-y-1">
            {queue.suppressed.map((s) => (
              <li key={s.observation_id} className="text-[11px] leading-relaxed">
                <span className="font-mono text-[var(--vo-muted)]">{s.observation_id}</span>{' '}
                <span>{s.note}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function Proposal({
  item,
  busy,
  rejecting,
  onAccept,
  onStartReject,
  onCancelReject,
  onReject,
}: {
  item: QueueItem
  busy: boolean
  rejecting: boolean
  onAccept: () => void
  onStartReject: () => void
  onCancelReject: () => void
  onReject: (category: string, reason: string) => void
}) {
  const obs = item.observation
  const moved = item.effects.filter((e) => e.direction !== 'unchanged')

  return (
    <article className="rounded-lg border border-[var(--vo-line)] bg-white">
      <header className="flex flex-wrap items-center gap-2 border-b border-[var(--vo-line)] px-4 py-2">
        <span className="font-mono text-[11px] text-[var(--vo-muted)]">{obs.id}</span>
        <span className="text-xs font-medium">{obs.kind.replace(/_/g, ' ')}</span>
        <span
          className={`rounded px-1.5 py-px text-[10px] font-medium uppercase ring-1 ring-inset ${
            VERDICT_TONE[item.verdict]
          }`}
        >
          {item.verdict.replace(/_/g, ' ')}
        </span>
        <span className={`ml-auto text-[11px] ${TIER_TONE[item.tier.tier]}`}>
          {item.tier.deploy_label}
        </span>
      </header>

      <div className="space-y-2 px-4 py-3 text-xs">
        <p className="text-[var(--vo-muted)]">
          Observed <strong className="text-[var(--vo-ink)]">{obs.count}</strong> times over{' '}
          {obs.window_days} days at <span className="font-mono">{obs.node_id}</span>
          {obs.signal && (
            <>
              , on <span className="font-mono">{obs.signal}</span>
            </>
          )}
          .
        </p>

        <p>
          <strong>{item.why}</strong>
        </p>

        {moved.length > 0 && (
          <table className="w-full border-collapse text-[11px]">
            <tbody>
              {moved.map((e) => (
                <tr key={e.metric}>
                  <td className="py-0.5 pr-3 font-mono text-[var(--vo-muted)]">{e.metric}</td>
                  <td className="py-0.5 pr-3 text-right tabular-nums">{e.before}</td>
                  <td className="py-0.5 pr-1 text-[var(--vo-muted)]">→</td>
                  <td className="py-0.5 pr-3 text-right tabular-nums">{e.after}</td>
                  <td
                    className={`py-0.5 text-right tabular-nums ${
                      e.direction === 'improves' ? 'text-emerald-700' : 'text-amber-800'
                    }`}
                  >
                    {e.change > 0 ? '+' : ''}
                    {e.change}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <p className="text-[10px] leading-relaxed text-[var(--vo-muted)]">{item.ranking_basis}</p>

        {!rejecting && (
          <div className="flex gap-2 pt-1">
            <button
              onClick={onAccept}
              disabled={busy}
              className="rounded border border-slate-900 px-3 py-1 text-[11px] font-medium disabled:border-slate-300 disabled:text-slate-400"
            >
              Accept — review as v{item.would_become}
            </button>
            <button
              onClick={onStartReject}
              disabled={busy}
              className="rounded border border-[var(--vo-line)] px-3 py-1 text-[11px] text-[var(--vo-muted)] disabled:text-slate-300"
            >
              Reject
            </button>
          </div>
        )}

        {rejecting && <RejectForm busy={busy} onCancel={onCancelReject} onSubmit={onReject} />}
      </div>
    </article>
  )
}

/**
 * The reason category is the whole mechanism, so the form says what each one *does* rather than
 * asking for a label and quietly acting on it. A reason that describes the world becomes a
 * policy; a reason that describes the proposal does not.
 */
function RejectForm({
  busy,
  onCancel,
  onSubmit,
}: {
  busy: boolean
  onCancel: () => void
  onSubmit: (category: string, reason: string) => void
}) {
  const [category, setCategory] = useState<string>(REJECTION_CATEGORIES[0].value)
  const [reason, setReason] = useState('')
  const writes = REJECTION_CATEGORIES.find((c) => c.value === category)?.writes ?? false

  return (
    <div className="mt-1 space-y-2 rounded border border-[var(--vo-line)] bg-slate-50 p-3">
      <div className="flex flex-wrap gap-1">
        {REJECTION_CATEGORIES.map((c) => (
          <button
            key={c.value}
            onClick={() => setCategory(c.value)}
            className={`rounded px-2 py-1 text-[11px] ring-1 ring-inset ${
              category === c.value
                ? 'bg-slate-900 text-white ring-slate-900'
                : 'bg-white text-[var(--vo-muted)] ring-[var(--vo-line)]'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <p className="text-[11px] leading-relaxed text-[var(--vo-muted)]">
        {writes ? (
          <>
            This describes the world, so it becomes a <strong>policy</strong> on the graph — the
            diff engine will report conflicts against it and changing it is at least tier two.
            Write it as a constraint.
          </>
        ) : (
          <>
            This describes the proposal rather than the world, so <strong>no policy</strong> is
            written. The observation is suppressed and the graph is unchanged.
          </>
        )}
      </p>

      <textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={2}
        placeholder={
          writes
            ? 'The constraint the graph did not know about…'
            : 'Why this proposal is wrong…'
        }
        className="w-full rounded border border-[var(--vo-line)] px-2 py-1 text-[11px]"
      />

      <div className="flex gap-2">
        <button
          onClick={() => onSubmit(category, reason)}
          disabled={busy || !reason.trim()}
          className="rounded border border-slate-900 px-3 py-1 text-[11px] font-medium disabled:border-slate-300 disabled:text-slate-400"
        >
          {writes ? 'Reject and write the constraint' : 'Reject'}
        </button>
        <button
          onClick={onCancel}
          disabled={busy}
          className="rounded px-3 py-1 text-[11px] text-[var(--vo-muted)]"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}
