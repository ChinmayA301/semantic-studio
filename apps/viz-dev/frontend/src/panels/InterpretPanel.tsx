import { useState } from 'react'

import { applyPatch, interpret, type Proposal } from '../api'
import { BadgeChip } from '../components/Provenance'
import { TierPanel } from './TierPanel'

/**
 * Natural language as an input modality over the semantic model — not as the runtime.
 *
 * What comes back is a *proposal*: a patch in exactly the surface a slider can reach, previewed
 * with its tier, requiring explicit approval. Approving it calls the same `/edit` route the
 * inspector calls. There is no path by which a model reaches the graph without a person
 * pressing Approve.
 *
 * The restatement is badged `Estimated` and has had its numerals stripped server-side. The
 * figures you see come from the validated patch, not from the sentence.
 */
export function InterpretPanel({
  capabilityId,
  onApplied,
}: {
  capabilityId: string
  onApplied: (version: number) => void
}) {
  const [text, setText] = useState('')
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function propose() {
    setBusy(true)
    setError(null)
    try {
      setProposal(await interpret(capabilityId, text))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function approve() {
    if (!proposal?.valid) return
    setBusy(true)
    try {
      const result = await applyPatch(capabilityId, proposal.patch)
      setProposal(null)
      setText('')
      onApplied(result.intent_version)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-6">
      <h3 className="text-sm font-semibold">Ask for a change</h3>
      <p className="mt-1 max-w-3xl text-xs text-[var(--vo-muted)]">
        One of four interchangeable ways to mutate the same representation — alongside the
        sliders, the numeric fields and the canvas. Whatever comes back is a proposal in the same
        restricted surface a slider can reach, and nothing is saved until you approve it.
      </p>

      <div className="mt-3 flex gap-2">
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setProposal(null)
          }}
          onKeyDown={(e) => e.key === 'Enter' && text && propose()}
          placeholder="e.g. can we check the documents earlier?"
          className="min-w-0 flex-1 rounded border border-[var(--vo-line)] px-3 py-2 text-xs"
        />
        <button
          onClick={propose}
          disabled={!text || busy}
          className="shrink-0 rounded bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:bg-slate-200 disabled:text-slate-400"
        >
          {busy ? 'thinking…' : 'Propose'}
        </button>
      </div>

      {error && (
        <p className="mt-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </p>
      )}

      {proposal && (
        <div className="mt-3 rounded-lg border border-[var(--vo-line)] bg-white p-4">
          <div className="flex flex-wrap items-center gap-2">
            <BadgeChip badge={proposal.restatement_badge} />
            <span className="text-[10px] uppercase tracking-wide text-[var(--vo-muted)]">
              {proposal.source === 'canned' ? 'canned response · no model called' : 'model'}
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed">{proposal.restatement}</p>
          <p className="mt-1 text-[10px] text-[var(--vo-muted)]">
            Figures are removed from model prose. The values below come from the validated patch.
          </p>

          {proposal.notes.length > 0 && (
            <p className="mt-2 text-[10px] text-amber-700">{proposal.notes.join(' · ')}</p>
          )}

          {!proposal.valid && (
            <ul className="mt-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] text-rose-900">
              {proposal.errors.map((e, i) => (
                <li key={i}>
                  {e.path && <code className="font-mono text-[10px]">{e.path}: </code>}
                  {e.detail}
                </li>
              ))}
            </ul>
          )}

          {proposal.valid && (
            <>
              <pre className="mt-3 overflow-auto rounded bg-slate-50 px-3 py-2 font-mono text-[10px] text-slate-700">
                {JSON.stringify(proposal.patch, null, 2)}
              </pre>
              {proposal.tier && (
                <TierPanel tier={proposal.tier} wouldBecome={proposal.would_become ?? null} />
              )}
              <div className="mt-3 flex gap-2">
                <button
                  onClick={approve}
                  disabled={busy}
                  className="rounded bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:bg-slate-300"
                >
                  Approve — save as v{proposal.would_become}
                </button>
                <button
                  onClick={() => setProposal(null)}
                  className="rounded border border-[var(--vo-line)] px-3 py-2 text-xs font-medium"
                >
                  Reject
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
