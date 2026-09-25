import { useCallback, useContext } from 'react'
import { QueryClient, QueryClientContext, useQueries, type UseQueryResult } from '@tanstack/react-query'
import { PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX } from '@tajwal/contracts'
import { useSearchParams } from 'react-router-dom'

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

export type ListResponse<Row, Totals = Record<string, unknown>> = {
  rows: Row[]
  total_row_count: number
  totals: Totals
}

export type PageParams = { page: number; limit: number }

export const OPTION_PAGE: PageParams = { page: 1, limit: 500 }

/**
 * `keepPreviousData`, but only while the query still belongs to the same PARENT — the
 * client, site, person, role, list… the rows hang off. Paging or re-filtering one parent
 * keeps the old rows on screen while the next ones load; switching to another parent
 * shows nothing until that parent's own rows arrive. Plain `keepPreviousData` showed the
 * previous parent's rows under the new one — for good when the new parent's query is
 * disabled (a client with no contract, a site with no department) — and screens posted
 * with ids taken from them (A-4's price matrix, T-2's sign-off, A-13's role matrix).
 *
 * An as-of date is a filter, not a parent: R-5's split re-reads the same person's
 * contracts on every dragged date, and R-9 finds its period in the rows it just read.
 *
 * Spread into the `useQuery` options in place of `placeholderData: keepPreviousData`.
 * The parent travels as the query's `meta`, which is how the previous query is read back.
 */
export function keepPreviousWithin(...parent: unknown[]) {
  const tag = JSON.stringify(parent)
  return {
    meta: { parent: tag },
    placeholderData: <T>(previous: T | undefined, previousQuery?: { meta?: Record<string, unknown> }) =>
      previousQuery?.meta?.parent === tag ? previous : undefined,
  }
}

type FanOutResult<Row> = Pick<UseQueryResult<ListResponse<Row>, unknown>, 'data' | 'isPending' | 'error'> & {
  truncated: boolean
}

type FanOutOptions<Row, CombinedResult> = {
  key: (id: string) => readonly unknown[]
  fetch: (id: string, page: PageParams) => Promise<ListResponse<Row>>
  combine: (results: FanOutResult<Row>[]) => CombinedResult
}

function validPage(value: string | null, fallback: number, maximum?: number): number {
  if (value === null || !/^\d+$/.test(value)) return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1 || (maximum !== undefined && parsed > maximum)) return fallback
  return parsed
}

function readPageParams(search: URLSearchParams, namespace?: string): PageParams {
  const pageKey = namespace ? `${namespace}_page` : 'page'
  const limitKey = namespace ? `${namespace}_limit` : 'limit'
  return {
    page: validPage(search.get(pageKey), 1),
    limit: validPage(search.get(limitKey), PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX),
  }
}

/** Add the canonical page pair to an existing search string without losing filters. */
export function pageParams(search: URLSearchParams | PageParams): URLSearchParams {
  const params = search instanceof URLSearchParams ? new URLSearchParams(search) : new URLSearchParams()
  const page = search instanceof URLSearchParams ? readPageParams(search) : search
  params.set('page', String(page.page))
  params.set('limit', String(page.limit))
  return params
}

export function usePage(namespace?: string): PageParams & {
  setPage: (page: number) => void
  setLimit: (limit: number) => void
  resetPage: () => void
} {
  const [search, setSearch] = useSearchParams()
  const pageKey = namespace ? `${namespace}_page` : 'page'
  const limitKey = namespace ? `${namespace}_limit` : 'limit'
  const current = readPageParams(search, namespace)

  const setParam = useCallback((key: 'page' | 'limit', value: number) => {
    setSearch((previous) => {
      const next = new URLSearchParams(previous)
      const paramKey = key === 'page' ? pageKey : limitKey
      next.set(paramKey, String(value))
      if (key === 'page' && value === 1) next.delete(pageKey)
      return next
    })
  }, [limitKey, pageKey, setSearch])

  const setPage = useCallback((page: number) => {
    setParam('page', Number.isInteger(page) && page >= 1 ? page : 1)
  }, [setParam])

  const setLimit = useCallback((limit: number) => {
    setParam('limit', Number.isInteger(limit) && limit >= 1 && limit <= PAGE_LIMIT_MAX ? limit : PAGE_LIMIT_DEFAULT)
  }, [setParam])

  const resetPage = useCallback(() => {
    setSearch((previous) => {
      const next = new URLSearchParams(previous)
      next.delete(pageKey)
      return next
    })
  }, [pageKey, setSearch])

  return { ...current, setPage, setLimit, resetPage }
}

export function truncatedOf(
  list: { readonly rows: readonly unknown[]; readonly total_row_count: number } | undefined,
): boolean {
  return list !== undefined && list.total_row_count > list.rows.length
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
): { byId: Map<string, Row>; isPending: boolean; truncated: boolean } {
  return {
    byId: new Map(
      results.flatMap((result) => (result.data?.rows ?? []).map((row) => [row.id, row] as const)),
    ),
    isPending: results.some((result) => result.isPending),
    truncated: results.some((result) => result.truncated),
  }
}

export function useFanOut<Row, CombinedResult>(
  ids: readonly string[],
  options: FanOutOptions<Row, CombinedResult>,
): CombinedResult & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  return useQueries(
    {
      queries: ids.map((id) => ({
        queryKey: options.key(id),
        queryFn: () => options.fetch(id, OPTION_PAGE),
        enabled: hasProvider && !!id,
      })),
      combine: (results) => {
        const fanOutResults = results.map((result) => ({
          data: result.data,
          isPending: result.isPending,
          error: result.error,
          truncated: truncatedOf(result.data),
        })) as FanOutResult<Row>[]
        const combined = options.combine(fanOutResults)
        return {
          ...(combined as object),
          truncated: fanOutResults.some((result) => result.truncated),
        } as CombinedResult & { truncated: boolean }
      },
    },
    client,
  )
}

/**
 * `?a=1&b=true`, or `''` — keys keep insertion order; `undefined`, `''` and
 * `false` are OMITTED, never sent, and `true` is written as `'true'`.
 */
export function qs(
  params: Record<string, string | number | boolean | undefined>,
  page?: PageParams,
): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === false || value === '') continue
    search.set(key, value === true ? 'true' : String(value))
  }
  if (page) {
    search.set('page', String(page.page))
    search.set('limit', String(page.limit))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}
