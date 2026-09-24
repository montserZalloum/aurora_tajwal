import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { BillingLinesListQuery, BillingLinesListResponse } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { BILLING_QUERY_ROOT } from './billing'
import { useAmbientClient } from './query-plumbing'

/**
 * The shared B-1 billing line read (R-32). T13 appends later billing-line hooks below this
 * read, and T16a imports it. Every filter is optional so the sheet can load before a
 * contract is selected. Reads use the shared billing invalidation root.
 */

const acceptedQueryKeys = [
  'contract',
  'package',
  'department',
  'period',
  'hour_class',
  'billable',
  'status',
  'invoice',
  'person',
  'page',
  'limit',
] as const satisfies readonly (keyof BillingLinesListQuery)[]

function queryString(query: BillingLinesListQuery): string {
  const params: Partial<BillingLinesListQuery> = {}
  for (const key of acceptedQueryKeys) {
    const value = query[key]
    if (value !== undefined) Object.assign(params, { [key]: value })
  }
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value))
  }
  const encoded = search.toString()
  return encoded ? `?${encoded}` : ''
}

export function useBillingLines(
  query: BillingLinesListQuery,
): UseQueryResult<BillingLinesListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = queryString(query)
  return useQuery(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'lines', query],
      queryFn: () => api.get<BillingLinesListResponse>(`/billing/lines${search}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
}
