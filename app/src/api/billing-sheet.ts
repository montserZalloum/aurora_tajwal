import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { BillingSheetSourceQuery, BillingSheetSourceResponse } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { BILLING_QUERY_ROOT } from './billing'
import { useAmbientClient } from './query-plumbing'

/** Resolved source metadata for B-5, scoped by contract and period in the key. */
export function useBillingSheetSource(
  query: BillingSheetSourceQuery | undefined,
): UseQueryResult<BillingSheetSourceResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const contract = query?.contract
  const period = query?.period
  const search = new URLSearchParams()
  if (contract) search.set('contract', contract)
  if (period) search.set('period', period)
  const suffix = search.size > 0 ? `?${search.toString()}` : ''
  return useQuery(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'sheet', 'source', contract ?? null, period ?? null],
      queryFn: () => api.get<BillingSheetSourceResponse>(`/billing/sheet/source${suffix}`),
      enabled: hasProvider && !!contract && !!period,
    },
    client,
  )
}
