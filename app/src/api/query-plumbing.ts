import { useContext } from 'react'
import { QueryClient, QueryClientContext, useQueries, type UseQueryResult } from '@tanstack/react-query'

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

type FanOutResult<Row> = Pick<UseQueryResult<ListResponse<Row>, unknown>, 'data' | 'isPending' | 'error'>

type FanOutOptions<Row, CombinedResult> = {
  key: (id: string) => readonly unknown[]
  fetch: (id: string) => Promise<ListResponse<Row>>
  combine: (results: FanOutResult<Row>[]) => CombinedResult
}

/**
 * The catalog fan-outs all have the same plumbing: one cached read per id, disabled
 * without a provider, and one caller-owned projection of the query results. Keeping
 * that wiring here means a hook can explain its endpoint and merge rule where the
 * domain row is still in view, while the provider-less render contract stays singular.
 */
/**
 * The projection three of the fan-outs share: every row of every answered read, keyed by
 * its id, plus "still waiting on at least one". A `Map` because the consumers look rows up
 * by the id another row names (a contract by `commercial_contract_id`, a department by
 * `department_id`, a grade by `grade_id`), never iterate them in order.
 */
export function combineRowsById<Row extends { id: string }>(
  results: FanOutResult<Row>[],
): { byId: Map<string, Row>; isPending: boolean } {
  return {
    byId: new Map(
      results.flatMap((result) => (result.data?.rows ?? []).map((row) => [row.id, row] as const)),
    ),
    isPending: results.some((result) => result.isPending),
  }
}

export function useFanOut<Row, CombinedResult>(
  ids: readonly string[],
  options: FanOutOptions<Row, CombinedResult>,
): CombinedResult {
  const { client, hasProvider } = useAmbientClient()
  return useQueries(
    {
      queries: ids.map((id) => ({
        queryKey: options.key(id),
        queryFn: () => options.fetch(id),
        enabled: hasProvider && !!id,
      })),
      combine: options.combine,
    },
    client,
  )
}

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
