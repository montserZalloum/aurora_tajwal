import { useContext } from 'react'
import { QueryClient, QueryClientContext } from '@tanstack/react-query'

/**
 * The provider-less render-smoke-test contract — the ONE place it lives.
 *
 * `app/test/render.test.tsx` mounts every screen with NO `<QueryClientProvider>`
 * above it, and TanStack Query v5 throws at render without a client. So every
 * hooks module under `./` (and the few pages that build a query directly) calls
 * `useAmbientClient()` instead of `useQueryClient()`: with a provider it returns
 * the real client; without one it returns `FALLBACK_QUERY_CLIENT` and
 * `hasProvider: false`, and the caller passes `enabled: hasProvider` so the bare
 * mount renders without firing a single request. Retries are off on the fallback
 * because nothing it runs should ever reach the network.
 *
 * `ListResponse` is the list envelope every list endpoint returns (CONVENTIONS §4):
 * the rows, the server's own row count, and the totals block — declared once here
 * and re-exported by the modules whose pages import it from them.
 */

export const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

export function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

export type ListResponse<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }

/**
 * `?a=1&b=true`, or `''` — keys keep insertion order; `undefined`, `''` and
 * `false` are OMITTED, never sent, and `true` is written as `'true'`.
 */
export function qs(params: Record<string, string | boolean | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === false || value === '') continue
    search.set(key, value === true ? 'true' : value)
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}
