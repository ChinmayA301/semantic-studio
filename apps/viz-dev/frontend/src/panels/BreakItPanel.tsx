import { useState } from 'react'

import { breakIt, fetchCapability, type BreakResult } from '../api'

/**
 * No guardrails.
 *
 * "What happens with a graph you didn't design for?" is a fair question, and the honest answer
 * is a place to try it. A prototype that visibly fails when misconfigured is more credible than
 * one that always succeeds, so every failure mode is a first-class state with its own message
 * rather than a stack trace or a blank screen.
 *
 * Nothing here can be saved. The endpoint has no write path.
 */

const STAGES: Record<string, { label: string; tone: string }> = {
  schema: { label: 'Schema validation', tone: 'border-rose-300 bg-rose-50 text-rose-900' },
  compile: { label: 'Compilation', tone: 'border-rose-300 bg-rose-50 text-rose-900' },
  replay: { label: 'Replay', tone: 'border-rose-300 bg-rose-50 text-rose-900' },
  behavior: { label: 'Behavior tests', tone: 'border-emerald-300 bg-emerald-50 text-emerald-900' },
}

export function BreakItPanel({ capabilityId }: { capabilityId: string }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [result, setResult] = useState<BreakResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setOpen(true)
    if (text) return
    const graph = await fetchCapability(capabilityId)
    setText(JSON.stringify(graph, null, 2))
  }

  async function submit() {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setResult(await breakIt(capabilityId, JSON.parse(text)))
    } catch (e) {
      setError(
        e instanceof SyntaxError ? `That is not valid JSON: ${e.message}` : (e as Error).message
      )
    } finally {
      setBusy(false)
    }
  }

  const stage = result ? STAGES[result.stage] : null
  const failures = result?.behavior_tests?.tests.filter((t) => !t.passed) ?? []

  return (
    <section className="mt-6">
      <button
        onClick={() => (open ? setOpen(false) : load())}
        className="text-sm font-semibold hover:underline"
      >
        {open ? '▾' : '▸'} Break it
      </button>
      <p className="mt-1 max-w-3xl text-xs text-[var(--vo-muted)]">
        Edit the graph freely and submit it. Validation errors, compile errors and behavior-test
        failures each come back as their own state. Nothing here is saved — the endpoint has no
        write path.
      </p>

      {open && (
        <div className="mt-3">
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setResult(null)
            }}
            spellCheck={false}
            rows={14}
            className="w-full rounded-lg border border-[var(--vo-line)] bg-slate-50 px-3 py-2 font-mono text-[10px] leading-relaxed"
          />
          <div className="mt-2 flex items-center gap-2">
            <button
              onClick={submit}
              disabled={busy}
              className="rounded bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:bg-slate-300"
            >
              {busy ? 'checking…' : 'Check this graph'}
            </button>
            <span className="text-[11px] text-[var(--vo-muted)]">
              schema → compile → replay → behavior tests
            </span>
          </div>

          {error && (
            <p className="mt-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {error}
            </p>
          )}

          {result && stage && (
            <div className={`mt-3 rounded-lg border px-4 py-3 text-xs ${stage.tone}`}>
              <p className="font-medium">
                {stage.label} · {result.message}
              </p>

              {result.schema_errors.length > 0 && (
                <ul className="mt-2 space-y-0.5 font-mono text-[10px]">
                  {result.schema_errors.map((e, i) => (
                    <li key={i}>
                      {e.path}: {e.detail}
                    </li>
                  ))}
                </ul>
              )}

              {result.compile_error && (
                <p className="mt-2 font-mono text-[10px]">{result.compile_error}</p>
              )}

              {failures.length > 0 && (
                <ul className="mt-2 space-y-0.5">
                  {failures.map((t) => (
                    <li key={t.id}>
                      <span className="font-mono text-[10px]">{t.id}</span> {t.description}{' '}
                      <span className="opacity-80">— {t.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
