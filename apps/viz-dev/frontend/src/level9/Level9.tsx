import { useEffect, useState } from 'react'

import { fetchArtifacts, verifyIr, type Artifacts, type VerifyResult } from '../api'
import { BadgeChip } from '../components/Provenance'

/**
 * Level 9 — the part nobody needed.
 *
 * Two of these are mocks and say so. One is the artifact that actually ran, and the Verify
 * button re-runs the simulation from the text on screen to prove it. That single indirection is
 * what makes `Executed` a checkable claim rather than a decorative label.
 *
 * All three are read-only, collapsed by default, and there is no path from here back into the
 * intent graph — see the note in the header.
 */
export function Level9({ capabilityId }: { capabilityId: string }) {
  const [artifacts, setArtifacts] = useState<Artifacts | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [verified, setVerified] = useState<VerifyResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setVerified(null)
    fetchArtifacts(capabilityId)
      .then(setArtifacts)
      .catch((e: Error) => setError(e.message))
  }, [capabilityId])

  async function verify(body: string) {
    setBusy(true)
    setError(null)
    try {
      setVerified(await verifyIr(capabilityId, body))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (error) {
    return (
      <p className="rounded border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800">
        {error}
      </p>
    )
  }
  if (!artifacts) return <p className="text-sm text-[var(--vo-muted)]">loading…</p>

  return (
    <div>
      <p className="font-mono text-xs text-[var(--vo-muted)]">{artifacts.header}</p>
      <p className="mt-2 max-w-3xl text-xs leading-relaxed text-[var(--vo-muted)]">
        {artifacts.read_only_note}
      </p>

      <div className="mt-4 space-y-2">
        {artifacts.panes.map((pane) => {
          const expanded = open === pane.id
          return (
            <div key={pane.id} className="rounded-lg border border-[var(--vo-line)] bg-slate-50">
              <button
                onClick={() => setOpen(expanded ? null : pane.id)}
                aria-expanded={expanded}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left"
              >
                <span className="w-3 text-[10px] text-[var(--vo-muted)]">
                  {expanded ? '▾' : '▸'}
                </span>
                <span className="text-sm font-medium">{pane.title}</span>
                <BadgeChip badge={pane.badge} />
                <span className="truncate text-[11px] text-[var(--vo-muted)]">{pane.note}</span>
                <span className="ml-auto shrink-0 font-mono text-[10px] text-[var(--vo-muted)]">
                  {pane.language} · {pane.body.split('\n').length} lines
                </span>
              </button>

              {expanded && (
                <div className="border-t border-[var(--vo-line)]">
                  {pane.verifiable && (
                    <div className="flex flex-wrap items-center gap-3 border-b border-[var(--vo-line)] bg-white px-4 py-2">
                      <button
                        onClick={() => verify(pane.body)}
                        disabled={busy}
                        className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:bg-slate-300"
                      >
                        {busy ? 'replaying…' : 'Verify'}
                      </button>
                      <span className="text-[11px] text-[var(--vo-muted)]">
                        Re-runs the simulation from the text below and compares every metric.
                      </span>
                      {verified && (
                        <span
                          className={`text-xs font-medium ${
                            verified.reproduces ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {verified.message}
                        </span>
                      )}
                    </div>
                  )}

                  {verified && !verified.reproduces && (
                    <ul className="border-b border-[var(--vo-line)] bg-rose-50 px-4 py-2 font-mono text-[10px] text-rose-900">
                      {Object.entries(verified.differences).map(([metric, values]) => (
                        <li key={metric}>
                          {metric}: expected {String(values.expected)}, got {String(values.actual)}
                        </li>
                      ))}
                    </ul>
                  )}

                  <pre
                    aria-readonly
                    className="max-h-[28rem] overflow-auto px-4 py-3 font-mono text-[11px] leading-relaxed text-slate-600"
                  >
                    {pane.body}
                  </pre>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
