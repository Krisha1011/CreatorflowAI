import { useQuery } from '@tanstack/react-query'
import { getHealth } from '@/lib/api'

function ApiStatus() {
  const { data, isPending, isError, error } = useQuery({ queryKey: ['health'], queryFn: getHealth })

  if (isPending) return <span className="text-muted">Checking API…</span>
  if (isError)
    return (
      <span role="alert" className="rounded-full bg-pink/10 px-3 py-1 text-xs text-pink">
        API unreachable: {error.message}
      </span>
    )
  return (
    <span className="rounded-full bg-teal/10 px-3 py-1 text-xs text-teal">
      API {data.status} · v{data.version} · {data.env}
    </span>
  )
}

export function App() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-16">
      <div className="rounded-xl bg-paper p-8 shadow-card ring-1 ring-line">
        <p className="text-[10px] font-extrabold tracking-[1.7px] text-violet uppercase">
          Phase 0 · Foundations
        </p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight">CreatorFlow AI</h1>
        <p className="mt-2 text-muted">
          AI content command center. The frontend, API, database, cache and worker are wired up.
        </p>
        <div className="mt-6">
          <ApiStatus />
        </div>
      </div>
    </main>
  )
}
