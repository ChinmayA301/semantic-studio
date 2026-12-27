import { useCallback, useEffect, useState } from 'react'

import { fetchBoard, resetSession, type Board } from './api'
import { ExceptionBoard } from './board/ExceptionBoard'
import { CapabilityPage } from './CapabilityPage'

const DISCLOSURE =
  'Synthetic dataset · seed 20260809 · 2,000 shipments · invented carriers · not real freight data'

/** Path-based routing without a router dependency; /queue and /runs land here later. */
function usePath(): [string, (next: string) => void] {
  const [path, setPath] = useState(window.location.pathname)
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const navigate = useCallback((next: string) => {
    window.history.pushState({}, '', next)
    setPath(next)
  }, [])
  return [path, navigate]
}

export default function App() {
  const [path, navigate] = usePath()
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [resetting, setResetting] = useState(false)
  // remounts the page subtree so every panel refetches from the restored seed
  const [epoch, setEpoch] = useState(0)

  async function onReset() {
    setResetting(true)
    try {
      await resetSession()
      setEpoch((e) => e + 1)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setResetting(false)
    }
  }

  useEffect(() => {
    fetchBoard().then(setBoard).catch((e: Error) => setError(e.message))
  }, [])

  const capabilityId = path.startsWith('/capability/') ? decodeURIComponent(path.slice(12)) : null

  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b border-[var(--vo-line)] bg-white px-8 py-4">
        <div className="flex flex-wrap items-baseline gap-3">
          <button
            onClick={() => navigate('/')}
            className="text-lg font-semibold tracking-tight hover:underline"
          >
            Visual Operations OS
          </button>
          <span className="text-sm text-[var(--vo-muted)]">
            Turkey → US ocean freight · exception handling
          </span>
          <button
            onClick={onReset}
            disabled={resetting}
            title="Discard every edit made in this session and return to the shipped graphs. Nobody else's session is affected."
            className="ml-auto self-center rounded border border-[var(--vo-line)] px-2.5 py-1 text-xs text-[var(--vo-muted)] hover:bg-slate-50 disabled:opacity-50"
          >
            {resetting ? 'resetting…' : 'Reset demo'}
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1500px] flex-1 px-8 py-8">
        {error && (
          <p className="rounded border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </p>
        )}

        {!capabilityId && board && (
          <ExceptionBoard
            board={board}
            onOpen={(id) => navigate(`/capability/${encodeURIComponent(id)}`)}
          />
        )}

        {capabilityId && (
          <CapabilityPage
            key={`${capabilityId}@${epoch}`}
            capabilityId={capabilityId}
            basis={`full dataset · ${(board?.dataset.n ?? 2000).toLocaleString()} shipments`}
            onBack={() => navigate('/')}
          />
        )}

        {!board && !error && !capabilityId && (
          <p className="text-sm text-[var(--vo-muted)]">loading…</p>
        )}
      </main>

      <footer className="border-t border-[var(--vo-line)] px-8 py-3 text-xs text-[var(--vo-muted)]">
        {board?.dataset.disclosure ?? DISCLOSURE}
      </footer>
    </div>
  )
}
