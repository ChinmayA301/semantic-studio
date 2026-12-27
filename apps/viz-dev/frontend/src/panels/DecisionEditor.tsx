import { useMemo, useState } from 'react'

import { applyEdit, previewEdit, type DecisionEdit, type DecisionWeight, type TierResult } from '../api'
import { TierPanel } from './TierPanel'
import type { Node as GraphNode } from '../types/generated'

/**
 * Editing behavior, not code.
 *
 * Weights are sliders, thresholds are numbers, rules toggle authoritative, the confidence policy
 * and the fallback are selects. There is no text field anywhere in this component that accepts
 * an expression, and no path from here to a file.
 *
 * Nothing can be saved without `Review change` having run first. Verification gain has to be
 * visible at the point of edit — that is the barrier the model-driven generation of the 2000s
 * never cleared, and skippable review is exactly how it failed.
 */

const CONFIDENCE_ACTIONS = ['route_to_human', 'use_default', 'hold'] as const
const FALLBACK_CONDITIONS = [
  'shipper_stats_stale', 'shipper_stats_missing',
  'eta_stale', 'eta_missing',
  'export_status_unknown', 'export_status_stale',
] as const
const FALLBACK_ACTIONS = [
  'use_lane_median', 'use_global_median', 'route_to_human', 'skip_node', 'assume_worst',
] as const

type Draft = {
  weights: Record<string, number>
  thresholds: Record<string, number>
  authoritative: Record<string, boolean>
  confidenceBelow: number | null
  confidenceAction: string | null
  fallbackOn: string | null
  fallbackAction: string | null
  note: string
}

function initialDraft(decision: NonNullable<GraphNode['decision']>): Draft {
  return {
    weights: Object.fromEntries(decision.inputs.map((i) => [i.signal, i.weight])),
    thresholds: { ...decision.thresholds },
    authoritative: Object.fromEntries(
      (decision.rules ?? []).map((r) => [r.id, Boolean(r.authoritative)]),
    ),
    confidenceBelow: decision.confidence_policy?.below ?? null,
    confidenceAction: decision.confidence_policy?.action ?? null,
    fallbackOn: decision.fallback?.on ?? null,
    fallbackAction: decision.fallback?.action ?? null,
    note: '',
  }
}

