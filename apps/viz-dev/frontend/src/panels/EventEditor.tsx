import { useState } from 'react'

import { applyEdit, previewEdit, type TierResult } from '../api'
import { TierPanel } from './TierPanel'

/**
 * When an event fires, in hours before arrival.
 *
 * This is the demo's central change — moving the documentation check from arrival to T-72h —
 * and it is a number in a box, not a line of code. Same review-before-save rule as every other
 * edit: the consequence has to be shown before the change can be kept.
 */
export function EventEditor({
  capabilityId,
  nodeId,
  currentAt,
  onSaved,
}: {
  capabilityId: string
  nodeId: string
  currentAt: number | null
  onSaved: (version: number) => void
}) {
  const [at, setAt] = useState<number>(currentAt ?? 0)
  const [note, setNote] = useState('')
  const [tier, setTier] = useState<TierResult | null>(null)
  const [wouldBecome, setWouldBecome] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const dirty = at !== (currentAt ?? 0)
  const patch = () => ({
    node_id: null,
    schedule: [{ node_id: nodeId, at }],
    weights: {},
    thresholds: {},
    rules: [],
    confidence_below: null,
    confidence_action: null,
    fallback_on: null,
    fallback_action: null,
    change_note: note || null,
  })

  async function act(kind: 'review' | 'save') {
    setBusy(true)
    setError(null)
    try {
      if (kind === 'review') {
        const result = await previewEdit(capabilityId, patch())
        setTier(result.tier)
        setWouldBecome(result.would_become)
      } else {
        onSaved((await applyEdit(capabilityId, patch())).intent_version)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="border-t border-[var(--vo-line)] pt-4">
      <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
        When this fires
      </h4>

      <label className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-[var(--vo-muted)]">Hours before arrival</span>
        <input
          type="number"
          step={12}
          value={at}
          onChange={(e) => {
            setAt(Number(e.target.value))
            setTier(null)
          }}
          className="w-24 rounded border border-[var(--vo-line)] px-2 py-1 text-right tabular-nums"
        />
      </label>
      <p className="mt-1 text-[10px] text-[var(--vo-muted)]">
        Positive is before the vessel arrives, negative is after. {at >= 0 ? `T−${at}h` : `T+${-at}h`}.
      </p>

      <input
        type="text"
        placeholder="Why are you changing this?"
        value={note}
        onChange={(e) => {
          setNote(e.target.value)
          setTier(null)
        }}
        className="mt-3 w-full rounded border border-[var(--vo-line)] px-2 py-1.5 text-xs"
      />

      {error && (
        <p className="mt-2 rounded border border-rose-300 bg-rose-50 px-2 py-1.5 text-[11px] text-rose-800">
          {error}
        </p>
      )}

      {tier && <TierPanel tier={tier} wouldBecome={wouldBecome} />}

      <div className="mt-3 flex gap-2">
        <button
          onClick={() => act('review')}
          disabled={!dirty || busy}
          className="flex-1 rounded bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:bg-slate-200 disabled:text-slate-400"
        >
          {busy ? 'working…' : 'Review change'}
        </button>
        <button
          onClick={() => act('save')}
          disabled={!tier || busy}
          title={tier ? undefined : 'Review the change before saving it'}
          className="flex-1 rounded border border-slate-900 px-3 py-2 text-xs font-medium disabled:border-slate-200 disabled:text-slate-400"
        >
          {tier ? `Save as v${wouldBecome}` : 'Save'}
        </button>
      </div>
    </section>
  )
}