export function DecisionEditor({
  capabilityId,
  nodeId,
  decision,
  weights,
  onSaved,
  highlightSignal,
}: {
  capabilityId: string
  nodeId: string
  decision: NonNullable<GraphNode['decision']>
  weights: DecisionWeight[]
  onSaved: (version: number) => void
  highlightSignal?: string | null
}) {
  const original = useMemo(() => initialDraft(decision), [decision])
  const [draft, setDraft] = useState<Draft>(original)
  const [tier, setTier] = useState<TierResult | null>(null)
  const [wouldBecome, setWouldBecome] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const dirty = JSON.stringify(draft) !== JSON.stringify(original)
  const total = Object.values(draft.weights).reduce((a, b) => a + b, 0) || 1

  const patch = (): DecisionEdit => ({
    node_id: nodeId,
    weights: draft.weights,
    thresholds: draft.thresholds,
    rules: Object.entries(draft.authoritative).map(([id, authoritative]) => ({
      id,
      authoritative,
    })),
    confidence_below: draft.confidenceBelow,
    confidence_action: draft.confidenceAction,
    fallback_on: draft.fallbackOn,
    fallback_action: draft.fallbackAction,
    change_note: draft.note || null,
  })

  const set = (patchDraft: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patchDraft }))
    setTier(null) // any further change invalidates the review
    setError(null)
  }

  async function review() {
    setBusy(true)
    setError(null)
    try {
      const result = await previewEdit(capabilityId, patch())
      setTier(result.tier)
      setWouldBecome(result.would_become)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const result = await applyEdit(capabilityId, patch())
      onSaved(result.intent_version)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <section>
        <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
          Weighted inputs
        </h4>
        <ul className="space-y-3">
          {weights.map((input) => {
            const value = draft.weights[input.signal] ?? input.weight
            const envelope = input.envelope
            const outside = envelope && (value < envelope.min || value > envelope.max)
            const flagged = input.signal === highlightSignal
            return (
              <li
                key={input.signal}
                className={flagged ? '-mx-2 rounded bg-amber-50 px-2 py-1 ring-1 ring-amber-300' : ''}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <code className="font-mono text-[11px]">{input.signal}</code>
                  {flagged && (
                    <span className="mr-auto rounded bg-amber-200 px-1 text-[9px] uppercase tracking-wide text-amber-900">
                      from the why panel
                    </span>
                  )}
                  <span className="tabular-nums text-[11px]">
                    {((value / total) * 100).toFixed(0)}%
                  </span>
                </div>
                <div className="relative mt-1.5">
                  {envelope && (
                    <span
                      aria-hidden
                      title={`envelope ${envelope.min}–${envelope.max}`}
                      className="pointer-events-none absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-emerald-200/70"
                      style={{
                        left: `${envelope.min * 100}%`,
                        width: `${(envelope.max - envelope.min) * 100}%`,
                      }}
                    />
                  )}
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={value}
                    onChange={(e) =>
                      set({ weights: { ...draft.weights, [input.signal]: Number(e.target.value) } })
                    }
                    className="relative w-full accent-indigo-500"
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-[var(--vo-muted)]">
                  <span>weight {value.toFixed(2)}</span>
                  <span className={outside ? 'font-medium text-amber-700' : ''}>
                    {envelope
                      ? outside
                        ? `outside envelope ${envelope.min}–${envelope.max} · tier 1`
                        : `inside envelope ${envelope.min}–${envelope.max}`
                      : 'no envelope · never auto-deployable'}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
        <p className="mt-2 text-[10px] text-[var(--vo-muted)]">
          Percentages are the share of the score. Weights are normalised at evaluation, so the
          stored graph keeps what you typed.
        </p>
      </section>

      <section>
        <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
          Thresholds
        </h4>
        <ul className="space-y-2">
          {Object.entries(draft.thresholds).map(([key, value]) => {
            const envelope = decision.threshold_envelopes?.[key]
            const outside = envelope && (value < envelope.min || value > envelope.max)
            return (
              <li key={key} className="flex items-center justify-between gap-3">
                <code className="font-mono text-[11px]">{key}</code>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step={0.01}
                    value={value}
                    onChange={(e) =>
                      set({ thresholds: { ...draft.thresholds, [key]: Number(e.target.value) } })
                    }
                    className={`w-20 rounded border px-2 py-1 text-right text-xs tabular-nums ${
                      outside ? 'border-amber-400 bg-amber-50' : 'border-[var(--vo-line)]'
                    }`}
                  />
                  <span className="w-24 text-right text-[10px] text-[var(--vo-muted)]">
                    {envelope ? `${envelope.min}–${envelope.max}` : 'no envelope'}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      {(decision.rules ?? []).length > 0 && (
        <section>
          <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
            Rules
          </h4>
          <ul className="space-y-2">
            {(decision.rules ?? []).map((rule) => (
              <li key={rule.id} className="rounded border border-[var(--vo-line)] px-3 py-2">
                <code className="block font-mono text-[10px]">
                  if {rule.if} → {rule.then}
                </code>
                <label className="mt-1.5 flex items-center gap-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={draft.authoritative[rule.id] ?? false}
                    onChange={(e) =>
                      set({
                        authoritative: { ...draft.authoritative, [rule.id]: e.target.checked },
                      })
                    }
                  />
                  authoritative — short-circuits the score
                  <span className="ml-auto rounded bg-rose-50 px-1 py-px text-[9px] uppercase text-rose-800 ring-1 ring-inset ring-rose-200">
                    tier 2
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--vo-muted)]">
          When the decision cannot be trusted
        </h4>
        <div className="space-y-2 text-[11px]">
          <label className="flex items-center justify-between gap-2">
            <span className="text-[var(--vo-muted)]">Below confidence</span>
            <input
              type="number"
              step={0.05}
              min={0}
              max={1}
              value={draft.confidenceBelow ?? 0}
              onChange={(e) => set({ confidenceBelow: Number(e.target.value) })}
              className="w-20 rounded border border-[var(--vo-line)] px-2 py-1 text-right tabular-nums"
            />
          </label>
          <label className="flex items-center justify-between gap-2">
            <span className="text-[var(--vo-muted)]">then</span>
            <Select
              value={draft.confidenceAction ?? ''}
              options={CONFIDENCE_ACTIONS}
              onChange={(v) => set({ confidenceAction: v })}
            />
          </label>
          <label className="flex items-center justify-between gap-2">
            <span className="text-[var(--vo-muted)]">Fallback on</span>
            <Select
              value={draft.fallbackOn ?? ''}
              options={FALLBACK_CONDITIONS}
              onChange={(v) => set({ fallbackOn: v })}
            />
          </label>
          <label className="flex items-center justify-between gap-2">
            <span className="text-[var(--vo-muted)]">then</span>
            <Select
              value={draft.fallbackAction ?? ''}
              options={FALLBACK_ACTIONS}
              onChange={(v) => set({ fallbackAction: v })}
            />
          </label>
        </div>
      </section>

      <section className="border-t border-[var(--vo-line)] pt-4">
        <input
          type="text"
          placeholder="Why are you changing this?"
          value={draft.note}
          onChange={(e) => set({ note: e.target.value })}
          className="w-full rounded border border-[var(--vo-line)] px-2 py-1.5 text-xs"
        />

        {error && (
          <p className="mt-2 rounded border border-rose-300 bg-rose-50 px-2 py-1.5 text-[11px] text-rose-800">
            {error}
          </p>
        )}

        {tier && <TierPanel tier={tier} wouldBecome={wouldBecome} />}

        <div className="mt-3 flex gap-2">
          <button
            onClick={review}
            disabled={!dirty || busy}
            className="flex-1 rounded bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:bg-slate-200 disabled:text-slate-400"
          >
            {busy ? 'working…' : 'Review change'}
          </button>
          <button
            onClick={save}
            disabled={!tier || busy}
            title={tier ? undefined : 'Review the change before saving it'}
            className="flex-1 rounded border border-slate-900 px-3 py-2 text-xs font-medium disabled:border-slate-200 disabled:text-slate-400"
          >
            {tier ? `Save as v${wouldBecome}` : 'Save'}
          </button>
        </div>
        {dirty && !tier && (
          <p className="mt-2 text-[10px] text-[var(--vo-muted)]">
            Review first. A change is never saved without its consequence having been shown.
          </p>
        )}
      </section>
    </div>
  )
}

function Select({
  value,
  options,
  onChange,
}: {
  value: string
  options: readonly string[]
  onChange: (value: string) => void
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="rounded border border-[var(--vo-line)] px-2 py-1 text-[11px]"
    >
      <option value="" disabled>
        —
      </option>
      {options.map((option) => (
        <option key={option} value={option}>
          {option.replace(/_/g, ' ')}
        </option>
      ))}
    </select>
  )
}
